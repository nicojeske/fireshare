import { describe, expect, it } from 'vitest'
import {
  clampLaneHeight,
  defaultLaneHeight,
  gestureFor,
  laneLayout,
  loadLaneHeight,
  ROW_H,
  dropRowAt,
  rowAtY,
  saveLaneHeight,
  wordsInRect,
  zoneAt,
} from './laneLayout'

describe('laneLayout', () => {
  it('stacks ruler, one 44 px row per Speaker, waveform, Laughter and the scrollbar', () => {
    const l = laneLayout(3)
    expect(ROW_H).toBe(44)
    expect([0, 1, 2].map(l.rowTop)).toEqual([18, 62, 106])
    expect(l.waveY).toBe(150)
    expect(l.laughY).toBe(150 + 48)
    expect(l.height).toBe(150 + 48 + 14 + 4 + 16) // + padding + the scrollbar
  })
  it('grows by one row height per Speaker', () => {
    expect(laneLayout(4).height - laneLayout(3).height).toBe(44)
  })
})

describe('zoneAt', () => {
  const l = laneLayout(2)
  it('names what lies at a y below the track top', () => {
    expect(zoneAt(l, 5)).toEqual({ zone: 'ruler' })
    expect(zoneAt(l, 18)).toEqual({ zone: 'row', row: 0 })
    expect(zoneAt(l, 61)).toEqual({ zone: 'row', row: 0 })
    expect(zoneAt(l, 62)).toEqual({ zone: 'row', row: 1 })
    expect(zoneAt(l, l.waveY + 1)).toEqual({ zone: 'wave' })
    expect(zoneAt(l, l.laughY + 1)).toEqual({ zone: 'laugh' })
  })
  it('rowAtY gives the row index or -1', () => {
    expect(rowAtY(l, 70)).toBe(1)
    expect(rowAtY(l, 3)).toBe(-1)
  })
  it('dropRowAt: the row a drag is over; above the rows the first, below the last a new Speaker', () => {
    expect(dropRowAt(l, 3)).toBe(0)
    expect(dropRowAt(l, 70)).toBe(1)
    expect(dropRowAt(l, l.waveY - 1)).toBe(1)
    expect(dropRowAt(l, l.waveY + 1)).toBe(2)
    expect(dropRowAt(l, l.laughY + 5)).toBe(2)
  })
})

describe('defaultLaneHeight', () => {
  it('fits every row when the editor is tall', () => {
    expect(defaultLaneHeight(2, 2000)).toBe(laneLayout(2).height + 40)
  })
  it('is capped at 60% of the editor', () => {
    expect(defaultLaneHeight(14, 1000)).toBe(600)
  })
})

describe('clampLaneHeight', () => {
  it('keeps the lane between a floor and 80% of the editor', () => {
    expect(clampLaneHeight(10, 1000)).toBe(120)
    expect(clampLaneHeight(900, 1000)).toBe(800)
    expect(clampLaneHeight(400, 1000)).toBe(400)
  })
})

describe('remembered lane height', () => {
  const store = () => {
    const m = {}
    return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => (m[k] = String(v)) }
  }
  it('survives a reload', () => {
    const s = store()
    expect(loadLaneHeight(s)).toBeNull()
    saveLaneHeight(s, 333)
    expect(loadLaneHeight(s)).toBe(333)
  })
  it('ignores junk and a missing storage', () => {
    expect(loadLaneHeight({ getItem: () => 'abc' })).toBeNull()
    expect(loadLaneHeight(null)).toBeNull()
    expect(() => saveLaneHeight(null, 3)).not.toThrow()
  })
})

describe('wordsInRect', () => {
  const labels = ['speaker_0', 'speaker_1']
  const l = laneLayout(2)
  const words = [
    { id: 'a', speaker: 'speaker_0', start: 0, end: 1 },
    { id: 'b', speaker: 'speaker_0', start: 2, end: 3 },
    { id: 'c', speaker: 'speaker_1', start: 0.5, end: 1.5 },
    { id: 'd', speaker: 'speaker_1', start: 4, end: 5 },
  ]
  const ids = (r) => wordsInRect(words, labels, l, r).sort()
  it('takes blocks the rectangle touches in time and rows', () => {
    expect(ids({ a: 0.9, b: 2.1, y0: 20, y1: 100 })).toEqual(['a', 'b', 'c'])
  })
  it('only the rows it spans', () => {
    expect(ids({ a: 0, b: 6, y0: 70, y1: 80 })).toEqual(['c', 'd'])
  })
  it('counts a touching edge and takes the rectangle in any corner order', () => {
    expect(ids({ a: 1, b: 0.9, y0: 70, y1: 50 })).toEqual(['a', 'c'])
  })
  it('selects nothing from a rectangle on the ruler or past the rows', () => {
    expect(ids({ a: 0, b: 9, y0: 0, y1: 10 })).toEqual([])
  })
  it('ignores words of an unknown Speaker', () => {
    expect(wordsInRect([{ id: 'x', speaker: 'speaker_9', start: 0, end: 1 }], labels, l, { a: 0, b: 1, y0: 0, y1: 200 })).toEqual([])
  })
})

describe('gestureFor', () => {
  const base = { zone: 'row', shift: false }
  it('routes a pointer-down to its gesture', () => {
    expect(gestureFor({ ...base, boundary: true })).toBe('boundary')
    expect(gestureFor({ ...base, onWord: true, handle: 'end' })).toBe('handle')
    expect(gestureFor({ ...base, onWord: true })).toBe('word')
    expect(gestureFor({ ...base, onWord: true, shift: true })).toBe('toggle')
    expect(gestureFor({ ...base, onTurn: true })).toBe('turn')
    expect(gestureFor({ ...base })).toBe('row-empty')
    expect(gestureFor({ ...base, shift: true })).toBe('marquee')
    expect(gestureFor({ ...base, onTurn: true, shift: true })).toBe('marquee')
    expect(gestureFor({ zone: 'ruler', shift: false })).toBe('range')
    expect(gestureFor({ zone: 'wave', shift: false })).toBe('range')
    expect(gestureFor({ zone: 'laugh', shift: false })).toBe('range')
  })
})
