import { describe, expect, it, vi } from 'vitest'
import { createPlayhead, playheadToSource, seekTarget, trimFromInfo } from './clipSeek'

describe('trimFromInfo', () => {
  it('is null for an untrimmed Clip', () => {
    expect(trimFromInfo({ has_crop: false, start_time: 5, end_time: 9 })).toBeNull()
    expect(trimFromInfo(undefined)).toBeNull()
  })
  it('reads start/end of a cropped Clip', () => {
    expect(trimFromInfo({ has_crop: true, start_time: 10, end_time: 40 })).toEqual({ start: 10, end: 40 })
    expect(trimFromInfo({ has_crop: true, start_time: null, end_time: 40 })).toEqual({ start: 0, end: 40 })
    expect(trimFromInfo({ has_crop: true, start_time: 10, end_time: null })).toEqual({ start: 10, end: null })
  })
})

describe('seekTarget', () => {
  it('is the source second on an untrimmed Clip', () => {
    expect(seekTarget(12.5, null)).toBe(12.5)
  })
  it('subtracts start_time on a trimmed Clip', () => {
    expect(seekTarget(25, { start: 10, end: 40 })).toBe(15)
    expect(seekTarget(10, { start: 10, end: 40 })).toBe(0)
    expect(seekTarget(40, { start: 10, end: 40 })).toBe(30)
  })
  it('is null outside the trim', () => {
    expect(seekTarget(9.9, { start: 10, end: 40 })).toBeNull()
    expect(seekTarget(40.1, { start: 10, end: 40 })).toBeNull()
  })
  it('has no upper bound when end is unknown', () => {
    expect(seekTarget(500, { start: 10, end: null })).toBe(490)
  })
  it('rejects non-numbers', () => {
    expect(seekTarget(undefined, null)).toBeNull()
    expect(seekTarget(NaN, null)).toBeNull()
  })
})

describe('playheadToSource', () => {
  it('adds start_time back', () => {
    expect(playheadToSource(15, { start: 10, end: 40 })).toBe(25)
    expect(playheadToSource(15, null)).toBe(15)
  })
})

describe('createPlayhead', () => {
  it('holds the value and notifies subscribers on change only', () => {
    const p = createPlayhead()
    const fn = vi.fn()
    const off = p.subscribe(fn)
    expect(p.get()).toBe(0)
    p.set(3)
    p.set(3)
    expect(p.get()).toBe(3)
    expect(fn).toHaveBeenCalledTimes(1)
    off()
    p.set(4)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
