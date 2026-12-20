import { describe, expect, it } from 'vitest'
import { buildOffsets, currentPosition, estimateHeight, groupTurns, speakerName, visibleRange } from './clipTranscript'

const transcript = {
  speakers: [
    { label: 'speaker_0', status: 'confirmed', name: 'Ana' },
    { label: 'speaker_1', status: 'anonymous' },
  ],
  turns: [
    { speaker: 'speaker_0', start: 0, end: 1, text: 'a b' },
    { speaker: 'speaker_1', start: 2, end: 3, text: 'c d' },
    { speaker: 'speaker_0', start: 4, end: 5, text: 'e' },
  ],
  words: [
    { text: 'a', start: 0, end: 0.5, speaker: 'speaker_0' },
    { text: 'b', start: 0.5, end: 1, speaker: 'speaker_0' },
    { text: 'c', start: 2, end: 2.5, speaker: 'speaker_1' },
    { text: 'd', start: 2.5, end: 3, speaker: 'speaker_1' },
    { text: 'e', start: 4, end: 5, speaker: 'speaker_0' },
  ],
}

describe('groupTurns', () => {
  it('assigns every word to its turn', () => {
    const t = groupTurns(transcript)
    expect(t.map((x) => x.words.map((w) => w.text))).toEqual([['a', 'b'], ['c', 'd'], ['e']])
    expect(t[1].speaker).toBe('speaker_1')
  })
  it('puts a word in a turn of its own Speaker when turns overlap (Crosstalk)', () => {
    const t = groupTurns({
      turns: [
        { speaker: 'speaker_2', start: 5, end: 7 },
        { speaker: 'speaker_0', start: 5.4, end: 6.3 },
      ],
      words: [
        { text: 'nein', start: 5, end: 5.4, speaker: 'speaker_2' },
        { text: 'doch', start: 5.4, end: 5.8, speaker: 'speaker_0' },
        { text: 'warte', start: 5.5, end: 6, speaker: 'speaker_2' },
        { text: 'genau', start: 5.8, end: 6.3, speaker: 'speaker_0' },
        { text: 'kurz', start: 6.4, end: 7, speaker: 'speaker_2' },
      ],
    })
    expect(t.map((x) => x.words.map((w) => w.text))).toEqual([['nein', 'warte', 'kurz'], ['doch', 'genau']])
  })
  it('keeps the unsure flag on words', () => {
    const t = groupTurns({
      ...transcript,
      words: transcript.words.map((w, i) => (i === 1 ? { ...w, unsure: true } : w)),
    })
    expect(t[0].words.map((w) => w.unsure)).toEqual([false, true])
  })
  it('is empty without a transcript', () => {
    expect(groupTurns(undefined)).toEqual([])
    expect(groupTurns({})).toEqual([])
  })
})

describe('currentPosition', () => {
  const turns = groupTurns(transcript)
  it('finds the word being spoken', () => {
    expect(currentPosition(turns, 0.6)).toEqual({ turn: 0, word: 1 })
    expect(currentPosition(turns, 2)).toEqual({ turn: 1, word: 0 })
  })
  it('keeps the last spoken word during a gap', () => {
    expect(currentPosition(turns, 1.5)).toEqual({ turn: 0, word: 1 })
  })
  it('is null before the first word and with no turns', () => {
    expect(currentPosition(turns, -1)).toBeNull()
    expect(currentPosition([], 3)).toBeNull()
  })
  it('stays on the last word after the end', () => {
    expect(currentPosition(turns, 99)).toEqual({ turn: 2, word: 0 })
  })
})

describe('visibleRange', () => {
  const offsets = buildOffsets([100, 100, 100, 100, 100])
  it('builds prefix sums', () => expect(offsets).toEqual([0, 100, 200, 300, 400, 500]))
  it('covers the viewport plus overscan', () => {
    expect(visibleRange(offsets, 150, 100, 0)).toEqual({ from: 1, to: 3 })
    expect(visibleRange(offsets, 150, 100, 1)).toEqual({ from: 0, to: 4 })
  })
  it('clamps to the list', () => {
    expect(visibleRange(offsets, 0, 100000, 2)).toEqual({ from: 0, to: 5 })
    expect(visibleRange(offsets, 9999, 100, 0)).toEqual({ from: 4, to: 5 })
  })
  it('handles an empty list', () => expect(visibleRange([0], 0, 100, 3)).toEqual({ from: 0, to: 0 }))
})

describe('estimateHeight', () => {
  it('grows with word count', () => {
    const short = estimateHeight({ words: new Array(3) }, 400)
    const long = estimateHeight({ words: new Array(300) }, 400)
    expect(long).toBeGreaterThan(short)
  })
})

describe('speakerName', () => {
  it('names confirmed Speakers and numbers anonymous ones', () => {
    expect(speakerName({ label: 'speaker_1', status: 'anonymous' })).toBe('Speaker 2')
    expect(speakerName({ label: 'speaker_0', status: 'confirmed', name: 'Ana' })).toBe('Ana')
    expect(speakerName(undefined, 'speaker_3')).toBe('Speaker 4')
    expect(speakerName(undefined, 'weird')).toBe('weird')
  })
})

describe('windowing a long Clip', () => {
  it('shows only a window of 500 turns at any scroll position', () => {
    const turns = Array.from({ length: 500 }, (_, i) => ({ words: Array(10).fill({ text: 'w' }), i }))
    const offsets = buildOffsets(turns.map((t) => estimateHeight(t, 300)))
    for (const top of [0, offsets[250], offsets[499]]) {
      const { from, to } = visibleRange(offsets, top, 360, 3)
      expect(to - from).toBeLessThan(30)
    }
    expect(visibleRange(offsets, offsets[250], 360, 3).from).toBeGreaterThan(200)
  })
})
