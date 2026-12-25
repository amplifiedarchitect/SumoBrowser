import type { ScreenshotCaptureOptions } from '@sumo/browser-core/core/screenshot'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { z } from 'zod/v4'
import { defineTool } from './framework'
import { imageSize } from './image-size'

const DEFAULT_SCREENSHOT_FORMAT = 'jpeg'
const DEFAULT_SCREENSHOT_QUALITY = 80
const screenshotFormat = z.enum(['jpeg', 'png', 'webp'])
const screenshotSize = z
  .object({
    width: z.number().int().positive().max(4096).optional(),
    height: z.number().int().positive().max(4096).optional(),
  })
  .strict()

type ScreenshotFormat = z.infer<typeof screenshotFormat>
type ScreenshotSize = z.infer<typeof screenshotSize>

function screenshotQuality(format: ScreenshotFormat, quality?: number) {
  if (format !== 'jpeg') return undefined
  return quality ?? DEFAULT_SCREENSHOT_QUALITY
}

/**
 * How much smaller than the view's device pixels the picture is (no scale: as
 * captured), and the screen's density. The whole view, never cropped, taken as it is on screen and scaled
 * on this side. Never a clip: Chromium lays the page out again at a clip's
 * scale while it takes the picture, and on a phone the page visibly shrank at
 * every screenshot.
 */
async function buildScreenshotScale(
  session: ProtocolApi,
  target?: ScreenshotSize,
): Promise<{ scale?: number; density: number }> {
  const metrics = await session.Page.getLayoutMetrics()
  const viewport = metrics.cssLayoutViewport ?? metrics.layoutViewport
  // Sumo: one image pixel per CSS pixel: the size the page is laid out at. On a
  // high-density screen (2x, 150%) the device pixels would be 4x the image
  // tokens at 2x for the same page, and text down to 11px
  // reads as well at CSS size as at 2x. layoutViewport is in device pixels, so
  // the ratio is the density.
  const density =
    metrics.cssLayoutViewport && viewport.clientWidth > 0
      ? metrics.layoutViewport.clientWidth / viewport.clientWidth
      : 1
  // The scale a clip had: the picture is the view's device pixels times it.
  const scale = Math.min(
    1,
    density > 1 ? 1 / density : 1,
    target?.width !== undefined && viewport.clientWidth > 0
      ? target.width / viewport.clientWidth
      : 1,
    target?.height !== undefined && viewport.clientHeight > 0
      ? target.height / viewport.clientHeight
      : 1,
  )
  return scale < 1 ? { scale, density } : { density }
}

/** "Screenshot of play2048.co, 18:52": the page's site and the local time. */
export function screenshotLabel(
  url: string | undefined,
  now = new Date(),
): string {
  let site = 'the page'
  try {
    if (url) site = new URL(url).host || url
  } catch {
    site = url ?? site
  }
  const time = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`
  return `Screenshot of ${site}, ${time}`
}

export const screenshot = defineTool({
  name: 'screenshot',
  description:
    'Capture a screenshot of the page, returned inline. Defaults to JPEG quality 80 of the whole current viewport at its CSS size (one image pixel per CSS pixel); prefer snapshot for structure/actions.',
  input: z
    .object({
      page: z.number().int(),
      format: screenshotFormat.default(DEFAULT_SCREENSHOT_FORMAT),
      quality: z.number().int().min(0).max(100).optional(),
      size: screenshotSize
        .optional()
        .describe(
          'Max viewport size in CSS pixels, preserving aspect ratio without upscaling. No cap by default; omitted width or height is unconstrained. Ignored for fullPage.',
        ),
      fullPage: z.boolean().optional().describe('Capture beyond the viewport.'),
      annotate: z
        .boolean()
        .optional()
        .describe(
          'Overlay numbered refs from a fresh snapshot. Defaults false.',
        ),
    })
    .strict(),
  annotations: { title: 'Take screenshot', readOnlyHint: true },
  handler: async (args, ctx) => {
    const fullPage = args.fullPage ?? false
    const captureOptions: ScreenshotCaptureOptions = {
      format: args.format,
      fullPage,
      annotate: args.annotate ?? false,
    }
    const quality = screenshotQuality(args.format, args.quality)
    if (quality !== undefined) captureOptions.quality = quality
    let pixelsPerCssPixel: number | undefined
    if (!fullPage) {
      const { session } = await ctx.session.pages.getSession(args.page)
      const { scale, density } = await buildScreenshotScale(session, args.size)
      if (scale !== undefined) captureOptions.scale = scale
      pixelsPerCssPixel = density * (scale ?? 1)
    }

    const result = await ctx.session.screenshot(args.page, captureOptions)
    const bytes = Buffer.from(result.data, 'base64')
    // Sumo: the size of the view the picture shows, in CSS pixels, for a model
    // that names its points as parts of the picture (apps/server relative-points.ts).
    const pixels = pixelsPerCssPixel ? imageSize(bytes) : undefined
    const view =
      pixels && pixelsPerCssPixel
        ? {
            width: Math.round(pixels.width / pixelsPerCssPixel),
            height: Math.round(pixels.height / pixelsPerCssPixel),
          }
        : undefined
    return {
      content: [
        // Sumo: the agent keeps older screenshots out of the model's view and
        // names each by this line (apps/server screenshot-history.ts).
        {
          type: 'text',
          text: screenshotLabel(ctx.session.pages.getInfo?.(args.page)?.url),
        },
        { type: 'image', data: result.data, mimeType: result.mimeType },
      ],
      structuredContent: {
        page: args.page,
        format: args.format,
        bytes: bytes.length,
        ...(result.annotations.length > 0 && {
          annotations: result.annotations,
        }),
      },
      ...(view && { metadata: { view } }),
    }
  },
})
