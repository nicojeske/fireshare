import { describe, expect, it } from 'vitest'
import { fitView, followView, MAX_PX_PER_SECOND, panBy, pxToTime, revealView, tickLabel, ticksBetween, tickStep, timeToPx, zoomAround } from './laneView'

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

describe('tickStep', () => {
  it('picks the smallest step that keeps ticks at least 80 px apart', () => {
    expect(tickStep(300)).toBe(0.5) // 150 px; 0.2 s would be 60 px
    expect(tickStep(100)).toBe(1)
    expect(tickStep(50)).toBe(2)
    expect(tickStep(10)).toBe(10)
    expect(tickStep(1)).toBe(120)
    expect(tickStep(0.28)).toBe(300)
  })
  it('falls back to the largest step when zoomed far out', () => {
    expect(tickStep(0.01)).toBe(600)
  })
})

describe('ticksBetween', () => {
  it('lists multiples of the step inside the range, clipped to 0..duration', () => {
    expect(ticksBetween(3, 11, 5, D)).toEqual([5, 10])
    expect(ticksBetween(-20, 4, 2, D)).toEqual([0, 2, 4])
    expect(ticksBetween(95, 140, 5, D)).toEqual([95, 100])
  })
  it('has no float drift on fractional steps', () => {
    expect(ticksBetween(0, 1, 0.2, D)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1])
  })
})

describe('tickLabel', () => {
  it('writes seconds, with decimals only for sub-second steps', () => {
    expect(tickLabel(5, 5)).toBe('5s')
    expect(tickLabel(2.5, 0.5)).toBe('2.5s')
    expect(tickLabel(3, 0.5)).toBe('3.0s')
  })
  it('writes minutes once past a minute', () => {
    expect(tickLabel(60, 60)).toBe('1:00')
    expect(tickLabel(150, 30)).toBe('2:30')
    expect(tickLabel(3600, 300)).toBe('60:00')
  })
})

describe('followView (page flip)', () => {
  const view = { start: 20, pxPerSecond: 50 } // 20-40
  it('stays put while the playhead is inside the view', () => {
    expect(followView(view, 20, D, W)).toBe(view)
    expect(followView(view, 39.9, D, W)).toBe(view)
  })
  it('flips forward by one page when the playhead passes the right edge', () => {
    expect(followView(view, 40.1, D, W)).toEqual({ start: 40, pxPerSecond: 50 })
  })
  it('jumps to the playhead when it is before the left edge', () => {
    const next = followView(view, 5, D, W)
    expect(next.pxPerSecond).toBe(50)
    expect(next.start).toBeLessThanOrEqual(5)
    expect(next.start).toBeGreaterThan(0)
  })
  it('jumps when the playhead is far past the right edge', () => {
    const next = followView(view, 90, D, W)
    expect(next.start).toBeLessThanOrEqual(90)
    expect(next.start + W / 50).toBeGreaterThan(90)
  })
  it('does not flip past the end of the Clip', () => {
    expect(followView({ start: 70, pxPerSecond: 50 }, 100.5, D, W).start).toBe(80)
  })
})

describe('revealView', () => {
  const view = { start: 20, pxPerSecond: 50 }
  it('leaves a visible time alone', () => {
    expect(revealView(view, 30, D, W)).toBe(view)
  })
  it('pans the least that brings an earlier time to the left edge', () => {
    expect(revealView(view, 12, D, W).start).toBe(12)
  })
  it('pans the least that brings a later time to the right edge', () => {
    expect(revealView(view, 47, D, W).start).toBe(27)
  })
})
