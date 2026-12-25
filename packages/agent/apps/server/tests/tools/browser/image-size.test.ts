import { describe, expect, it } from 'bun:test'
import { imageSize } from '@sumo/browser-mcp/tools/image-size'
import { Jimp } from 'jimp'

describe('imageSize', () => {
  it('reads the size of a JPEG and a PNG from its bytes', async () => {
    const image = new Jimp({ width: 1535, height: 945, color: 0xffffffff })
    for (const mime of ['image/jpeg', 'image/png'] as const) {
      expect(imageSize(await image.getBuffer(mime))).toEqual({
        width: 1535,
        height: 945,
      })
    }
  })

  it('reads the three kinds of WebP', () => {
    const webp = (chunk: string, at: number, bytes: number[]) => {
      const data = Buffer.alloc(30)
      data.write('RIFF', 0)
      data.write(`WEBP${chunk}`, 8)
      data.set(bytes, at)
      return data
    }
    const size = { width: 1535, height: 945 }
    expect(imageSize(webp('VP8 ', 26, [0xff, 0x05, 0xb1, 0x03]))).toEqual(size)
    expect(imageSize(webp('VP8L', 21, [0xfe, 0x05, 0xec, 0x00]))).toEqual(size)
    expect(
      imageSize(webp('VP8X', 24, [0xfe, 0x05, 0x00, 0xb0, 0x03, 0x00])),
    ).toEqual(size)
  })

  it('says nothing about other bytes', () => {
    expect(imageSize(Buffer.from('jpeg-data', 'base64'))).toBeUndefined()
    expect(imageSize(new Uint8Array())).toBeUndefined()
  })
})
