import { describe, expect, it } from 'vitest'
import { qualityFlags } from './clipFlags'

const clean = () => ({
  steps: { ebur128: { status: 'done' }, scribe: { status: 'done' }, embed: { status: 'done' }, gemini: { status: 'done' } },
  transcript: { speakers: [{ label: 's1', status: 'confirmed', name: 'A' }] },
  visual: { summary: 's', visual_summary: 'v', key_moment: { setup_start: 5, payoff: 10, reaction_end: 20 } },
  audio_cues: [{ t: 18, end: 20.4, source: 'scribe', kind: 'laughter' }],
})
const ids = (ctx) => qualityFlags(ctx).map((f) => f.id)

describe('qualityFlags', () => {
  it('flags known steps that are missing entirely, and uses live speakers for the anonymous flag', () => {
    const ctx = clean()
    delete ctx.steps.gemini
    expect(qualityFlags(ctx).find((f) => f.id === 'steps-not-done').label).toBe('Steps not done: gemini')
    const anon = [{ label: 's1', status: 'anonymous' }]
    expect(ids(clean())).not.toContain('anonymous-speakers')
    expect(qualityFlags(clean(), anon).map((f) => f.id)).toContain('anonymous-speakers')
  })
  it('returns no flags for a clean Clip', () => {
    expect(qualityFlags(clean())).toEqual([])
  })
  it('flags a Key Moment ending more than 0.5 s before the last laughter cue, with its time', () => {
    const ctx = clean()
    ctx.audio_cues.push({ t: 25, end: 26, source: 'scribe', kind: 'laughter' })
    const f = qualityFlags(ctx).find((x) => x.id === 'key-moment-early')
    expect(f).toMatchObject({ t: 26 })
  })
  it('does not flag when the gap is 0.5 s or less, without laughter, or without a Key Moment', () => {
    const a = clean()
    a.audio_cues = [{ t: 20, end: 20.5, source: 'scribe', kind: 'laughter' }]
    expect(ids(a)).not.toContain('key-moment-early')
    const b = clean()
    b.audio_cues = [{ t: 50, source: 'ebur128', kind: 'loudness_jump' }]
    expect(ids(b)).not.toContain('key-moment-early')
    const c = clean()
    delete c.visual.key_moment
    c.audio_cues = [{ t: 50, source: 'gemini', kind: 'laughter' }]
    expect(ids(c)).not.toContain('key-moment-early')
  })
  it('counts gemini laughter cues too', () => {
    const ctx = clean()
    ctx.audio_cues = [{ t: 30, source: 'gemini', kind: 'laughter' }]
    expect(ids(ctx)).toContain('key-moment-early')
  })
  it('flags anonymous Speakers with their count', () => {
    const ctx = clean()
    ctx.transcript.speakers = [
      { label: 's1', status: 'anonymous' },
      { label: 's2', status: 'suggested' },
      { label: 's3', status: 'confirmed' },
    ]
    expect(qualityFlags(ctx).find((x) => x.id === 'anonymous-speakers').label).toBe('2 anonymous Speakers')
    ctx.transcript.speakers = [{ label: 's1', status: 'anonymous' }]
    expect(qualityFlags(ctx).find((x) => x.id === 'anonymous-speakers').label).toBe('1 anonymous Speaker')
  })
  it('flags any step that is not done', () => {
    const ctx = clean()
    ctx.steps.gemini = { status: 'failed' }
    expect(qualityFlags(ctx).find((x) => x.id === 'steps-not-done').label).toContain('gemini')
  })
  it('flags a missing visual summary', () => {
    const ctx = clean()
    ctx.visual = {}
    expect(ids(ctx)).toContain('no-visual-summary')
    const other = clean()
    other.visual.visual_summary = ''
    expect(ids(other)).toContain('no-visual-summary')
  })
  it('tolerates a sparse context', () => {
    expect(() => qualityFlags({})).not.toThrow()
  })
})
