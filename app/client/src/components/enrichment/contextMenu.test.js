import { describe, expect, it } from 'vitest'
import { contextMenuEntries, contextMenuTarget } from './contextMenu'

const nameOf = (l) => ({ speaker_0: 'Ann', speaker_1: 'Bob' })[l] || l
const labels = ['speaker_0', 'speaker_1']

describe('contextMenuEntries', () => {
  it('offers the five word actions for one selected word, each with its key', () => {
    const e = contextMenuEntries({ target: 'word', count: 1, labels, nameOf })
    expect(e.map((x) => [x.id, x.label, x.key])).toEqual([
      ['edit', 'Edit text', 'Enter'],
      ['delete', 'Delete', 'Del'],
      ['move', 'Move to Speaker', '1–9 / N'],
      ['insert', 'Insert word after', ''],
      ['play', 'Play these words', ''],
    ])
  })
  it('drops the one-word-only entries for a selection of several', () => {
    const e = contextMenuEntries({ target: 'word', count: 3, labels, nameOf })
    expect(e.map((x) => x.id)).toEqual(['delete', 'move', 'play'])
  })
  it('lists every Speaker with its number key, then New Speaker with N', () => {
    const move = contextMenuEntries({ target: 'word', count: 2, labels, nameOf }).find((x) => x.id === 'move')
    expect(move.submenu).toEqual([
      { id: 'speaker_0', label: 'Ann', key: '1', speaker: 'speaker_0' },
      { id: 'speaker_1', label: 'Bob', key: '2', speaker: 'speaker_1' },
      { id: 'new', label: 'New Speaker', key: 'N', speaker: null },
    ])
  })
  it('gives Speakers past the ninth no key', () => {
    const many = Array.from({ length: 10 }, (_, i) => `speaker_${i}`)
    const move = contextMenuEntries({ target: 'word', count: 1, labels: many, nameOf }).find((x) => x.id === 'move')
    expect(move.submenu[8].key).toBe('9')
    expect(move.submenu[9].key).toBe('')
  })
  it('offers only Add word here on empty row space', () => {
    const e = contextMenuEntries({ target: 'empty', count: 0, labels, nameOf })
    expect(e.map((x) => [x.id, x.label])).toEqual([['add', 'Add word here']])
  })
  it('offers nothing elsewhere', () => {
    expect(contextMenuEntries({ target: null, count: 0, labels, nameOf })).toEqual([])
  })
})

describe('contextMenuTarget', () => {
  it('is word on a word, empty on a row or a turn background, else null', () => {
    expect(contextMenuTarget({ zone: 'row', onWord: true })).toBe('word')
    expect(contextMenuTarget({ zone: 'row', onWord: false })).toBe('empty')
    expect(contextMenuTarget({ zone: 'wave', onWord: false })).toBeNull()
    expect(contextMenuTarget({ zone: 'ruler', onWord: false })).toBeNull()
  })
})
