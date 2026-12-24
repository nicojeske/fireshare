import { describe, expect, it } from 'vitest'
import { groupQueue, excerpt, FILTERS, neighbour, REVIEW_PERMISSIONS } from './reviewQueue'

const clip = (id, o = {}) => ({ video_id: id, title: id, held_at: '2026-01-01T10:00:00', uploader: { username: 'ann' }, saved_at: null, ...o })

describe('groupQueue', () => {
  const items = [
    clip('a', { held_at: '2026-01-03T00:00:00' }),
    clip('b', { held_at: '2026-01-01T00:00:00', saved_at: '2026-01-04T00:00:00' }),
    clip('c', { held_at: '2026-01-02T00:00:00', uploader: { username: 'bob' } }),
    clip('d', { held_at: '2026-01-02T12:00:00', saved_at: '2026-01-04T00:00:00' }),
  ]

  it('groups Started before Not started, longest waiting first, and flattens in drawn order', () => {
    const { groups, flat } = groupQueue(items, 'all', 'ann')
    expect(groups.map((g) => [g.key, g.items.map((c) => c.video_id)])).toEqual([
      ['started', ['b', 'd']],
      ['not_started', ['c', 'a']],
    ])
    expect(flat.map((c) => c.video_id)).toEqual(['b', 'd', 'c', 'a'])
  })

  it('filters to my uploads and to Started, and drops an empty group', () => {
    expect(groupQueue(items, 'mine', 'ann').flat.map((c) => c.video_id)).toEqual(['b', 'd', 'a'])
    const started = groupQueue(items, 'started', 'ann')
    expect(started.groups.map((g) => g.key)).toEqual(['started'])
    expect(groupQueue([], 'all', 'ann').groups).toEqual([])
  })

  it('offers the chips from the chosen layout', () => {
    expect(FILTERS.map((f) => f.label)).toEqual(['All I may review', 'My uploads', 'Started'])
  })
})

describe('REVIEW_PERMISSIONS', () => {
  it('offers the page to whoever may upload or edit clips', () => {
    expect([...REVIEW_PERMISSIONS].sort()).toEqual(['edit_any', 'edit_own', 'upload'])
  })
})

describe('neighbour', () => {
  const flat = [clip('a'), clip('b'), clip('c')]
  it('moves within the list and clamps at the ends', () => {
    expect(neighbour(flat, 'a', 1)).toBe('b')
    expect(neighbour(flat, 'c', 1)).toBe('c')
    expect(neighbour(flat, 'a', -1)).toBe('a')
  })
  it('starts at the first clip when nothing valid is selected', () => {
    expect(neighbour(flat, null, 1)).toBe('a')
    expect(neighbour(flat, 'gone', -1)).toBe('a')
    expect(neighbour([], null, 1)).toBeNull()
  })
})

describe('excerpt', () => {
  const transcript = {
    speakers: [{ label: 'speaker_0', status: 'confirmed', name: 'Ann' }, { label: 'speaker_1', status: 'anonymous', name: null }],
    turns: [{ speaker: 'speaker_0', start: 0, end: 1 }, { speaker: 'speaker_1', start: 2, end: 3 }, { speaker: 'speaker_0', start: 4, end: 5 }],
    words: [
      { text: 'hello', start: 0, end: 0.5 },
      { text: 'wrld', start: 0.5, end: 1, unsure: true },
      { text: 'yes', start: 2, end: 3 },
      { text: 'bye', start: 4, end: 5 },
    ],
  }
  it('lists the first turns with unsure words marked, and counts', () => {
    const e = excerpt(transcript, 2)
    expect(e.lines.map((l) => [l.speaker, l.words.map((w) => w.text).join(' ')])).toEqual([['speaker_0', 'hello wrld'], ['speaker_1', 'yes']])
    expect(e.lines[0].words[1].unsure).toBe(true)
    expect(e.words).toBe(4)
    expect(e.unsure).toBe(1)
    expect(e.more).toBe(true)
  })
  it('is empty without a Transcript', () => {
    expect(excerpt({}, 3)).toEqual({ lines: [], words: 0, unsure: 0, more: false })
    expect(excerpt(undefined, 3).lines).toEqual([])
  })
})
