import { describe, expect, it } from 'vitest'
import { fitView, MAX_PX_PER_SECOND, panBy, pxToTime, timeToPx, zoomAround } from './laneView'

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

describe('zoomAround', () => {
  it('keeps the anchor time at the same pixel', () => {
    const view = { start: 20, pxPerSecond: 50 }
    const next = zoomAround(view, 2, 30, D, W)
    expect(next.pxPerSecond).toBe(100)
    expect(timeToPx(next, 30)).toBeCloseTo(timeToPx(view, 30), 9)
  })
  it('zooms out around the anchor too', () => {
    const view = { start: 20, pxPerSecond: 50 }
    const next = zoomAround(view, 0.5, 30, D, W)
    expect(next.pxPerSecond).toBe(25)
    expect(timeToPx(next, 30)).toBeCloseTo(timeToPx(view, 30), 9)
  })
  it('never zooms out past the whole Clip', () => {
    const next = zoomAround({ start: 20, pxPerSecond: 12 }, 0.1, 30, D, W)
    expect(next).toEqual({ start: 0, pxPerSecond: 10 })
  })
  it('never zooms in past the maximum', () => {
    const next = zoomAround({ start: 0, pxPerSecond: 250 }, 10, 5, D, W)
    expect(next.pxPerSecond).toBe(MAX_PX_PER_SECOND)
  })
  it('stays inside the Clip when the anchor is near an edge', () => {
    const next = zoomAround({ start: 90, pxPerSecond: 100 }, 0.5, 99, D, W)
    expect(next.start + W / next.pxPerSecond).toBeLessThanOrEqual(D)
    expect(next.start).toBeGreaterThanOrEqual(0)
  })
})

describe('panBy', () => {
  const view = { start: 20, pxPerSecond: 50 } // shows 20 s: 20-40
  it('moves the view by seconds', () => {
    expect(panBy(view, 5, D, W)).toEqual({ start: 25, pxPerSecond: 50 })
    expect(panBy(view, -5, D, W).start).toBe(15)
  })
  it('stops at the Clip start', () => {
    expect(panBy(view, -50, D, W).start).toBe(0)
  })
  it('stops when the view reaches the Clip end', () => {
    expect(panBy(view, 500, D, W).start).toBe(80)
  })
  it('cannot pan a fitted view', () => {
    expect(panBy(fitView(D, W), 5, D, W)).toEqual(fitView(D, W))
  })
})
