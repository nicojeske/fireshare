import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  acceptAll,
  adoptPersons,
  adoptSession,
  firstSave,
  addSpeaker,
  buildTurns,
  clashMessage,
  currentWordIds,
  firstClash,
  freeGap,
  canRedo,
  canUndo,
  defaultSpan,
  drawSpan,
  drawWord,
  nextWordId,
  editWord,
  insertLine,
  insertAfter,
  insertAfterSpan,
  speakerSpan,
  trimSelfOverlaps,
  turnBoundaries,
  fromTranscript,
  isAddedInEditor,
  laughterOf,
  mergeSpeakers,
  moveBoundary,
  moveGroup,
  moveWord,
  moveWords,
  deleteWords,
  planGroupMove,
  overlapIndexes,
  planRetime,
  RETIME,
  idsRange,
  selectedIds,
  toggleWord,
  setEdge,
  wordRange,
  nextLabel,
  record,
  saveRoute,
  setPerson,
  speakerLabels,
  splitWords,
  startSession,
  suggestionFor,
  suggestionsOf,
  toSave,
  redo,
  undo,
} from './correctionModel'

// Clip Context's transcript section: words carry logprob, unsure words are flagged.
const transcript = {
  speakers: [
    { label: 'speaker_0', status: 'confirmed', name: 'Ana', person_id: 3 },
    { label: 'speaker_1', status: 'suggested', name: 'Ben', person_id: 4, score: 0.8 },
  ],
  words: [
    { text: 'hello', start: 0, end: 0.5, speaker: 'speaker_0', logprob: -0.1 },
    { text: 'wrld', start: 0.6, end: 1, speaker: 'speaker_0', logprob: -2, unsure: true },
    { text: 'hi', start: 3, end: 3.4, speaker: 'speaker_1', logprob: -0.2 },
  ],
}

describe('fromTranscript / toSave', () => {
  it('saves an untouched Transcript as it came, with confirmed Persons only', () => {
    expect(toSave(fromTranscript(transcript))).toEqual({
      words: [
        { text: 'hello', start: 0, end: 0.5, speaker: 'speaker_0', logprob: -0.1 },
        { text: 'wrld', start: 0.6, end: 1, speaker: 'speaker_0', logprob: -2 },
        { text: 'hi', start: 3, end: 3.4, speaker: 'speaker_1', logprob: -0.2 },
      ],
      persons: { speaker_0: 3 },
    })
  })
})

it("an edit aimed at a word of an earlier load never lands on a word of the reloaded Transcript", () => {
  const before = insertAfter(fromTranscript(transcript, 1), fromTranscript(transcript, 1).words[0].id, 'neu')
  const reloaded = insertAfter(fromTranscript(transcript, 2), fromTranscript(transcript, 2).words[0].id, 'neu')
  for (const w of before.words) expect(editWord(reloaded, w.id, 'mine')).toBe(reloaded)
})

const doc = fromTranscript(transcript)
const texts = (d) => d.words.map((w) => w.text)

const nudge = (d, id, dt) => moveWord(d, id, d.words.find((w) => w.id === id).start + dt, 10) // what a run of Alt+arrow nudges does
const ms = (t) => Math.round(t * 1000) / 1000

describe('editWord', () => {
  it('changes the text, keeps the timing and drops logprob, so the word is no longer unsure', () => {
    const d = editWord(doc, 'w1', 'world')
    expect(d.words[1]).toMatchObject({ text: 'world', start: 0.6, end: 1, speaker: 'speaker_0', unsure: false })
    expect(toSave(d).words[1]).toEqual({ text: 'world', start: 0.6, end: 1, speaker: 'speaker_0' })
    expect(toSave(d).words[0].logprob).toBe(-0.1)
  })
  it('leaves a sure word alone when the text is unchanged', () => {
    expect(editWord(doc, 'w0', ' hello ')).toBe(doc)
  })
  it('saves the unsure mark of an untouched word without logprob, and drops it once touched', () => {
    const d = fromTranscript({ words: [{ text: 'wrld', start: 0, end: 1, speaker: 'speaker_0', unsure: true }] })
    expect(toSave(d).words[0]).toEqual({ text: 'wrld', start: 0, end: 1, speaker: 'speaker_0', unsure: true })
    expect(toSave(editWord(d, 'w0', 'world')).words[0]).toEqual({ text: 'world', start: 0, end: 1, speaker: 'speaker_0' })
  })

  it('confirms an unsure word saved unchanged: it is touched, so never unsure again', () => {
    const d = editWord(doc, 'w1', 'wrld')
    expect(d.words[1]).toMatchObject({ text: 'wrld', unsure: false })
    expect(toSave(d).words[1].logprob).toBeUndefined()
  })
  it('deletes the word when the text is empty', () => {
    expect(texts(editWord(doc, 'w1', '  '))).toEqual(['hello', 'hi'])
  })
  it('inserts extra words into the gap after the word, sharing it evenly', () => {
    const d = editWord(doc, 'w1', 'world and more')
    expect(toSave(d).words).toEqual([
      { text: 'hello', start: 0, end: 0.5, speaker: 'speaker_0', logprob: -0.1 },
      { text: 'world', start: 0.6, end: 1, speaker: 'speaker_0' },
      { text: 'and', start: 1, end: 2, speaker: 'speaker_0' },
      { text: 'more', start: 2, end: 3, speaker: 'speaker_0' },
      { text: 'hi', start: 3, end: 3.4, speaker: 'speaker_1', logprob: -0.2 },
    ])
    expect(d.words.filter((w) => w.unsure)).toEqual([])
    expect(new Set(d.words.map((w) => w.id)).size).toBe(5)
  })
  it('gives inserted words after the last word 0.3 s each', () => {
    const d = editWord(doc, 'w2', 'hi there')
    expect(toSave(d).words[3]).toEqual({ text: 'there', start: 3.4, end: 3.7, speaker: 'speaker_1' })
  })
  it('keeps the edited word untouched when only words are added after it', () => {
    const d = editWord(doc, 'w0', 'hello there')
    expect(toSave(d).words[0]).toEqual({ text: 'hello', start: 0, end: 0.5, speaker: 'speaker_0', logprob: -0.1 })
    expect(toSave(d).words[1]).toEqual({ text: 'there', start: 0.5, end: 0.6, speaker: 'speaker_0' })
  })
  it("shares the edited word's own span when no real gap follows it", () => {
    const tight = fromTranscript({
      ...transcript,
      words: [
        { text: 'a', start: 0, end: 1, speaker: 'speaker_0' },
        { text: 'b', start: 1.05, end: 2, speaker: 'speaker_0' },
      ],
    })
    const d = editWord(tight, 'w0', 'x y z')
    expect(toSave(d).words.map((w) => [w.text, w.start, w.end])).toEqual([
      ['x', 0, 0.333],
      ['y', 0.333, 0.667],
      ['z', 0.667, 1],
      ['b', 1.05, 2],
    ])
  })
  it('shares the span when the next word starts before the edited one ends', () => {
    const overlap = fromTranscript({
      ...transcript,
      words: [
        { text: 'a', start: 0, end: 1, speaker: 'speaker_0' },
        { text: 'b', start: 0.9, end: 2, speaker: 'speaker_0' },
      ],
    })
    const d = editWord(overlap, 'w0', 'x y')
    expect(
      toSave(d)
        .words.slice(0, 2)
        .map((w) => [w.text, w.start, w.end]),
    ).toEqual([
      ['x', 0, 0.5],
      ['y', 0.5, 1],
    ])
  })
  it('never makes an added word zero-length', () => {
    const cases = [
      fromTranscript({
        ...transcript,
        words: [
          { text: 'a', start: 0, end: 1, speaker: 'speaker_0' },
          { text: 'b', start: 1, end: 2, speaker: 'speaker_0' },
        ],
      }),
      fromTranscript({
        ...transcript,
        words: [
          { text: 'a', start: 0, end: 1, speaker: 'speaker_0' },
          { text: 'b', start: 1.02, end: 2, speaker: 'speaker_0' },
        ],
      }),
      doc,
    ]
    for (const d0 of cases) {
      const d = editWord(d0, 'w0', 'p q r s')
      expect(d.words.filter((w) => w.added).length).toBe(3)
      for (const w of d.words) expect(w.end).toBeGreaterThan(w.start)
    }
  })
  it('floors added words at 20 ms next to a zero-length or tiny word, without overlap or reordering', () => {
    for (const [end, nextStart] of [
      [0, 0],
      [0.01, 0.01],
      [0.03, 0.03],
      [0, 5],
    ]) {
      const tiny = fromTranscript({
        ...transcript,
        words: [
          { text: 'a', start: 0, end, speaker: 'speaker_0' },
          { text: 'b', start: nextStart, end: nextStart + 1, speaker: 'speaker_0' },
        ],
      })
      const d = editWord(tiny, 'w0', 'x y z')
      const added = d.words.filter((w) => w.added)
      expect(added).toHaveLength(2)
      for (const w of added) expect(ms(w.end - w.start)).toBeGreaterThanOrEqual(0.02)
      expect(texts(d).slice(0, 3)).toEqual(['x', 'y', 'z'])
      for (let i = 1; i < d.words.length; i++) expect(d.words[i].start).toBeGreaterThanOrEqual(d.words[i - 1].end)
    }
  })
  it('flags the words it creates as added, in every insert case', () => {
    for (const [id, text] of [
      ['w0', 'hello there'],
      ['w1', 'world and more'],
      ['w2', 'hi there'],
    ]) {
      const d = editWord(doc, id, text)
      const added = d.words.filter((w) => w.added)
      expect(added.map((w) => w.text)).toEqual(text.split(' ').slice(1))
      expect(d.words.find((w) => w.id === id).added).toBeUndefined()
    }
  })
  it('leaves added out of the save body, and a loaded doc has none', () => {
    const d = editWord(doc, 'w1', 'world and more')
    for (const w of toSave(d).words) expect(w).not.toHaveProperty('added')
    expect(doc.words.some((w) => 'added' in w)).toBe(false)
    expect(fromTranscript({ ...transcript, words: toSave(d).words }).words.some((w) => 'added' in w)).toBe(false)
  })
})

describe('buildTurns', () => {
  const w = (text, start, end, speaker) => ({ id: text, text, start, end, speaker })
  it('starts a turn on a Speaker change or a pause over 2 s, as the server does', () => {
    const turns = buildTurns([w('a', 0, 1, 's0'), w('b', 3, 3.5, 's0'), w('c', 5.6, 6, 's0'), w('d', 6, 7, 's1')])
    expect(turns.map((t) => [t.speaker, t.start, t.end, t.words.map((x) => x.text).join(' ')])).toEqual([
      ['s0', 0, 3.5, 'a b'],
      ['s0', 5.6, 6, 'c'],
      ['s1', 6, 7, 'd'],
    ])
  })
  // The server's group_turns runs the same cases, so editor and Clip Context agree.
  const cases = JSON.parse(readFileSync(new URL('../../../../server/tests/fixtures/turn_cases.json', import.meta.url), 'utf8'))
  it.each(cases.map((c) => [c.name, c]))('turn fixture: %s', (_name, c) => {
    const words = c.words.map((x, i) => ({ id: `f${i}`, ...x }))
    expect(buildTurns(words).map((t) => ({ speaker: t.speaker, start: t.start, end: t.end, text: t.words.map((x) => x.text).join(' ') }))).toEqual(c.turns)
  })
  it('rebuilds turns after an edit, so a deleted turn disappears', () => {
    const d = editWord(doc, 'w2', '')
    expect(buildTurns(d.words).map((t) => t.speaker)).toEqual(['speaker_0'])
  })
})

describe('session undo', () => {
  it('undoes edits one at a time, back to the doc the session started from', () => {
    let s = startSession(doc)
    s = record(s, editWord(s.doc, 'w1', 'world'))
    s = record(s, editWord(s.doc, 'w2', ''))
    expect(texts(s.doc)).toEqual(['hello', 'world'])
    s = undo(s)
    expect(texts(s.doc)).toEqual(['hello', 'world', 'hi'])
    s = undo(s)
    expect(toSave(s.doc)).toEqual(toSave(doc))
    expect(canUndo(s)).toBe(false)
    expect(undo(s)).toBe(s)
  })
  it('records no step for an edit that changed nothing', () => {
    const s = startSession(doc)
    expect(record(s, editWord(s.doc, 'w0', 'hello'))).toBe(s)
    expect(canUndo(s)).toBe(false)
  })
})

describe('session redo', () => {
  it('gives back the doc an undo left, step by step', () => {
    let s = startSession(doc)
    expect(canRedo(s)).toBe(false)
    s = record(s, editWord(s.doc, 'w1', 'world'))
    s = record(s, editWord(s.doc, 'w2', ''))
    const edited = s.doc
    s = undo(undo(s))
    expect(canRedo(s)).toBe(true)
    s = redo(s)
    expect(texts(s.doc)).toEqual(['hello', 'world', 'hi'])
    expect(canUndo(s)).toBe(true)
    s = redo(s)
    expect(s.doc).toBe(edited)
    expect(canRedo(s)).toBe(false)
    expect(redo(s)).toBe(s)
  })
  it('is cleared by a new edit after an undo', () => {
    let s = record(startSession(doc), editWord(doc, 'w1', 'world'))
    s = undo(s)
    s = record(s, editWord(s.doc, 'w0', 'yo'))
    expect(canRedo(s)).toBe(false)
  })
  it('redoes a merged run of nudges as one step', () => {
    const step = (d) => nudge(d, 'c', 0.01)
    let s = startSession(retimeDoc())
    s = record(s, step(s.doc), { key: 'k', at: 1000 })
    s = record(s, step(s.doc), { key: 'k', at: 1500 })
    s = record(s, step(s.doc), { key: 'k', at: 2000 })
    s = undo(s)
    expect(at(s.doc, 'c').start).toBe(3)
    s = redo(s)
    expect(at(s.doc, 'c').start).toBe(3.03)
    expect(canRedo(s)).toBe(false)
  })
})


describe('moveWords', () => {
  it('moves the words to the Speaker and drops their logprob, leaving the others alone', () => {
    const d = moveWords(doc, ['w1'], 'speaker_1')
    expect(toSave(d).words).toEqual([
      { text: 'hello', start: 0, end: 0.5, speaker: 'speaker_0', logprob: -0.1 },
      { text: 'wrld', start: 0.6, end: 1, speaker: 'speaker_1' },
      { text: 'hi', start: 3, end: 3.4, speaker: 'speaker_1', logprob: -0.2 },
    ])
    expect(buildTurns(d.words).map((t) => t.speaker)).toEqual(['speaker_0', 'speaker_1'])
  })
  it('changes nothing when the words already belong to the Speaker', () => {
    expect(moveWords(doc, ['w0', 'w1'], 'speaker_0')).toBe(doc)
  })
})

describe('splitWords', () => {
  it('moves the words to a new Speaker with the next free label', () => {
    const d = splitWords(doc, ['w1'])
    expect(toSave(d).words.map((w) => w.speaker)).toEqual(['speaker_0', 'speaker_2', 'speaker_1'])
    expect(toSave(d).words[1].logprob).toBeUndefined()
    expect(speakerLabels(d)).toEqual(['speaker_0', 'speaker_1', 'speaker_2'])
  })
  it('never reuses a label the Clip had, even once its words are gone, so a new Speaker gets no old suggestion', () => {
    const d = splitWords(moveWords(doc, ['w2'], 'speaker_0'), ['w0'])
    expect(speakerLabels(d)).toEqual(['speaker_0', 'speaker_2'])
  })
  it('changes nothing without words', () => {
    expect(splitWords(doc, [])).toBe(doc)
  })
})

describe('moveBoundary', () => {
  const [a, b] = buildTurns(doc.words)
  it('moves the words between the boundary and where it was dropped to the other Speaker', () => {
    expect(toSave(moveBoundary(doc, a, b, 0.55)).words.map((w) => [w.text, w.speaker])).toEqual([
      ['hello', 'speaker_0'],
      ['wrld', 'speaker_1'],
      ['hi', 'speaker_1'],
    ])
    expect(toSave(moveBoundary(doc, a, b, 3.5)).words.map((w) => w.speaker)).toEqual(['speaker_0', 'speaker_0', 'speaker_0'])
  })
  it('changes nothing when dropped between the same words', () => {
    expect(moveBoundary(doc, a, b, 2)).toBe(doc)
  })
})

describe('setPerson', () => {
  it('names a Speaker, changes its Person or clears it', () => {
    expect(toSave(setPerson(doc, 'speaker_1', 4)).persons).toEqual({ speaker_0: 3, speaker_1: 4 })
    expect(toSave(setPerson(doc, 'speaker_0', 5)).persons).toEqual({ speaker_0: 5 })
    expect(toSave(setPerson(doc, 'speaker_0', null)).persons).toEqual({})
  })
  it('leaves the words alone', () => {
    expect(setPerson(doc, 'speaker_1', 4).words).toBe(doc.words)
  })
  it('changes nothing when the Person is already set', () => {
    expect(setPerson(doc, 'speaker_0', 3)).toBe(doc)
    expect(setPerson(doc, 'speaker_1', null)).toBe(doc)
  })
})

describe('suggestions', () => {
  const sugg = suggestionsOf(transcript)
  const three = fromTranscript({
    speakers: [...transcript.speakers, { label: 'speaker_2', status: 'suggested', name: 'Cy', person_id: 5, score: 0.6 }],
    words: [...transcript.words, { text: 'yo', start: 5, end: 5.2, speaker: 'speaker_2' }],
  })
  const sugg3 = suggestionsOf({ speakers: [...transcript.speakers, { label: 'speaker_2', status: 'suggested', name: 'Cy', person_id: 5, score: 0.6 }] })

  it("are Fireshare's suggested Persons of unnamed Speakers, apart from the Correction", () => {
    expect(suggestionFor(doc, sugg, 'speaker_1')).toEqual({ personId: 4, name: 'Ben', score: 0.8 })
    expect(suggestionFor(doc, sugg, 'speaker_0')).toBe(null)
    expect(toSave(doc).persons).toEqual({ speaker_0: 3 })
  })
  it('Accept names the Speaker as the suggested Person; the suggestion is then gone', () => {
    const d = setPerson(doc, 'speaker_1', suggestionFor(doc, sugg, 'speaker_1').personId)
    expect(toSave(d).persons).toEqual({ speaker_0: 3, speaker_1: 4 })
    expect(suggestionFor(d, sugg, 'speaker_1')).toBe(null)
  })
  it('a Speaker named otherwise shows no suggestion', () => {
    expect(suggestionFor(setPerson(doc, 'speaker_1', 9), sugg, 'speaker_1')).toBe(null)
  })
  it('Accept all names every unnamed Speaker that has a suggestion, in one edit', () => {
    const d = acceptAll(setPerson(three, 'speaker_0', null), sugg3)
    expect(toSave(d).persons).toEqual({ speaker_1: 4, speaker_2: 5 })
    expect(acceptAll(d, sugg3)).toBe(d)
  })
  it('a split-off or added Speaker has no suggestion', () => {
    const split = splitWords(doc, ['w2'])
    expect(suggestionFor(split, sugg, nextLabel(doc))).toBe(null)
    expect(suggestionFor(addSpeaker(doc), sugg, nextLabel(doc))).toBe(null)
  })
})

describe('addSpeaker', () => {
  it('adds a Speaker with no words, kept in the save by a null Person', () => {
    const d = addSpeaker(doc)
    expect(speakerLabels(d)).toEqual(['speaker_0', 'speaker_1', 'speaker_2'])
    expect(toSave(d)).toEqual({ words: toSave(doc).words, persons: { speaker_0: 3, speaker_2: null } })
  })
  it('is still there after a reload, as the server lists it', () => {
    const reloaded = fromTranscript({ ...transcript, speakers: [...transcript.speakers, { label: 'speaker_2', status: 'anonymous' }] })
    expect(speakerLabels(reloaded)).toEqual(['speaker_0', 'speaker_1', 'speaker_2'])
    expect(toSave(reloaded).persons).toEqual({ speaker_0: 3, speaker_2: null })
  })
  it('takes words moved to it, and a Person', () => {
    const d = setPerson(moveWords(addSpeaker(doc), ['w2'], 'speaker_2'), 'speaker_2', 7)
    expect(toSave(d).words[2].speaker).toBe('speaker_2')
    expect(toSave(d).persons).toEqual({ speaker_0: 3, speaker_2: 7 })
  })
})

describe('mergeSpeakers', () => {
  const named = setPerson(doc, 'speaker_1', 4)
  it("moves every word of one Speaker to the other, which keeps the Person picked", () => {
    const d = mergeSpeakers(named, 'speaker_1', 'speaker_0', 4)
    expect(toSave(d)).toEqual({
      words: [
        { text: 'hello', start: 0, end: 0.5, speaker: 'speaker_0', logprob: -0.1 },
        { text: 'wrld', start: 0.6, end: 1, speaker: 'speaker_0', logprob: -2 },
        { text: 'hi', start: 3, end: 3.4, speaker: 'speaker_0' },
      ],
      persons: { speaker_0: 4 },
    })
    expect(speakerLabels(d)).toEqual(['speaker_0'])
  })
  it("keeps the merged-into Speaker's Person when that is the one picked", () => {
    expect(toSave(mergeSpeakers(named, 'speaker_1', 'speaker_0', 3)).persons).toEqual({ speaker_0: 3 })
  })
  it('leaves the merged Speaker anonymous when no Person is picked', () => {
    expect(toSave(mergeSpeakers(named, 'speaker_0', 'speaker_1', null)).persons).toEqual({})
  })
  it('removes a Speaker that has no words', () => {
    const d = mergeSpeakers(addSpeaker(doc), 'speaker_2', 'speaker_1', null)
    expect(speakerLabels(d)).toEqual(['speaker_0', 'speaker_1'])
    expect(toSave(d).persons).toEqual({ speaker_0: 3 })
  })
})

describe('saveRoute: names-only vs Correction-starting edits', () => {
  const sugg = suggestionsOf(transcript)
  it('sends names-only changes on a Clip with no Correction through the Speaker route', () => {
    expect(saveRoute(doc, setPerson(doc, 'speaker_1', 4), false)).toEqual({ via: 'speakers', names: { speaker_1: 4 } })
    expect(saveRoute(doc, setPerson(doc, 'speaker_0', null), false)).toEqual({ via: 'speakers', names: { speaker_0: null } })
    expect(saveRoute(doc, acceptAll(doc, sugg), false)).toEqual({ via: 'speakers', names: { speaker_1: 4 } })
  })
  it('sends the undo of a name the same way', () => {
    const d = setPerson(doc, 'speaker_1', 4)
    expect(saveRoute(d, doc, false)).toEqual({ via: 'speakers', names: { speaker_1: null } })
  })
  it('starts a Correction on the first word or Speaker-label edit', () => {
    const edits = [
      editWord(doc, 'w1', 'world'),
      moveWords(doc, ['w1'], 'speaker_1'),
      splitWords(doc, ['w1']),
      moveBoundary(doc, ...buildTurns(doc.words), 0.55),
      mergeSpeakers(doc, 'speaker_1', 'speaker_0', 3),
      addSpeaker(doc),
    ]
    for (const next of edits) expect(saveRoute(doc, next, false)).toEqual({ via: 'correction' })
  })
  it('saves names into the Correction once the Clip has one', () => {
    expect(saveRoute(doc, setPerson(doc, 'speaker_1', 4), true)).toEqual({ via: 'correction' })
  })
})

describe('isAddedInEditor', () => {
  const sp = (label, has_voice) => ({ label, has_voice })
  it('is true for a label with no voice on a Clip whose other Speakers have one', () => {
    const speakers = [sp('speaker_0', true), sp('speaker_1', true), sp('speaker_2', false)]
    expect(isAddedInEditor(speakers, 'speaker_2')).toBe(true) // listed (the Correction has it) but never embedded
    expect(isAddedInEditor(speakers, 'speaker_3')).toBe(true) // not listed at all
    expect(isAddedInEditor(speakers, 'speaker_0')).toBe(false)
  })
  it('stays true after a reload: it follows the voice, not the list', () => {
    expect(isAddedInEditor([sp('speaker_0', true), sp('speaker_2', false)], 'speaker_2')).toBe(true)
  })
  it('is false everywhere when the Clip has no voices (embedding not done)', () => {
    expect(isAddedInEditor([sp('speaker_0', false)], 'speaker_0')).toBe(false)
    expect(isAddedInEditor([], 'speaker_0')).toBe(false)
    expect(isAddedInEditor(undefined, 'speaker_0')).toBe(false)
  })
})

describe('laughterOf', () => {
  it('keeps only Scribe laughter, as start/end', () => {
    const ctx = { audio_cues: [{ t: 1, end: 2, source: 'scribe', kind: 'laughter' }, { t: 3, end: 4, source: 'ebur128', kind: 'laughter' }, { t: 5, end: 6, source: 'scribe', kind: 'music' }] }
    expect(laughterOf(ctx)).toEqual([{ start: 1, end: 2 }])
    expect(laughterOf(null)).toEqual([])
  })
})

// Retiming: words a (0-1), b (1.005-2, touches a), c (3-4)
const retimeDoc = () => ({
  words: [
    { id: 'a', text: 'a', start: 0, end: 1, speaker: 's', unsure: true, logprob: -2, added: true },
    { id: 'b', text: 'b', start: 1.005, end: 2, speaker: 's', unsure: false, logprob: -1 },
    { id: 'c', text: 'c', start: 3, end: 4, speaker: 's', unsure: false },
  ],
  persons: {},
  known: ['s'],
  seq: 3,
})
const at = (d, id) => d.words.find((w) => w.id === id)

describe('moveWord', () => {
  it('moves a word keeping its length, touched, without logprob, unsure or added', () => {
    const d = moveWord(retimeDoc(), 'c', 3.3, 10)
    expect(at(d, 'c')).toMatchObject({ start: 3.3, end: 4.3, touched: true, unsure: false })
    expect(at(d, 'c').logprob).toBeUndefined()
    const m = moveWord(retimeDoc(), 'a', 0, 10) // a no-op does not touch
    expect(m).toEqual(retimeDoc())
    expect(at(moveWord(retimeDoc(), 'a', 0.001, 10), 'a')).not.toHaveProperty('added')
  })
  it('clamps at both neighbours, at 0 and at the duration, and never pushes', () => {
    expect(at(moveWord(retimeDoc(), 'c', 0, 10), 'c')).toMatchObject({ start: 2, end: 3 })
    expect(at(moveWord(retimeDoc(), 'c', 9, 10), 'c')).toMatchObject({ start: 9, end: 10 })
    expect(at(moveWord(retimeDoc(), 'a', -5, 10), 'a')).toMatchObject({ start: 0, end: 1 })
    const d = moveWord(retimeDoc(), 'b', 0, 10)
    expect(at(d, 'b')).toMatchObject({ start: 1, end: 1.995 })
    expect(at(d, 'a')).toMatchObject({ start: 0, end: 1 })
    expect(at(moveWord(retimeDoc(), 'b', 2.5, 10), 'b')).toMatchObject({ start: 2.005, end: 3 })
  })
  it('rounds to the ms and returns the same doc for no change', () => {
    expect(at(moveWord(retimeDoc(), 'c', 3.12349, 10), 'c').start).toBe(3.123)
    const d = retimeDoc()
    expect(moveWord(d, 'c', 3, 10)).toBe(d)
    expect(moveWord(d, 'zzz', 3, 10)).toBe(d)
  })
})

describe('setEdge', () => {
  it('holds the minimum length', () => {
    expect(at(setEdge(retimeDoc(), 'c', 'end', 3, 10), 'c')).toMatchObject({ start: 3, end: 3.02 })
    expect(at(setEdge(retimeDoc(), 'c', 'start', 9, 10), 'c')).toMatchObject({ start: 3.98, end: 4 })
  })
  it('moves a touching neighbour edge along, never below the minimum', () => {
    const d = setEdge(retimeDoc(), 'b', 'start', 0.5, 10)
    expect(at(d, 'b').start).toBe(0.5)
    expect(at(d, 'a')).toMatchObject({ start: 0, end: 0.5 })
    const e = setEdge(retimeDoc(), 'b', 'start', -3, 10)
    expect(at(e, 'b').start).toBe(0.02)
    expect(at(e, 'a')).toMatchObject({ start: 0, end: 0.02 })
    const g = setEdge(retimeDoc(), 'a', 'end', 1.5, 10)
    expect(at(g, 'a').end).toBe(1.5)
    expect(at(g, 'b').start).toBe(1.5)
  })
  it('opens a gap when a word shrinks away from a touching neighbour, which stays put', () => {
    const d = setEdge(retimeDoc(), 'b', 'start', 1.3, 10)
    expect(at(d, 'b')).toMatchObject({ start: 1.3, end: 2 })
    expect(at(d, 'a')).toEqual(at(retimeDoc(), 'a'))
    const e = setEdge(retimeDoc(), 'a', 'end', 0.7, 10)
    expect(at(e, 'a')).toMatchObject({ start: 0, end: 0.7 })
    expect(at(e, 'b')).toEqual(at(retimeDoc(), 'b'))
    // inside the 10 ms touch gap, growing only closes the gap: the neighbour does not move
    expect(at(setEdge(retimeDoc(), 'b', 'start', 1.002, 10), 'a')).toEqual(at(retimeDoc(), 'a'))
  })
  it('moves the neighbour edge only: the neighbour keeps its unsure, logprob and added', () => {
    const d = setEdge(retimeDoc(), 'b', 'start', 0.5, 10)
    expect(at(d, 'a')).toEqual({ ...at(retimeDoc(), 'a'), end: 0.5 })
    const e = setEdge(retimeDoc(), 'a', 'end', 1.5, 10)
    expect(at(e, 'b')).toEqual({ ...at(retimeDoc(), 'b'), start: 1.5 })
  })
  it('only clamps at a neighbour that does not touch', () => {
    const d = setEdge(retimeDoc(), 'b', 'end', 9, 10)
    expect(at(d, 'b').end).toBe(3)
    expect(at(d, 'c')).toEqual(at(retimeDoc(), 'c'))
    expect(at(setEdge(retimeDoc(), 'c', 'end', 99, 10), 'c').end).toBe(10)
    expect(at(setEdge(retimeDoc(), 'a', 'start', -1, 10), 'a').start).toBe(0)
  })
  it('touches the word and clears added; no change returns the same doc', () => {
    const d = setEdge(retimeDoc(), 'a', 'end', 0.9, 10)
    expect(at(d, 'a')).toMatchObject({ unsure: false, touched: true })
    expect(at(d, 'a')).not.toHaveProperty('added')
    expect(at(d, 'a').logprob).toBeUndefined()
    const s = retimeDoc()
    expect(setEdge(s, 'c', 'end', 4, 10)).toBe(s)
  })
})

describe('planRetime', () => {
  it('lists the changed words only', () => {
    expect(planRetime(retimeDoc().words, 'b', 'start', 0.5, 10)).toEqual([
      { id: 'b', start: 0.5, end: 2 },
      { id: 'a', start: 0, end: 0.5 },
    ])
    expect(planRetime(retimeDoc().words, 'c', 'move', 3, 10)).toEqual([])
  })
})

describe('record with a merge key', () => {
  const step = (d, dt) => nudge(d, 'c', dt)
  it('merges edits with the same key within a second into one undo step', () => {
    let s = startSession(retimeDoc())
    s = record(s, step(s.doc, 0.01), { key: 'k', at: 1000 })
    s = record(s, step(s.doc, 0.01), { key: 'k', at: 1800 })
    s = record(s, step(s.doc, 0.01), { key: 'k', at: 2700 }) // within 1 s of the last one
    expect(at(s.doc, 'c').start).toBe(3.03)
    expect(s.history).toHaveLength(1)
    expect(at(undo(s).doc, 'c').start).toBe(3)
  })
  it('starts a new step after a pause, for another key, or after a plain edit', () => {
    let s = record(startSession(retimeDoc()), step(retimeDoc(), 0.01), { key: 'k', at: 1000 })
    expect(record(s, step(s.doc, 0.01), { key: 'k', at: 2500 }).history).toHaveLength(2)
    expect(record(s, step(s.doc, 0.01), { key: 'j', at: 1100 }).history).toHaveLength(2)
    const plain = record(s, step(s.doc, 0.01))
    expect(record(plain, step(plain.doc, 0.01), { key: 'k', at: 1200 }).history).toHaveLength(3)
  })
  it('keeps no step for a nudge that changes nothing', () => {
    const s = startSession(retimeDoc())
    expect(record(s, s.doc, { key: 'k', at: 1 })).toBe(s)
  })
})

describe('selectedIds', () => {
  const words = [
    { id: 'a', start: 0, end: 1 },
    { id: 'z', start: 1, end: 1 }, // zero-length, on the edge between a and b
    { id: 'b', start: 1, end: 2 },
  ]
  it('takes the words whose middle lies in a dragged range', () => {
    expect([...selectedIds(words, { a: 0, b: 1.2 })]).toEqual(['a', 'z'])
    expect([...selectedIds(words, null)]).toEqual([])
  })
  it('selects exactly the clicked word, even next to a zero-length one', () => {
    for (const w of words) expect([...selectedIds(words, wordRange(w))]).toEqual([w.id])
  })
  it('selects nothing for a word that is gone', () => {
    expect([...selectedIds(words.slice(0, 1), wordRange(words[2]))]).toEqual([])
  })
})

describe('selection by ids', () => {
  const words = [
    { id: 'a', start: 0, end: 1 },
    { id: 'b', start: 1, end: 2 },
    { id: 'c', start: 2, end: 3 },
  ]
  it('idsRange selects exactly those words, whatever lies in between', () => {
    const r = idsRange(words, ['a', 'c'])
    expect([...selectedIds(words, r)]).toEqual(['a', 'c'])
    expect(r.a).toBe(0)
    expect(r.b).toBe(3)
  })
  it('an empty list is no selection', () => {
    expect(idsRange(words, [])).toBeNull()
  })
  it('toggleWord adds a word to the selection and removes it again', () => {
    const one = wordRange(words[0])
    const two = toggleWord(words, one, words[2])
    expect([...selectedIds(words, two)]).toEqual(['a', 'c'])
    const back = toggleWord(words, two, words[0])
    expect([...selectedIds(words, back)]).toEqual(['c'])
    expect(toggleWord(words, back, words[2])).toBeNull()
  })
  it('toggleWord on a range selection starts from the words in it', () => {
    const r = toggleWord(words, { a: 0, b: 2 }, words[1])
    expect([...selectedIds(words, r)]).toEqual(['a'])
  })
})

describe('overlapIndexes', () => {
  it('points each turn at the closest earlier turn it overlaps', () => {
    const t = (speaker, start, end) => ({ speaker, start, end, words: [] })
    expect(overlapIndexes([t('A', 0, 3), t('B', 1, 2), t('C', 1.5, 4), t('A', 5, 6)])).toEqual([-1, 0, 1, -1])
  })
  it('does not count turns that only touch', () => {
    const t = (speaker, start, end) => ({ speaker, start, end, words: [] })
    expect(overlapIndexes([t('A', 0, 1), t('B', 1, 2)])).toEqual([-1, -1])
  })
})

// Crosstalk: different Speakers may overlap, one Speaker's own words never do.
const cw = (id, speaker, start, end) => ({ id, text: id, start, end, speaker, unsure: false })
const cdoc = (...words) => ({ words, persons: {}, known: [...new Set(words.map((x) => x.speaker))], seq: 100 })
const talkingOver = () => cdoc(cw('a1', 'speaker_0', 0, 1), cw('a2', 'speaker_0', 1, 2), cw('b1', 'speaker_1', 0.5, 1.5), cw('a3', 'speaker_0', 3, 4))

describe('firstClash', () => {
  it('is null when only different Speakers overlap, or words touch', () => {
    expect(firstClash(talkingOver().words)).toBe(null)
  })
  it('names the Speaker and time of the earliest same-Speaker overlap', () => {
    const words = [cw('a', 'speaker_1', 5, 7), cw('b', 'speaker_1', 6, 8), cw('c', 'speaker_0', 1, 3), cw('d', 'speaker_0', 2, 3)]
    expect(firstClash(words)).toEqual({ speaker: 'speaker_0', at: 2 })
  })
  it('words the message with the Speaker name and the time', () => {
    expect(clashMessage({ speaker: 'speaker_1', at: 12.34 }, () => 'Speaker 2')).toBe('Speaker 2 already speaks at 12.3 s')
  })
})

describe('freeGap', () => {
  const d = talkingOver()
  it('is the stretch around a time between the Speaker\'s own words, ignoring other Speakers', () => {
    expect(freeGap(d.words, 'speaker_0', 2.5, 10)).toEqual({ lo: 2, hi: 3 })
    expect(freeGap(d.words, 'speaker_1', 0.2, 10)).toEqual({ lo: 0, hi: 0.5 })
    expect(freeGap(d.words, 'speaker_1', 5, 10)).toEqual({ lo: 1.5, hi: 10 })
  })
  it('is null inside one of the Speaker\'s words, and skips ignored ids', () => {
    expect(freeGap(d.words, 'speaker_0', 3.5, 10)).toBe(null)
    expect(freeGap(d.words, 'speaker_0', 3.5, 10, ['a3'])).toEqual({ lo: 2, hi: 10 })
  })
})

describe('planRetime with Crosstalk', () => {
  it('clamps a move at the same Speaker\'s neighbours only, running over other Speakers', () => {
    const d = talkingOver()
    expect(planRetime(d.words, 'a2', RETIME.MOVE, 0.2, 10)).toEqual([])
    expect(planRetime(d.words, 'b1', RETIME.MOVE, 0.9, 10)).toEqual([{ id: 'b1', start: 0.9, end: 1.9 }])
    expect(planRetime(d.words, 'a2', RETIME.MOVE, 2.5, 10)).toEqual([{ id: 'a2', start: 2, end: 3 }])
  })
  it('lets an edge run into another Speaker\'s word', () => {
    const d = talkingOver()
    expect(planRetime(d.words, 'b1', RETIME.END, 2.5, 10)).toEqual([{ id: 'b1', start: 0.5, end: 2.5 }])
  })
  it('the shared edge only follows a touching word of the same Speaker', () => {
    const d = talkingOver()
    // a1 and a2 touch at 1: dragging a2's start left pushes a1's end along
    expect(planRetime(d.words, 'a2', RETIME.START, 0.8, 10)).toEqual([{ id: 'a2', start: 0.8, end: 2 }, { id: 'a1', start: 0, end: 0.8 }])
    // b1 ends at 1.5, touching no one of its Speaker; a word of another Speaker starting there is not a neighbour
    const e = cdoc(cw('b1', 'speaker_1', 0, 1), cw('a1', 'speaker_0', 1, 2))
    expect(planRetime(e.words, 'b1', RETIME.END, 1.5, 10)).toEqual([{ id: 'b1', start: 0, end: 1.5 }])
  })
  it('keeps words sorted by start after a move over another Speaker', () => {
    const d = moveWord(talkingOver(), 'b1', 2.2, 10)
    expect(d.words.map((x) => x.id)).toEqual(['a1', 'a2', 'b1', 'a3'])
  })
})

describe('relabels with Crosstalk', () => {
  const base = () => cdoc(cw('a1', 'speaker_0', 0, 1), cw('b1', 'speaker_1', 0.5, 1.5), cw('b2', 'speaker_1', 2, 3), cw('a2', 'speaker_0', 2.5, 3.5))
  it('moveWords works when no Speaker ends up overlapping itself', () => {
    const d = moveWords(base(), ['a2'], 'speaker_2')
    expect(d.words.find((x) => x.id === 'a2').speaker).toBe('speaker_2')
  })
  it('moveWords changes nothing on a clash and reports the first one', () => {
    const d = base()
    const seen = []
    expect(moveWords(d, ['a1'], 'speaker_1', (c) => seen.push(c))).toBe(d)
    expect(seen).toEqual([{ speaker: 'speaker_1', at: 0.5 }])
  })
  it('splitWords, mergeSpeakers and moveBoundary refuse a clash too', () => {
    const d = base()
    const seen = []
    expect(splitWords(d, ['a1', 'b1'], (c) => seen.push(c))).toBe(d) // both land on the new Speaker, overlapping
    expect(mergeSpeakers(d, 'speaker_0', 'speaker_1', null, (c) => seen.push(c))).toBe(d)
    const [before, after] = buildTurns(d.words)
    expect(moveBoundary(d, before, after, 0.2, (c) => seen.push(c))).toBe(d)
    expect(seen.map((c) => c.speaker)).toEqual(['speaker_2', 'speaker_1', 'speaker_1'])
  })
})

describe('editWord with Crosstalk', () => {
  it('typed extras stop at the next word of any Speaker', () => {
    const d = cdoc(cw('a1', 'speaker_0', 0, 1), cw('b1', 'speaker_1', 2, 2.5), cw('a2', 'speaker_0', 4, 5))
    const e = editWord(d, 'a1', 'a1 x y')
    const extras = e.words.filter((x) => x.added)
    expect(extras.length).toBe(2)
    for (const x of extras) expect(x.end).toBeLessThanOrEqual(2.0001)
    expect(firstClash(e.words)).toBe(null)
  })
  it('fills the gap even when a later-sorted word of another Speaker overlaps the edited one', () => {
    const d = cdoc(cw('a1', 'speaker_0', 0, 1), cw('b1', 'speaker_1', 0.5, 1.2), cw('a2', 'speaker_0', 3, 4))
    const e = editWord(d, 'a1', 'a1 x')
    expect(firstClash(e.words)).toBe(null)
  })
})

describe('currentWordIds', () => {
  const d = talkingOver()
  it('lists every word being spoken at the playhead, earliest first', () => {
    expect(currentWordIds(d.words, 0.7)).toEqual(['a1', 'b1'])
    expect(currentWordIds(d.words, 1.2)).toEqual(['b1', 'a2'])
  })
  it('is empty before the first word and after the grace in silence', () => {
    expect(currentWordIds(d.words, -1)).toEqual([])
    expect(currentWordIds(d.words, 9)).toEqual([])
  })
  it('keeps the old single-Speaker behaviour', () => {
    expect(currentWordIds(doc.words, 0.55)).toEqual(['w0'])
    expect(currentWordIds(doc.words, 0.6)).toEqual(['w1'])
    expect(currentWordIds(doc.words, 1.9)).toEqual(['w1'])
    expect(currentWordIds(doc.words, 2.1)).toEqual([])
    expect(currentWordIds(doc.words, 3.2)).toEqual(['w2'])
  })
})

const gw = (id, speaker, start, end) => ({ id, text: id, speaker, start, end })
const groupDoc = () => ({
  persons: {},
  words: [gw('a', 's0', 1, 2), gw('b', 's0', 3, 4), gw('c', 's1', 2, 3), gw('d', 's1', 6, 7)],
})
const pos = (d, id) => {
  const w = d.words.find((u) => u.id === id)
  return [w.start, w.end, w.speaker]
}

describe('moveGroup', () => {
  it('shifts the words together, keeping their relative timing, as one doc change', () => {
    const d = moveGroup(groupDoc(), ['a', 'b'], 1.5, null, 20)
    expect(pos(d, 'a')).toEqual([2.5, 3.5, 's0'])
    expect(pos(d, 'b')).toEqual([4.5, 5.5, 's0'])
    expect(d.words.find((w) => w.id === 'a').touched).toBe(true)
  })
  it('clamps at the Speaker own neighbour and does not jump over it', () => {
    expect(pos(moveGroup(groupDoc(), ['a'], 10, null, 20), 'a')).toEqual([2, 3, 's0'])
    expect(pos(moveGroup(groupDoc(), ['a'], 1.5, null, 20), 'a')).toEqual([2, 3, 's0'])
  })
  it('clamps per target Speaker: moved words stay clear of that Speaker own words', () => {
    const d = moveGroup(groupDoc(), ['a'], 0, 's1', 20)
    // a (1-2) on s1 touches c (2-3): fine
    expect(pos(d, 'a')).toEqual([1, 2, 's1'])
    const e = moveGroup(groupDoc(), ['a'], 2.5, 's1', 20)
    // 3.5-4.5 on s1 is free (c ends 3, d starts 6)
    expect(pos(e, 'a')).toEqual([3.5, 4.5, 's1'])
    const f = moveGroup(groupDoc(), ['a'], 1.5, 's1', 20)
    // 2.5-3.5 overlaps c: pushed to the nearest free place, 3-4
    expect(pos(f, 'a')).toEqual([3, 4, 's1'])
  })
  it('lets other Speakers be run over (Crosstalk)', () => {
    const d = moveGroup(groupDoc(), ['b'], -1, 's0', 20) // b 2-3 over c of s1
    expect(pos(d, 'b')).toEqual([2, 3, 's0'])
  })
  it('refuses when the group fits nowhere and says so', () => {
    const doc = { persons: {}, words: [gw('a', 's0', 0, 4), gw('x', 's1', 0, 1), gw('y', 's1', 1.5, 2.5)] }
    let seen = null
    const d = moveGroup(doc, ['a'], 0, 's1', 6, { onNoRoom: () => (seen = 'room') }) // 4 s fits in no gap of s1
    expect(d).toBe(doc)
    expect(seen).toBe('room')
  })
  it('moves to a new Speaker label with no neighbours', () => {
    const d = moveGroup(groupDoc(), ['a', 'c'], 0.5, 'speaker_9', 20)
    expect(pos(d, 'a')).toEqual([1.5, 2.5, 'speaker_9'])
    expect(pos(d, 'c')).toEqual([2.5, 3.5, 'speaker_9'])
  })
  it('refuses a move that would overlap the group itself on the target Speaker', () => {
    const doc = { persons: {}, words: [gw('a', 's0', 1, 2), gw('c', 's1', 1.5, 2.5)] }
    let clash = null
    const d = moveGroup(doc, ['a', 'c'], 0, 's2', 20, { onClash: (c) => (clash = c) })
    expect(d).toBe(doc)
    expect(clash.speaker).toBe('s2')
  })
  it('never leaves 0..duration', () => {
    expect(pos(moveGroup(groupDoc(), ['a', 'b'], -5, null, 20), 'a')).toEqual([0, 1, 's0'])
    expect(pos(moveGroup(groupDoc(), ['c', 'd'], 50, null, 20), 'd')).toEqual([19, 20, 's1'])
  })
  it('returns the same doc when nothing moves', () => {
    const doc = groupDoc()
    expect(moveGroup(doc, ['a'], 0, null, 20)).toBe(doc)
    expect(moveGroup(doc, [], 1, null, 20)).toBe(doc)
  })
})

describe('planGroupMove', () => {
  it('gives the clamped shift, or null when there is no room', () => {
    const doc = groupDoc()
    expect(planGroupMove(doc.words, ['a'], 1.5, null, 20)).toBeCloseTo(1, 5)
    expect(planGroupMove(doc.words, ['a', 'b'], 100, null, 20)).toBeCloseTo(16, 5)
    const full = [gw('a', 's0', 0, 5), gw('x', 's1', 1, 2)]
    expect(planGroupMove(full, ['a'], 0, 's1', 6)).toBe(null)
  })
})

describe('deleteWords', () => {
  it('removes exactly the given words', () => {
    const d = deleteWords(groupDoc(), ['a', 'd'])
    expect(d.words.map((w) => w.id)).toEqual(['b', 'c'])
  })
  it('returns the same doc for an empty list or unknown ids', () => {
    const doc = groupDoc()
    expect(deleteWords(doc, [])).toBe(doc)
    expect(deleteWords(doc, ['zz'])).toBe(doc)
  })
})

describe('insertLine', () => {
  const base = {
    words: [
      { id: 'a', text: 'one', start: 0, end: 1, speaker: 'speaker_0', unsure: false },
      { id: 'b', text: 'two', start: 5, end: 6, speaker: 'speaker_0', unsure: false },
      { id: 'c', text: 'mid', start: 2, end: 3, speaker: 'speaker_1', unsure: false },
    ],
    persons: {},
    known: ['speaker_0', 'speaker_1'],
    seq: 3,
  }
  const added = (d) => d.words.filter((w) => w.added)
  it('shares a real gap evenly, as added words of the chosen Speaker', () => {
    const d = insertLine(base, 'speaker_2', 'hey you there', 1, 4)
    const ws = added(d)
    expect(ws.map((w) => w.text)).toEqual(['hey', 'you', 'there'])
    expect(ws.map((w) => [w.start, w.end])).toEqual([[1, 2], [2, 3], [3, 4]].map(([a, b]) => [a, b]))
    expect(ws.every((w) => w.speaker === 'speaker_2' && w.added)).toBe(true)
    expect(d.seq).toBe(base.seq + 3)
    expect(new Set(d.words.map((w) => w.id)).size).toBe(d.words.length)
    expect(d.words.map((w) => w.start)).toEqual([...d.words.map((w) => w.start)].sort((x, y) => x - y))
  })
  it('gives each word 0.2 s when the gap is too small, running over other Speakers', () => {
    const d = insertLine(base, 'speaker_2', 'a b c', 2, 2.1)
    const ws = added(d)
    expect(ws.map((w) => [w.start, w.end])).toEqual([[2, 2.2], [2.2, 2.4], [2.4, 2.6]])
    expect(firstClash(d.words)).toBe(null)
  })
  it('never overlaps the chosen Speaker\'s own words', () => {
    const d = insertLine(base, 'speaker_0', 'x y', 0.9, 1)
    expect(firstClash(d.words)).toBe(null)
    const ws = added(d)
    expect(ws[0].start).toBeGreaterThanOrEqual(1)
    const d2 = insertLine(base, 'speaker_0', 'x y z w', 1, 5.1)
    expect(firstClash(d2.words)).toBe(null)
  })
  it('handles the Clip edges', () => {
    const d = insertLine(base, 'speaker_1', 'start', 0, 0.5)
    expect(added(d)[0]).toMatchObject({ start: 0, end: 0.5 })
    const e = insertLine(base, 'speaker_1', 'end', 6, 8)
    expect(added(e)[0]).toMatchObject({ start: 6, end: 8 })
  })
  it('does nothing for empty text', () => {
    expect(insertLine(base, 'speaker_1', '   ', 1, 2)).toBe(base)
  })
  it('is one session step', () => {
    const s = record(startSession(base), insertLine(base, 'speaker_1', 'a b', 1, 2))
    expect(undo(s).doc).toBe(base)
  })
})

describe('drawing words', () => {
  // speaker_0: 0-1, 1-2 and 3-4; speaker_1: 0.5-1.5
  const d = talkingOver()
  it('clamps the drawn span to the Speaker\'s own free gap', () => {
    expect(drawSpan(d.words, 'speaker_0', 2.2, 5, 10)).toEqual({ start: 2.2, end: 3 })
    expect(drawSpan(d.words, 'speaker_0', 2.8, 2.1, 10)).toEqual({ start: 2.1, end: 2.8 })
    expect(drawSpan(d.words, 'speaker_0', 4.5, 99, 10)).toEqual({ start: 4.5, end: 10 })
  })
  it('allows Crosstalk: other Speakers\' words do not limit the span', () => {
    expect(drawSpan(d.words, 'speaker_1', 1.6, 3.5, 10)).toEqual({ start: 1.6, end: 3.5 })
    const next = drawWord(d, 'speaker_1', 1.6, 2.5, 10, 'yeah')
    expect(firstClash(next.words)).toBe(null)
    expect(next.words.find((w) => w.text === 'yeah')).toMatchObject({ start: 1.6, end: 2.5, speaker: 'speaker_1', added: true, touched: true, unsure: false })
  })
  it('refuses a span that starts inside one of the Speaker\'s words', () => {
    expect(drawSpan(d.words, 'speaker_0', 3.5, 5, 10)).toBe(null)
  })
  it('gives the new word the next id and keeps the words sorted', () => {
    const id = nextWordId(d)
    const next = drawWord(d, 'speaker_0', 2.2, 2.6, 10, 'um')
    expect(next.words.map((w) => w.id)).toContain(id)
    expect(next.words.map((w) => w.start)).toEqual([...next.words.map((w) => w.start)].sort((a, b) => a - b))
    expect(next.seq).toBe(d.seq + 1)
  })
  it('leaves the doc unchanged when the text is empty', () => {
    expect(drawWord(d, 'speaker_0', 2.2, 2.6, 10, '')).toBe(d)
    expect(drawWord(d, 'speaker_0', 2.2, 2.6, 10, '   ')).toBe(d)
  })
  it('puts extra typed words after the drawn one, never as Crosstalk', () => {
    const next = drawWord(d, 'speaker_0', 2.2, 2.6, 10, 'um yes right')
    expect(next.words.filter((w) => w.added).map((w) => w.text)).toEqual(['um', 'yes', 'right'])
    expect(firstClash(next.words)).toBe(null)
  })
  it('draw plus typing is one undo step', () => {
    const s = record(startSession(d), drawWord(d, 'speaker_0', 2.2, 2.6, 10, 'um'))
    expect(undo(s).doc).toBe(d)
  })
})

describe('defaultSpan', () => {
  const d = talkingOver()
  it('is 0.3 s from the point, inside the Speaker\'s free gap', () => {
    expect(defaultSpan(d.words, 'speaker_0', 2.2, 10)).toEqual({ start: 2.2, end: 2.5 })
    expect(defaultSpan(d.words, 'speaker_0', 2.9, 10)).toEqual({ start: 2.7, end: 3 })
    expect(defaultSpan(d.words, 'speaker_1', 0.7, 10)).toBe(null) // inside speaker_1's own word
  })
})

describe('speakerSpan (a drag across words selects one Speaker)', () => {
  const d = cdoc(cw('a1', 'speaker_0', 0, 1), cw('b1', 'speaker_1', 1.1, 1.4), cw('a2', 'speaker_0', 1.5, 2), cw('a3', 'speaker_0', 2, 3))
  it('keeps only the words of the Speaker the drag started on, between the two ends', () => {
    expect(speakerSpan(d.words, 0, 2).map((w) => w.id)).toEqual(['a1', 'a2'])
    expect(speakerSpan(d.words, 3, 1).map((w) => w.id)).toEqual(['a2', 'a3'])
    expect(speakerSpan(d.words, 1, 1).map((w) => w.id)).toEqual(['b1'])
  })
})

describe('editWord typed extras and other Speakers', () => {
  it('stretching the extras shifts only the same Speaker\'s later words, never Crosstalk', () => {
    const d = cdoc(cw('a1', 'speaker_0', 0, 0.05), cw('a2', 'speaker_0', 0.05, 1), cw('b1', 'speaker_1', 0.052, 0.5))
    const e = editWord(d, 'a1', 'x y z')
    expect(e.words.find((w) => w.id === 'b1')).toMatchObject({ start: 0.052, end: 0.5 })
    expect(firstClash(e.words)).toBe(null)
    expect(e.words.find((w) => w.id === 'a2').start).toBeGreaterThan(0.05)
  })
})

describe('insertAfter ("Insert word after")', () => {
  const d = cdoc(cw('a1', 'speaker_0', 0, 1), cw('a2', 'speaker_0', 3, 4))
  it('adds the typed word after it with typed-extras timing, marked added, in one step', () => {
    const e = insertAfter(d, 'a1', 'neu')
    const w = e.words.find((x) => x.text === 'neu')
    expect(w).toMatchObject({ speaker: 'speaker_0', start: 1, end: 3, added: true })
    expect(e.words.map((x) => x.text)).toEqual(['a1', 'neu', 'a2'])
    expect(undo(record(startSession(d), e)).doc).toBe(d)
  })
  it('leaves the doc as it was for an empty text', () => {
    expect(insertAfter(d, 'a1', '  ')).toBe(d)
  })
  it('shows where the word will land before anything is typed', () => {
    expect(insertAfterSpan(d, 'a1')).toEqual({ start: 1, end: 3 })
    expect(insertAfterSpan(d, 'nope')).toBe(null)
  })
})

describe('trimSelfOverlaps (a legacy Clip whose Speaker overlaps itself)', () => {
  it('ends the earlier word where the later one starts, for the same Speaker only', () => {
    const d = cdoc(cw('a1', 'speaker_0', 0, 2), cw('b1', 'speaker_1', 0.5, 3), cw('a2', 'speaker_0', 1.5, 3))
    const t = trimSelfOverlaps(d)
    expect(t.words.find((w) => w.id === 'a1')).toMatchObject({ start: 0, end: 1.5 })
    expect(t.words.find((w) => w.id === 'b1')).toMatchObject({ start: 0.5, end: 3 })
    expect(firstClash(t.words)).toBe(null)
  })
  it('returns the same doc when nothing overlaps', () => {
    const d = talkingOver()
    expect(trimSelfOverlaps(d)).toBe(d)
  })
})

describe('turnBoundaries', () => {
  it('lies between consecutive turns of different Speakers that do not overlap, at the middle of the pause', () => {
    const t = buildTurns([cw('a', 'speaker_0', 0, 1), cw('b', 'speaker_1', 1.5, 2), cw('c', 'speaker_1', 2.5, 3), cw('d', 'speaker_0', 3, 4)])
    expect(turnBoundaries(t).map((x) => x.at)).toEqual([1.25, 3])
  })
  it('has none where a turn is run over by Crosstalk, or between turns of one Speaker', () => {
    const run = buildTurns([cw('a', 'speaker_0', 0, 1), cw('a2', 'speaker_0', 1, 3), cw('b', 'speaker_1', 1.2, 1.5)])
    expect(turnBoundaries(run)).toEqual([])
    const same = buildTurns([cw('a', 'speaker_0', 0, 1), cw('a2', 'speaker_0', 5, 6)])
    expect(turnBoundaries(same)).toEqual([])
  })
})

describe('names on the first Correction of a Clip', () => {
  const words = [
    { text: 'a', start: 0, end: 1, speaker: 'speaker_0' },
    { text: 'b', start: 1, end: 2, speaker: 'speaker_1' },
    { text: 'c', start: 2, end: 3, speaker: 'speaker_2' },
  ]

  it('leaves out names the editor did not touch, and says which', () => {
    const body = { extends: null, revision: null, words, persons: { speaker_0: 1, speaker_1: 2, speaker_9: null } }
    expect(firstSave(body, { speaker_0: 1, speaker_9: null })).toEqual({
      body: { ...body, persons: { speaker_1: 2, speaker_9: null } },
      untouched: ['speaker_0'],
    })
  })

  it('states null for a name the editor cleared, but not for a Speaker left without words', () => {
    const body = { extends: null, revision: null, words, persons: {} }
    expect(firstSave(body, { speaker_0: 1, speaker_7: 2 }).body.persons).toEqual({ speaker_0: null })
  })

  it('takes over what the server kept, only where the editor changed nothing since', () => {
    const base = { speaker_0: 1 }
    const kept = { speaker_0: null, speaker_1: 3, speaker_2: 4 }
    expect(adoptPersons({ speaker_0: 1, speaker_2: 5 }, base, kept)).toEqual({ speaker_1: 3, speaker_2: 5 })
  })

  it('takes it over in the undo history too', () => {
    const doc = { words, persons: {} }
    const session = { doc, history: [doc], future: [{ words, persons: { speaker_1: 5 } }] }
    const next = adoptSession(session, {}, { speaker_1: 3 })
    expect([next.doc, next.history[0], next.future[0]].map((d) => d.persons)).toEqual([{ speaker_1: 3 }, { speaker_1: 3 }, { speaker_1: 5 }])
  })
})
