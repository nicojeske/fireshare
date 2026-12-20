import { describe, expect, it } from 'vitest'
import { acceptAll, addSpeaker, buildTurns, canUndo, currentWordId, editWord, fromTranscript, isAddedInEditor, laughterOf, mergeSpeakers, moveBoundary, moveWords, nextLabel, record, saveRoute, setPerson, speakerLabels, splitWords, startSession, suggestionFor, suggestionsOf, toSave, undo } from './correctionModel'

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

const doc = fromTranscript(transcript)
const texts = (d) => d.words.map((w) => w.text)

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
  it('shares the edited word\'s own span when no real gap follows it', () => {
    const tight = fromTranscript({ ...transcript, words: [
      { text: 'a', start: 0, end: 1, speaker: 'speaker_0' },
      { text: 'b', start: 1.05, end: 2, speaker: 'speaker_0' },
    ] })
    const d = editWord(tight, 'w0', 'x y z')
    expect(toSave(d).words.map((w) => [w.text, w.start, w.end])).toEqual([
      ['x', 0, 0.333], ['y', 0.333, 0.667], ['z', 0.667, 1], ['b', 1.05, 2],
    ])
  })
  it('shares the span when the next word starts before the edited one ends', () => {
    const overlap = fromTranscript({ ...transcript, words: [
      { text: 'a', start: 0, end: 1, speaker: 'speaker_0' },
      { text: 'b', start: 0.9, end: 2, speaker: 'speaker_0' },
    ] })
    const d = editWord(overlap, 'w0', 'x y')
    expect(toSave(d).words.slice(0, 2).map((w) => [w.text, w.start, w.end])).toEqual([['x', 0, 0.5], ['y', 0.5, 1]])
  })
  it('never makes an added word zero-length', () => {
    const cases = [
      fromTranscript({ ...transcript, words: [{ text: 'a', start: 0, end: 1, speaker: 'speaker_0' }, { text: 'b', start: 1, end: 2, speaker: 'speaker_0' }] }),
      fromTranscript({ ...transcript, words: [{ text: 'a', start: 0, end: 1, speaker: 'speaker_0' }, { text: 'b', start: 1.02, end: 2, speaker: 'speaker_0' }] }),
      doc,
    ]
    for (const d0 of cases) {
      const d = editWord(d0, 'w0', 'p q r s')
      expect(d.words.filter((w) => w.added).length).toBe(3)
      for (const w of d.words) expect(w.end).toBeGreaterThan(w.start)
    }
  })
  it('flags the words it creates as added, in every insert case', () => {
    for (const [id, text] of [['w0', 'hello there'], ['w1', 'world and more'], ['w2', 'hi there']]) {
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

describe('currentWordId', () => {
  it('is the last word that has started, until 1 s after it ends', () => {
    expect(currentWordId(doc.words, -1)).toBe(null)
    expect(currentWordId(doc.words, 0.55)).toBe('w0')
    expect(currentWordId(doc.words, 0.6)).toBe('w1')
    expect(currentWordId(doc.words, 1.9)).toBe('w1')
    expect(currentWordId(doc.words, 2.1)).toBe(null)
    expect(currentWordId(doc.words, 3.2)).toBe('w2')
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
