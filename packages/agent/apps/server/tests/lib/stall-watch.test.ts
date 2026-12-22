import { describe, expect, it } from 'bun:test'
import { startStallWatch } from '../../src/lib/stall-watch'

describe('startStallWatch', () => {
  it('reports a blocked event loop with its length, and nothing while it runs freely', async () => {
    const stalls: number[] = []
    const stop = startStallWatch((ms) => stalls.push(ms), {
      intervalMs: 50,
      thresholdMs: 300,
    })
    await Bun.sleep(200)
    expect(stalls).toEqual([])
    const until = performance.now() + 600
    while (performance.now() < until) {
      // block the loop
    }
    await Bun.sleep(120)
    stop()
    expect(stalls.length).toBe(1)
    expect(stalls[0]).toBeGreaterThanOrEqual(400)
  })
})
