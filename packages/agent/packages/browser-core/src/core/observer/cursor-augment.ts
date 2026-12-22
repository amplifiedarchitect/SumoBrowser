import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import {
  type BatchStep,
  item,
  ref,
  type StepAnswer,
  stepResult,
} from '../batch'
import type { CursorHit } from '../snapshot/render'

// Finds elements that behave as interactive but carry no ARIA role (cursor:pointer divs, onclick
// handlers, tabindex, contenteditable) — the SPA pattern the accessibility tree misses. Returns
// the matches themselves beside their description, so each one's backendNodeId can be read
// without writing anything into the page.
//
// Each match also reports the words a user sees on it: such an element takes no name from its
// contents, so a nameless "Add to cart" and "Buy now" would look the same.
// Left out: words inside a nested target (they are that target's), hidden words (display,
// visibility, aria-hidden), and words a box inside the target clips mostly away, such as the
// unseen digits of a rolling price (a title cut short with an ellipsis still reads). Clipped
// words count only when there are no others. At most 100 characters.
//
// A subtree under display:none is skipped whole: nothing in it has a size, so none of it could
// match, and reading its styles was most of the scan's time on a phone's store page (closed
// drawers and menus: 7,600 of 8,400 elements, 1.85 s of a 3.5 s snapshot).
//
// The value is null when nothing matched, else an array: the matches' description as JSON,
// then the matched elements in the same order.
const CURSOR_SCAN_JS = `(function(){
  var interactiveTags=new Set(['a','button','input','select','textarea','details','summary']);
  var interactiveRoles=new Set(['button','link','textbox','checkbox','radio','combobox','listbox',
    'menuitem','menuitemcheckbox','menuitemradio','option','searchbox','slider','spinbutton','switch','tab','treeitem']);
  var out=[],hitEls=[];
  var all=document.body?document.body.querySelectorAll('*'):[];
  for(var i=0;i<all.length;i++){
    var el=all[i];
    if(getComputedStyle(el).display==='none'){
      while(i+1<all.length&&el.contains(all[i+1]))i++;
      continue;
    }
    if(interactiveTags.has(el.tagName.toLowerCase()))continue;
    var role=el.getAttribute('role');
    if(role&&interactiveRoles.has(role.toLowerCase()))continue;
    var style=getComputedStyle(el);
    var hasCursor=style.cursor==='pointer';
    // Sortable lists and drag handles: draggable, or a grab/move cursor.
    var draggable=el.getAttribute('draggable')==='true'||style.cursor==='grab'||style.cursor==='move';
    var hasOnClick=el.hasAttribute('onclick')||el.onclick!==null;
    var tabIdx=el.getAttribute('tabindex');
    var hasTabIndex=tabIdx!==null&&tabIdx!=='-1';
    var editable=el.isContentEditable;
    if(!hasCursor&&!hasOnClick&&!hasTabIndex&&!editable&&!draggable)continue;
    if(hasCursor&&!hasOnClick&&!hasTabIndex&&!editable){
      var p=el.parentElement;
      if(p&&getComputedStyle(p).cursor==='pointer')continue;
    }
    var rect=el.getBoundingClientRect();
    if(rect.width===0||rect.height===0)continue;
    var reasons=[];
    if(hasCursor)reasons.push('cursor:pointer');
    if(hasOnClick)reasons.push('onclick');
    if(hasTabIndex)reasons.push('tabindex');
    if(editable)reasons.push('contenteditable');
    if(draggable)reasons.push('draggable');
    out.push({reasons:reasons});
    hitEls.push(el);
  }
  var hitSet=new Set(hitEls);
  var styles=new Map();
  var styleOf=function(e){var s=styles.get(e);if(!s){s=getComputedStyle(e);styles.set(e,s);}return s;};
  var clipping=function(v){return v==='hidden'||v==='clip';};
  var isTarget=function(e){
    if(hitSet.has(e)||interactiveTags.has(e.tagName.toLowerCase()))return true;
    var r=e.getAttribute('role');
    return !!(r&&interactiveRoles.has(r.toLowerCase()));
  };
  var mostlyCut=function(r,box,s){
    var fx=1,fy=1;
    if(clipping(s.overflowX)&&r.width>0)fx=Math.max(0,Math.min(r.right,box.right)-Math.max(r.left,box.left))/r.width;
    if(clipping(s.overflowY)&&r.height>0)fy=Math.max(0,Math.min(r.bottom,box.bottom)-Math.max(r.top,box.top))/r.height;
    return fx*fy<0.5;
  };
  var range=document.createRange();
  var textOf=function(hit){
    var shown=[],cut=[],shownLen=0,cutLen=0,steps=0;
    var walker=document.createTreeWalker(hit,NodeFilter.SHOW_TEXT);
    for(var t=walker.nextNode();t&&shownLen<=100&&steps<500;t=walker.nextNode()){
      steps++;
      var words=t.nodeValue.replace(/\\s+/g,' ').trim();
      if(!words)continue;
      var skip=false,clipped=false,rect=null;
      for(var a=t.parentElement;a;a=a.parentElement){
        if(a!==hit&&isTarget(a)){skip=true;break;}
        if(a.getAttribute('aria-hidden')==='true'){skip=true;break;}
        var s=styleOf(a);
        if(!clipped&&s.textOverflow!=='ellipsis'&&(clipping(s.overflowX)||clipping(s.overflowY))){
          if(!rect){range.selectNodeContents(t);rect=range.getBoundingClientRect();}
          clipped=mostlyCut(rect,a.getBoundingClientRect(),s);
        }
        if(a===hit)break;
      }
      if(skip)continue;
      var p=t.parentElement;
      if(p&&p.checkVisibility&&!p.checkVisibility({visibilityProperty:true,checkVisibilityCSS:true}))continue;
      if(!clipped){shown.push(words);shownLen+=words.length+1;}
      else if(cutLen<=100){cut.push(words);cutLen+=words.length+1;}
    }
    var text=(shown.length?shown:cut).join(' ');
    return text.length>100?text.slice(0,100).trim()+'\u2026':text;
  };
  for(var j=0;j<out.length;j++){
    try{out[j].text=textOf(hitEls[j]);}catch(e){}
  }
  return out.length?[JSON.stringify(out)].concat(hitEls):null;
})()`

interface ScanHit {
  reasons: string[]
  /** The words a user sees on the element. */
  text?: string
}

/** Holds the scan's elements until their ids are read; released after each scan. */
const SCAN_OBJECT_GROUP = 'sumo-cursor-scan'

/** backendNodeId → reasons (and visible words) for cursor-interactive elements in this frame. Best-effort. */
export async function findCursorHits(
  session: ProtocolApi,
  /** Called once the page itself has been read: what follows only turns elements into ids. */
  onScanned?: () => void,
): Promise<Map<number, CursorHit>> {
  const hits = new Map<number, CursorHit>()

  let scanId: string | undefined
  try {
    const result = await session.Runtime.evaluate({
      expression: CURSOR_SCAN_JS,
      returnByValue: false,
      objectGroup: SCAN_OBJECT_GROUP,
    })
    scanId = result.result?.objectId
  } catch {
    return hits
  } finally {
    onScanned?.()
  }
  if (!scanId) return hits

  try {
    // Three round trips for the whole page, however many hits: the scan, its list, then every
    // hit's id at once. A phone's browser answers over SumoLink (Tor), where a round trip
    // takes about half a second: two requests per hit, a query by a mark written into the page
    // and then its id, made a snapshot of a store page take ~10 s there.
    const listed = await session.Runtime.getProperties({
      objectId: scanId,
      ownProperties: true,
    })
    const items = new Map<string, { value?: unknown; objectId?: string }>()
    for (const property of listed.result ?? []) {
      if (property.value) items.set(property.name, property.value)
    }
    const found = parseScan(items.get('0')?.value)
    const resolved = await Promise.all(
      found.map(async (_hit, i) => {
        const objectId = items.get(String(i + 1))?.objectId
        if (!objectId) return undefined
        try {
          const described = await session.DOM.describeNode({ objectId })
          return described.node?.backendNodeId
        } catch {
          // element vanished between scan and resolve
          return undefined
        }
      }),
    )
    collectHits(hits, found, resolved)
  } catch {
    // best-effort: a snapshot without these hits still reads
  } finally {
    // Not waited for: the snapshot does not need the answer, only the page its memory back.
    void Promise.resolve(
      session.Runtime.releaseObjectGroup({ objectGroup: SCAN_OBJECT_GROUP }),
    ).catch(() => {})
  }

  return hits
}

/** Puts each scanned element that still has an id under that id. */
function collectHits(
  hits: Map<number, CursorHit>,
  found: ScanHit[],
  ids: (number | undefined)[],
): void {
  found.forEach((hit, i) => {
    const backendNodeId = ids[i]
    if (backendNodeId === undefined) return
    const reasons: CursorHit = [...hit.reasons]
    if (hit.text) reasons.text = hit.text
    hits.set(backendNodeId, reasons)
  })
}

/**
 * The same scan as three steps of a batch (core/batch.ts), `first` being the
 * position of its first step: the scan, its list, then every hit's id.
 */
export function cursorScanSteps(first: number): BatchStep[] {
  return [
    {
      method: 'Runtime.evaluate',
      params: {
        expression: CURSOR_SCAN_JS,
        returnByValue: false,
        objectGroup: SCAN_OBJECT_GROUP,
      },
    },
    {
      method: 'Runtime.getProperties',
      params: {
        objectId: ref(first, 'result', 'objectId'),
        ownProperties: true,
      },
    },
    {
      each: ref(first + 1, 'result'),
      method: 'DOM.describeNode',
      params: { objectId: item('value', 'objectId') },
    },
  ]
}

/** What `cursorScanSteps` found, from the batch's answers. Best-effort, like the scan. */
export function cursorHitsFromSteps(
  session: ProtocolApi,
  answers: StepAnswer[],
  first: number,
): Map<number, CursorHit> {
  const hits = new Map<number, CursorHit>()
  if (stepResult(answers[first])) {
    // Not waited for: the page gets its memory back.
    void Promise.resolve(
      session.Runtime.releaseObjectGroup({ objectGroup: SCAN_OBJECT_GROUP }),
    ).catch(() => {})
  }
  const listed = stepResult(answers[first + 1])?.result
  const described = answers[first + 2]?.items
  if (!Array.isArray(listed) || !described) return hits
  // The list's items and their answers are in the same order; item "0" is the
  // matches' description, items "1".. are the matched elements.
  const ids = new Map<string, number>()
  let json: unknown
  listed.forEach((property, i) => {
    const { name, value } = property as {
      name?: string
      value?: { value?: unknown }
    }
    if (name === '0') json = value?.value
    const node = stepResult(described[i])?.node as
      | { backendNodeId?: number }
      | undefined
    if (name !== undefined && node?.backendNodeId !== undefined) {
      ids.set(name, node.backendNodeId)
    }
  })
  const found = parseScan(json)
  collectHits(
    hits,
    found,
    found.map((_hit, i) => ids.get(String(i + 1))),
  )
  return hits
}

function parseScan(json: unknown): ScanHit[] {
  if (typeof json !== 'string') return []
  try {
    const found = JSON.parse(json)
    return Array.isArray(found) ? (found as ScanHit[]) : []
  } catch {
    return []
  }
}
