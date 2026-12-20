import { describe, expect, it } from 'vitest'
import { fitView, MAX_PX_PER_SECOND, pxToTime, timeToPx } from './laneView'

// A 100 s Clip on a 1000 px track: fit is 10 px/s.
const D = 100
const W = 1000

describe('fitView', () => {
  it('shows the whole Clip', () => {
    expect(fitView(D, W)).toEqual({ start: 0, pxPerSecond: 10 })
  })
})

describe('time and pixels', () => {
  const view = { start: 20, pxPerSecond: 50 }
  it('maps time to a track pixel', () => {
    expect(timeToPx(view, 20)).toBe(0)
    expect(timeToPx(view, 22.5)).toBe(125)
    expect(timeToPx(view, 10)).toBe(-500)
  })
  it('maps a track pixel back to time', () => {
    expect(pxToTime(view, 125)).toBe(22.5)
    expect(pxToTime(view, 0)).toBe(20)
  })
  it('round-trips', () => {
    expect(pxToTime(view, timeToPx(view, 37.3))).toBeCloseTo(37.3, 9)
  })
  it('has a sane maximum zoom', () => {
    expect(MAX_PX_PER_SECOND).toBeGreaterThanOrEqual(200)
    expect(MAX_PX_PER_SECOND).toBeLessThanOrEqual(600)
  })
})
