// Pure correction model under the timeline editor. A doc is the Transcript being corrected:
// {words: [{id, text, start, end, speaker, logprob?, unsure, touched?}], persons: {label: personId}, seq}.
// Ops return a new doc and never mutate. Times are source seconds; words stay sorted by start.

// The doc for a Clip Context transcript section. Persons are the confirmed Speakers' (a
// suggestion is not part of a Correction until someone accepts it).
export const fromTranscript = (transcript) => {
  const words = ((transcript && transcript.words) || []).map((w, i) => {
    const word = { id: `w${i}`, text: w.text, start: w.start, end: w.end, speaker: w.speaker, unsure: !!w.unsure }
    if (typeof w.logprob === 'number') word.logprob = w.logprob
    return word
  })
  const persons = {}
  for (const s of (transcript && transcript.speakers) || []) if (s.status === 'confirmed' && s.person_id != null) persons[s.label] = s.person_id
  return { words, persons, seq: words.length }
}

// The body of a Correction save, minus `extends`: whole word list and the Speakers' Persons.
// `logprob` goes only with words nobody touched.
export const toSave = (doc) => ({
  words: doc.words.map((w) => {
    const out = { text: w.text, start: w.start, end: w.end, speaker: w.speaker }
    if (typeof w.logprob === 'number') out.logprob = w.logprob
    return out
  }),
  persons: { ...doc.persons },
})

const touch = (w, patch) => {
  const { logprob, ...rest } = w // eslint-disable-line no-unused-vars
  return { ...rest, ...patch, unsure: false, touched: true }
}

const INSERT_S = 0.3 // length of an inserted word when there is no next word to fill up to
const ms = (t) => Math.round(t * 1000) / 1000

// Edit word `id` to `text`. The edited word keeps its timing; an empty text deletes it; extra
// words are inserted after it, sharing the gap up to the next word. An unsure word saved
// unchanged counts as checked: touched, so never unsure again.
export const editWord = (doc, id, text) => {
  const parts = (text || '').trim().split(/\s+/).filter(Boolean)
  const i = doc.words.findIndex((w) => w.id === id)
  if (i < 0) return doc
  if (!parts.length) return deleteWord(doc, id)
  const w = doc.words[i]
  const [first, ...extra] = parts
  if (w.text === first && !w.unsure && !extra.length) return doc
  const edited = w.text === first && !w.unsure ? w : touch(w, { text: first })
  const next = doc.words[i + 1]
  const gapEnd = next ? Math.max(w.end, next.start) : w.end + INSERT_S * extra.length
  const step = (gapEnd - w.end) / Math.max(1, extra.length)
  const added = extra.map((t, k) => ({
    id: `n${doc.seq + k}`,
    text: t,
    start: ms(w.end + k * step),
    end: ms(w.end + (k + 1) * step),
    speaker: w.speaker,
    unsure: false,
    touched: true,
  }))
  const words = [...doc.words]
  words.splice(i, 1, edited, ...added)
  return { ...doc, words, seq: doc.seq + added.length }
}

export const deleteWord = (doc, id) => {
  const words = doc.words.filter((w) => w.id !== id)
  return words.length === doc.words.length ? doc : { ...doc, words }
}

const TURN_GAP_S = 2.0 // the server's scribe.TURN_GAP_S: a longer pause within one Speaker starts a turn

// Turns rebuilt from the words: {speaker, start, end, words}.
export const buildTurns = (words) => {
  const turns = []
  for (const w of words) {
    const last = turns[turns.length - 1]
    if (last && last.speaker === w.speaker && w.start - last.end <= TURN_GAP_S) {
      last.words.push(w)
      last.end = Math.max(last.end, w.end)
    } else turns.push({ speaker: w.speaker, start: w.start, end: w.end, words: [w] })
  }
  return turns
}

// Session undo: the docs before each edit made since the editor opened. Nothing is kept
// server-side; an undo is saved like any other edit.
export const startSession = (doc) => ({ doc, history: [] })

// The session after an edit produced `next` (no step when the edit changed nothing).
export const record = (session, next) => (next === session.doc ? session : { doc: next, history: [...session.history, session.doc] })

export const canUndo = (session) => session.history.length > 0

export const undo = (session) =>
  canUndo(session) ? { doc: session.history[session.history.length - 1], history: session.history.slice(0, -1) } : session

const HIGHLIGHT_GRACE_S = 1 // a word stops being current this long after it ended (silence)

// Id of the word being spoken at source second t, or null (before the first word, in a pause).
export const currentWordId = (words, t) => {
  let lo = 0
  let hi = words.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (words[mid].start <= t) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found >= 0 && t <= words[found].end + HIGHLIGHT_GRACE_S ? words[found].id : null
}
