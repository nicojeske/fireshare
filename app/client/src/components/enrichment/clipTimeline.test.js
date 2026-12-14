import { describe, expect, it } from 'vitest'
import { buildTimeline } from './clipTimeline'

const ctx = {
  clip: { duration: 60 },
  visual: {
    key_moment: { setup_start: 10, payoff: 20, reaction_end: 30 },
    visual_events: [{ t: 15, type: 'kill', desc: 'a kill' }],
  },
  audio_cues: [
    { t: 5, source: 'ebur128', kind: 'loudness_jump' },
    { t: 18, end: 20, source: 'scribe', kind: 'laughter' },
    { t: 22, source: 'ebur128', kind: 'loudness_jump' },
  ],
}

describe('buildTimeline', () => {
  it('builds the Key Moment, events and one lane per source with cues', () => {
    const tl = buildTimeline(ctx, null)
    expect(tl.keyMoment).toEqual({ start: 10, payoff: 20, end: 30 })
    expect(tl.events).toHaveLength(1)
    expect(tl.lanes.map((l) => l.source)).toEqual(['ebur128', 'scribe'])
    expect(tl.lanes[0].cues).toHaveLength(2)
  })
  it('spans the whole source and marks items outside the trim', () => {
    const tl = buildTimeline(ctx, { start: 12, end: 25 })
    expect(tl.range).toEqual({ start: 0, end: 60 })
    expect(tl.events[0].outside).toBe(false)
    expect(tl.lanes[0].cues.map((c) => c.outside)).toEqual([true, false])
  })
  it('omits missing parts and falls back to the latest item for the end', () => {
    const tl = buildTimeline({ clip: {}, visual: null, audio_cues: [{ t: 7, source: 'gemini', kind: 'cheer' }] }, null)
    expect(tl.keyMoment).toBeNull()
    expect(tl.events).toEqual([])
    expect(tl.range.end).toBe(7)
  })
})
