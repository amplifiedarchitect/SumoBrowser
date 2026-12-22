/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { Jimp } from 'jimp'

const DEFAULT_JPEG_QUALITY = 80

/**
 * Scales a captured picture (base64) by `scale` (below 1), keeping its shape,
 * in the format it was taken in. The screenshot tool asks it on a high-density
 * screen, for one picture pixel per CSS pixel (screenshot.ts `scale`).
 */
export async function scaleScreenshot(
  data: string,
  format: 'png' | 'jpeg',
  quality: number | undefined,
  scale: number,
): Promise<{ data: string; width: number }> {
  const image = await Jimp.read(Buffer.from(data, 'base64'))
  const width = Math.max(1, Math.round(image.bitmap.width * scale))
  const height = Math.max(1, Math.round(image.bitmap.height * scale))
  if (width >= image.bitmap.width) return { data, width: image.bitmap.width }
  image.resize({ w: width, h: height })
  const out =
    format === 'png'
      ? await image.getBuffer('image/png')
      : await image.getBuffer('image/jpeg', {
          quality: quality ?? DEFAULT_JPEG_QUALITY,
        })
  return { data: out.toString('base64'), width }
}
