import { describe, expect, it } from 'bun:test'
import type {
  ScreenshotCaptureOptions,
  ScreenshotCaptureResult,
} from '@sumo/browser-core/core/screenshot'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { executeTool } from '@sumo/browser-mcp/tools/framework'
import { screenshot, screenshotLabel } from '@sumo/browser-mcp/tools/screenshot'

describe('screenshot tool', () => {
  it('defaults annotate to false and returns inline JPEG content', async () => {
    let captured:
      | { page: number; options: ScreenshotCaptureOptions }
      | undefined
    const session = {
      screenshot: async (page: number, options: ScreenshotCaptureOptions) => {
        captured = { page, options }
        return {
          data: 'jpeg-data',
          mimeType: `image/${options.format}`,
          annotations: options.annotate
            ? [
                {
                  ref: 'e1',
                  number: 1,
                  role: 'button',
                  name: 'Save',
                  box: { x: 1, y: 2, width: 3, height: 4 },
                },
              ]
            : [],
        } satisfies ScreenshotCaptureResult
      },
      pages: {
        getSession: async () => ({
          session: {
            Page: {
              getLayoutMetrics: async () => ({
                layoutViewport: {
                  pageX: 0,
                  pageY: 0,
                  clientWidth: 2048,
                  clientHeight: 1536,
                },
                cssLayoutViewport: {
                  pageX: 5,
                  pageY: 7,
                  clientWidth: 2048,
                  clientHeight: 1536,
                },
              }),
            },
          },
        }),
      },
    } as unknown as BrowserSession

    const result = await executeTool(screenshot, { page: 3 }, { session })

    expect(captured).toEqual({
      page: 3,
      options: {
        format: 'jpeg',
        quality: 80,
        fullPage: false,
        annotate: false,
      },
    })
    expect(result.content).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(/^Screenshot of the page, \d{1,2}:\d{2}$/),
      },
      { type: 'image', data: 'jpeg-data', mimeType: 'image/jpeg' },
    ])
    expect(result.structuredContent).toEqual({
      page: 3,
      format: 'jpeg',
      bytes: Buffer.from('jpeg-data', 'base64').length,
    })
  })

  it('passes annotate false through to the browser session', async () => {
    let captured:
      | { page: number; options: ScreenshotCaptureOptions }
      | undefined
    const session = {
      screenshot: async (page: number, options: ScreenshotCaptureOptions) => {
        captured = { page, options }
        return {
          data: 'jpeg-data',
          mimeType: `image/${options.format}`,
          annotations: [],
        } satisfies ScreenshotCaptureResult
      },
      pages: {},
    } as unknown as BrowserSession

    const result = await executeTool(
      screenshot,
      { page: 3, fullPage: true, annotate: false, size: { width: 1 } },
      { session },
    )

    expect(captured).toEqual({
      page: 3,
      options: {
        format: 'jpeg',
        quality: 80,
        fullPage: true,
        annotate: false,
      },
    })
    expect(result.content).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(/^Screenshot of the page, \d{1,2}:\d{2}$/),
      },
      { type: 'image', data: 'jpeg-data', mimeType: 'image/jpeg' },
    ])
    expect(result.structuredContent).toEqual({
      page: 3,
      format: 'jpeg',
      bytes: Buffer.from('jpeg-data', 'base64').length,
    })
  })

  // A 2x screen: never more than one image pixel per CSS pixel (scale 1/2),
  // less only when a supplied size asks for it. Never a clip (a
  // clip makes Chromium lay the page out again: it visibly shrank on a phone);
  // the view is taken as it is and scaled by `scale` on the PC.
  it.each([
    [{ width: 1024, height: 768 }, 768 / 1800],
    [{ width: 1024 }, 0.5],
    [{ height: 768 }, 768 / 1800],
    [{ width: 4096, height: 4096 }, 0.5],
    [{}, 0.5],
  ])('caps only supplied dimensions for size %j', async (size, scale) => {
    let captured: ScreenshotCaptureOptions | undefined
    const session = {
      screenshot: async (_page: number, options: ScreenshotCaptureOptions) => {
        captured = options
        return { data: 'jpeg-data', mimeType: 'image/jpeg', annotations: [] }
      },
      pages: {
        getSession: async () => ({
          session: {
            Page: {
              getLayoutMetrics: async () => ({
                layoutViewport: {
                  pageX: 10,
                  pageY: 14,
                  clientWidth: 2880,
                  clientHeight: 3600,
                },
                cssLayoutViewport: {
                  pageX: 5,
                  pageY: 7,
                  clientWidth: 1440,
                  clientHeight: 1800,
                },
              }),
            },
          },
        }),
      },
    } as unknown as BrowserSession
    await executeTool(screenshot, { page: 3, size }, { session })
    expect(captured?.clip).toBeUndefined()
    expect(captured?.scale).toBe(scale)
  })

  it.each([{ width: 0 }, { height: 4097 }, { width: 1.5 }])(
    'rejects invalid supplied dimensions %j',
    (size) => {
      expect(screenshot.input.safeParse({ page: 3, size }).success).toBe(false)
    },
  )

  it('names the site and the time in its first line', () => {
    const at = new Date(2026, 11, 14, 18, 52)
    expect(screenshotLabel('https://play2048.co/', at)).toBe(
      'Screenshot of play2048.co, 18:52',
    )
    expect(screenshotLabel('about:blank', at)).toBe(
      'Screenshot of about:blank, 18:52',
    )
    expect(screenshotLabel(undefined, new Date(2026, 0, 1, 9, 5))).toBe(
      'Screenshot of the page, 9:05',
    )
  })
})
