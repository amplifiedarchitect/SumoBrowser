import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { GetForAndroid, SUMO_ANDROID_URL } from './GetForAndroid'

describe('Get for Android', () => {
  it('starts as a button, with no QR code until it is clicked', () => {
    const html = renderToStaticMarkup(<GetForAndroid linkOn />)
    expect(html).toContain('Get for Android')
    expect(html).not.toContain('get-for-android-qr')
  })

  it("points at Sumo's own address, which the site forwards", () => {
    expect(SUMO_ANDROID_URL).toBe(
      'https://amplifiedarchitect.com/sumo/get/android',
    )
  })
})
