import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { first, ref, remoteBatch, type StepAnswer, stepResult } from '../batch'

export interface Point {
  x: number
  y: number
}

function quadCenter(q: number[]): Point {
  const x = ((q[0] ?? 0) + (q[2] ?? 0) + (q[4] ?? 0) + (q[6] ?? 0)) / 4
  const y = ((q[1] ?? 0) + (q[3] ?? 0) + (q[5] ?? 0) + (q[7] ?? 0)) / 4
  return { x, y }
}

/** The element's content quads in the session's coordinates; none when it has no layout. */
export async function getContentQuads(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<number[][]> {
  try {
    const quads = await session.DOM.getContentQuads({ backendNodeId })
    const all = (quads.quads ?? []) as unknown as number[][]
    return all.filter((q) => q.length >= 8)
  } catch {
    return []
  }
}

/**
 * Click point for an element, in the coordinate basis of `session`. Three-tier fallback:
 * getContentQuads → getBoxModel → getBoundingClientRect. The caller dispatches input on the
 * same session, so OOPIF coordinates resolve correctly without a manual transform.
 */
export async function getElementCenter(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<Point> {
  const quads = await getContentQuads(session, backendNodeId)
  if (quads[0]) return quadCenter(quads[0])
  return getCenterWithoutQuads(session, backendNodeId)
}

async function getCenterWithoutQuads(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<Point> {
  try {
    const box = await session.DOM.getBoxModel({ backendNodeId })
    const content = box.model?.content as unknown as number[] | undefined
    if (content && content.length >= 8) return quadCenter(content)
  } catch {
    // fall through
  }

  const objectId = await resolveObjectId(session, backendNodeId)
  const bounds = await session.Runtime.callFunctionOn({
    functionDeclaration:
      'function(){var r=this.getBoundingClientRect();return{x:r.left,y:r.top,w:r.width,h:r.height}}',
    objectId,
    returnByValue: true,
  })
  const rect = bounds.result?.value as
    | { x: number; y: number; w: number; h: number }
    | undefined
  if (!rect) throw new Error('Could not get element bounds.')
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
}

export async function scrollIntoView(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<void> {
  try {
    await session.DOM.scrollIntoViewIfNeeded({ backendNodeId })
  } catch {
    // best-effort
  }
}

/*
 * Covered clicks. A cookie banner, sticky header or modal over an element takes a
 * click sent to the element's center, while the act would still say "ok". Before the
 * mouse goes down, the page is asked what sits under the click point.
 */

/**
 * Runs on the element with its content quads (session coordinates). Samples each
 * quad inside the view: the center first, then points near its corners and edge
 * midpoints. Hit-tests each from the session's top document, through same-origin
 * iframes and shadow roots. A point counts when the hit is the element, something
 * inside it, or a label for it. Answers the first such point, else a short name for
 * what was hit instead (`div#cookie-banner`), or null when no sample is in view.
 * The quads are relative to the visual viewport, so a pinch-zoomed page adds its
 * offset before asking elementFromPoint.
 */
const CLICK_PROBE_FN = `function(quads){
  var el=this.nodeType===1?this:this.parentElement;
  if(!el)return {blocker:null};
  var doc=el.ownerDocument;
  while(doc.defaultView&&doc.defaultView.frameElement)doc=doc.defaultView.frameElement.ownerDocument;
  var win=doc.defaultView,vv=win.visualViewport;
  var w=vv?vv.width:win.innerWidth,h=vv?vv.height:win.innerHeight;
  var ox=vv?vv.offsetLeft:0,oy=vv?vv.offsetTop:0;
  var roots=new Map();
  for(var n=el;n;){var r=n.getRootNode?n.getRootNode():null;if(!r||!r.host)break;roots.set(r.host,r);n=r.host;}
  var up=function(x){return x?(x.parentNode||x.host||null):null};
  var inside=function(x){for(;x;x=up(x))if(x===el)return true;return false};
  var hitAt=function(x,y){
    var hit=doc.elementFromPoint(x,y);
    for(var i=0;hit&&i<32;i++){
      var root=hit.shadowRoot||roots.get(hit);
      if(root){var inner=root.elementFromPoint(x,y);if(inner&&inner!==hit){hit=inner;continue;}}
      if(hit===el)return hit;
      var sub=null;try{sub=hit.contentDocument;}catch(e){}
      if(!sub)return hit;
      var b=hit.getBoundingClientRect();
      x-=b.left+hit.clientLeft;y-=b.top+hit.clientTop;
      hit=sub.elementFromPoint(x,y);
    }
    return hit;
  };
  var accepts=function(hit){
    if(!hit)return false;
    if(inside(hit))return true;
    var label=hit.closest?hit.closest('label'):null;
    return !!(label&&(label.control===el||label.contains(el)));
  };
  var name=function(hit){
    if(!hit||!hit.tagName)return null;
    var s=hit.tagName.toLowerCase();
    if(hit.id)return s+'#'+String(hit.id).slice(0,40);
    var c=typeof hit.className==='string'?hit.className.trim().split(/\\s+/)[0]:'';
    return c?s+'.'+c.slice(0,40):s;
  };
  var clip=function(poly,axis,edge,sign){
    var out=[];
    for(var i=0;i<poly.length;i++){
      var a=poly[i],b=poly[(i+1)%poly.length];
      var ina=sign*(a[axis]-edge)>=0,inb=sign*(b[axis]-edge)>=0;
      if(ina)out.push(a);
      if(ina!==inb){var t=(edge-a[axis])/(b[axis]-a[axis]);out.push({x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y)});}
    }
    return out;
  };
  var samples=function(q){
    var poly=[{x:q[0],y:q[1]},{x:q[2],y:q[3]},{x:q[4],y:q[5]},{x:q[6],y:q[7]}];
    poly=clip(clip(clip(clip(poly,'x',0,1),'y',0,1),'x',w,-1),'y',h,-1);
    if(poly.length<3)return [];
    var c={x:0,y:0};
    for(var i=0;i<poly.length;i++){c.x+=poly[i].x/poly.length;c.y+=poly[i].y/poly.length;}
    var out=[c];
    for(var j=0;j<poly.length;j++){
      var a=poly[j],b=poly[(j+1)%poly.length],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      out.push({x:c.x+(a.x-c.x)*0.9,y:c.y+(a.y-c.y)*0.9},{x:c.x+(mid.x-c.x)*0.9,y:c.y+(mid.y-c.y)*0.9});
    }
    return out;
  };
  var blocker=null;
  for(var k=0;k<quads.length&&k<8;k++){
    var pts=samples(quads[k]);
    for(var m=0;m<pts.length;m++){
      var p=pts[m];
      if(p.x<0||p.y<0||p.x>=w||p.y>=h)continue;
      var hit=hitAt(p.x+ox,p.y+oy);
      if(accepts(hit))return {point:{x:p.x,y:p.y}};
      if(blocker===null)blocker=name(hit);
    }
  }
  return {blocker:blocker};
}`

export interface ClickAim {
  /** The element's plain center, where a click went before the cover check. */
  center: Point
  /** A point where a click reaches the element; absent when it is covered or out of view. */
  point?: Point
  /** What a click would hit instead, e.g. `div#cookie-banner`; absent when out of view. */
  blocker?: string
}

/**
 * The element's remote object id, or undefined when it cannot be resolved. Asked for
 * alongside the scroll, so the cover check costs one round trip, not two (each is
 * about a second on the phone link).
 */
export async function resolveElement(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<string | undefined> {
  return resolveObjectId(session, backendNodeId).catch(() => undefined)
}

/**
 * Where to click an element so the click reaches it. Throws, like getElementCenter,
 * when the element has no geometry at all. A hit test the page cannot answer (an
 * unresolved element, a context torn down, an old browser) answers the plain center,
 * the click as it was before the check. `asked`: the element's quads, already asked
 * for by a caller that sent the request right behind a scroll (the browser answers a
 * session's requests in order, so they are the quads after the scroll, for one round
 * trip instead of two).
 */
export async function aimClick(
  session: ProtocolApi,
  backendNodeId: number,
  objectId: string | undefined,
  asked?: Promise<number[][]>,
): Promise<ClickAim> {
  const quads = await (asked ?? getContentQuads(session, backendNodeId))
  if (!quads[0]) {
    const center = await getCenterWithoutQuads(session, backendNodeId)
    return { center, point: center }
  }
  const center = quadCenter(quads[0])
  if (!objectId) return { center, point: center }
  try {
    const probe = await session.Runtime.callFunctionOn({
      functionDeclaration: CLICK_PROBE_FN,
      objectId,
      arguments: [{ value: quads }],
      returnByValue: true,
    })
    const value = probe.result?.value as
      | { point?: Point; blocker?: string | null }
      | undefined
    if (value?.point) return { center, point: value.point }
    if (value && 'blocker' in value) {
      return value.blocker ? { center, blocker: value.blocker } : { center }
    }
  } catch {
    // fall through to the plain center
  }
  return { center, point: center }
}

/**
 * Centers the element, then answers once its box has held still for one
 * interval or the budget is spent: the cover wait's "stopped moving", asked of
 * the page itself so that it costs no trips.
 */
const CENTER_AND_HOLD_FN = `function(pollMs,budgetMs){
  var el=this.nodeType===1?this:this.parentElement;
  if(!el||!el.scrollIntoView)return false;
  el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
  var box=function(){var r=el.getBoundingClientRect();
    return [Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)].join(',')};
  return new Promise(function(resolve){
    var last=box(),start=performance.now();
    var tick=function(){
      var now=box();
      if(now===last||performance.now()-start>=budgetMs)resolve(now===last);
      else{last=now;setTimeout(tick,pollMs);}
    };
    setTimeout(tick,pollMs);
  });
}`

/**
 * The whole click in one trip, for a browser at the far end of a slow link
 * (core/batch.ts): scroll to the element, measure it, ask the page what sits
 * under the click point, and press there. When something covers it (a sticky
 * header after the scroll, on most phone pages), the same trip centers the
 * element, waits for it to hold still and asks again. Answers where it
 * clicked. Undefined: nothing was pressed (no batch on this session, or the
 * element stays covered or has no place on screen), and the caller goes step
 * by step as before.
 */
export async function clickInOneTrip(
  session: ProtocolApi,
  backendNodeId: number,
  button: string,
  clickCount: number,
  cover: { pollMs: number; waitMs: number },
): Promise<Point | undefined> {
  const batch = remoteBatch(session)
  if (!batch) return undefined
  const FIRST = 3
  const AGAIN = 6
  const element = ref(0, 'object', 'objectId')
  const pointOf = (step: number, ...axis: string[]) =>
    ref(step, 'result', 'value', 'point', ...axis)
  const clear = pointOf(FIRST)
  const probe = (quads: number) => ({
    method: 'Runtime.callFunctionOn',
    params: {
      functionDeclaration: CLICK_PROBE_FN,
      objectId: element,
      arguments: [{ value: ref(quads, 'quads') }],
      returnByValue: true,
    },
  })
  const measure = {
    method: 'DOM.getContentQuads',
    params: { backendNodeId },
  }
  const mouse = (type: string, more: Record<string, unknown> = {}) => ({
    method: 'Input.dispatchMouseEvent',
    params: {
      type,
      x: first(pointOf(FIRST, 'x'), pointOf(AGAIN, 'x')),
      y: first(pointOf(FIRST, 'y'), pointOf(AGAIN, 'y')),
      ...more,
    },
  })
  const pressed = { button, clickCount, modifiers: 0 }
  let answers: StepAnswer[] | undefined
  try {
    answers = await batch([
      { method: 'DOM.resolveNode', params: { backendNodeId } },
      { method: 'DOM.scrollIntoViewIfNeeded', params: { backendNodeId } },
      measure,
      probe(2),
      {
        unless: clear,
        method: 'Runtime.callFunctionOn',
        params: {
          functionDeclaration: CENTER_AND_HOLD_FN,
          objectId: element,
          arguments: [{ value: cover.pollMs }, { value: cover.waitMs }],
          awaitPromise: true,
          returnByValue: true,
        },
      },
      { ...measure, unless: clear },
      { ...probe(5), unless: clear },
      mouse('mouseMoved'),
      mouse('mousePressed', pressed),
      mouse('mouseReleased', pressed),
    ])
  } catch {
    return undefined
  }
  // Pressed only when the page gave a point; a press that went out is a click
  // even when the page left before its release was answered.
  const pointAt = (step: number) =>
    (
      stepResult(answers?.[step])?.result as
        | { value?: { point?: Point } }
        | undefined
    )?.value?.point
  const point = pointAt(FIRST) ?? pointAt(AGAIN)
  if (!point || !stepResult(answers?.[AGAIN + 2])) return undefined
  return point
}

/** Scrolls the element to the middle of its scroller: out from under a sticky header. */
export async function centerElement(
  session: ProtocolApi,
  objectId: string | undefined,
): Promise<void> {
  if (!objectId) return
  await session.Runtime.callFunctionOn({
    functionDeclaration:
      "function(){if(this.scrollIntoView)this.scrollIntoView({block:'center',inline:'center',behavior:'instant'})}",
    objectId,
  }).catch(() => undefined)
}

/**
 * Presses the element itself, whatever covers it: focus, then its own click(), with
 * a user gesture so a popup or a download it opens is allowed. Answers why it would
 * not press ('detached', 'disabled'), or null once pressed.
 */
const PRESS_FN = `function(){
  var el=this.nodeType===1?this:this.parentElement;
  var refused=function(){
    if(!el||!el.isConnected)return 'detached';
    if(el.matches&&el.matches(':disabled'))return 'disabled';
    return null;
  };
  var why=refused();if(why)return why;
  if(el.focus)el.focus({preventScroll:true});
  why=refused();if(why)return why;
  if(typeof el.click==='function')el.click();
  else el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,composed:true}));
  return null;
}`

export async function pressElement(
  session: ProtocolApi,
  backendNodeId: number,
  objectId: string | undefined,
): Promise<'detached' | 'disabled' | null> {
  const pressed = await session.Runtime.callFunctionOn({
    functionDeclaration: PRESS_FN,
    objectId: objectId ?? (await resolveObjectId(session, backendNodeId)),
    returnByValue: true,
    userGesture: true,
  })
  if (pressed.exceptionDetails) {
    throw new Error('Could not click the element directly.')
  }
  const why = pressed.result?.value
  return why === 'detached' || why === 'disabled' ? why : null
}

export async function focusElement(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<void> {
  // By backend id: pushing a node to the frontend first fails with "Document
  // needs to be requested first" on a page whose DOM was never asked for.
  await session.DOM.focus({ backendNodeId })
}

export async function jsClick(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<void> {
  const objectId = await resolveObjectId(session, backendNodeId)
  await session.Runtime.callFunctionOn({
    functionDeclaration: 'function(){this.click()}',
    objectId,
  })
}

async function resolveObjectId(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<string> {
  const resolved = await session.DOM.resolveNode({ backendNodeId })
  const objectId = resolved.object?.objectId
  if (!objectId)
    throw new Error('Element not found in DOM. Take a new snapshot.')
  return objectId
}

export async function getInputValue(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<string> {
  try {
    const value = await callOnElement(
      session,
      backendNodeId,
      'function(){return this.value??this.textContent??""}',
    )
    return (value as string) ?? ''
  } catch {
    return ''
  }
}

export async function callOnElement(
  session: ProtocolApi,
  backendNodeId: number,
  fn: string,
  args?: unknown[],
): Promise<unknown> {
  const objectId = await resolveObjectId(session, backendNodeId)
  const result = await session.Runtime.callFunctionOn({
    functionDeclaration: fn,
    objectId,
    returnByValue: true,
    ...(args && { arguments: args.map((value) => ({ value })) }),
  })
  return result.result?.value
}
