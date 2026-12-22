import { describe, expect, it } from 'bun:test'
import type { AnchorHTMLAttributes } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Streamdown } from 'streamdown'
import {
  FILE_LINK_REHYPE_PLUGINS,
  localPathFromHref,
  toLocalPath,
} from './file-links.helpers'

describe('toLocalPath', () => {
  it('never makes a link of a network share', () => {
    expect(toLocalPath('file:////evil.example/share/a.html')).toBeNull()
    expect(toLocalPath('file://%5C%5Cevil.example%5Cshare%5Ca.html')).toBeNull()
    expect(toLocalPath('//evil.example/share/a.html')).toBeNull()
    expect(toLocalPath('\\\\evil.example\\share\\a.html')).toBeNull()
  })

  it('recognizes file URLs, Windows drive paths and absolute POSIX paths', () => {
    expect(toLocalPath('file:///home/me/report%201.md')).toBe(
      '/home/me/report 1.md',
    )
    expect(toLocalPath('file:///C:/Users/me/out.csv')).toBe(
      'C:/Users/me/out.csv',
    )
    expect(toLocalPath('C:\\Users\\me\\out.csv')).toBe('C:\\Users\\me\\out.csv')
    expect(toLocalPath('/tmp/out.txt')).toBe('/tmp/out.txt')
  })

  it('leaves web links alone', () => {
    expect(toLocalPath('https://example.com/a')).toBeNull()
    expect(toLocalPath('//cdn.example.com/a')).toBeNull()
    expect(toLocalPath('#section')).toBeNull()
    expect(toLocalPath('mailto:a@b.c')).toBeNull()
  })
})

const ProbeAnchor = ({
  href,
  children,
}: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) => (
  <span data-local={localPathFromHref(href) ?? ''} data-href={href ?? ''}>
    {children}
  </span>
)

function render(markdown: string) {
  return renderToStaticMarkup(
    <Streamdown
      mode="static"
      rehypePlugins={FILE_LINK_REHYPE_PLUGINS}
      components={{ a: ProbeAnchor }}
    >
      {markdown}
    </Streamdown>,
  )
}

describe('FILE_LINK_REHYPE_PLUGINS', () => {
  it('carries local paths past the sanitizer to the link component', () => {
    expect(render('[report](file:///C:/Users/me/report.md)')).toContain(
      'data-local="C:/Users/me/report.md"',
    )
    expect(render('[notes](/home/me/notes.txt)')).toContain(
      'data-local="/home/me/notes.txt"',
    )
  })

  it('links relative file links and paths written as code (bug list B1)', () => {
    expect(render('[the game](game.html)')).toContain('data-local="game.html"')
    expect(render('[pic](./out/shot.PNG)')).toContain(
      'data-local="./out/shot.PNG"',
    )
    expect(render('Saved to `C:\\Users\\me\\game.html`.')).toContain(
      'data-local="C:\\Users\\me\\game.html"',
    )
    expect(render('See `/mnt/c/work/out.pdf`')).toContain(
      'data-local="/mnt/c/work/out.pdf"',
    )
    expect(render('Open `file:///C:/a%20b/x.html`')).toContain(
      'data-local="C:/a b/x.html"',
    )
  })

  it('leaves code that is not a local path, and code blocks, alone', () => {
    expect(render('Call `/api/chat` now')).not.toContain('data-local')
    expect(render('Run `npm test`')).not.toContain('data-local')
    expect(render('```\nC:\\Users\\me\\x.txt\n```')).not.toContain('data-local')
    expect(render('[site](example.com)')).not.toContain('data-local="example')
  })

  it('keeps web links as they were and still strips unsafe ones', () => {
    const web = render('[site](https://example.com/x)')
    expect(web).toContain('data-href="https://example.com/x"')
    expect(web).toContain('data-local=""')
    expect(render('[x](javascript:alert(1))')).not.toContain('javascript:')
  })
})
