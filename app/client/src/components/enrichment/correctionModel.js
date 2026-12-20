import { labelNumber } from './speakerStyle'

// Pure correction model under the timeline editor. A doc is the Transcript being corrected:
// {words: [{id, text, start, end, speaker, logprob?, unsure, touched?}], persons: {label: personId|null}, known, seq}.
// `known` lists every Speaker label the Clip has had (never shrinks), so a new Speaker gets a
// label no Speaker row has, and with it no stale suggestion.
// Ops return a new doc and never mutate. Times are source seconds; words stay sorted by start.

// The doc for a Clip Context transcript section. Persons are the confirmed Speakers' (a
// suggestion is not part of a Correction until someone accepts it); a Speaker with no words
// keeps its place with a null Person.
export const fromTranscript = (transcript) => {
  const words = ((transcript && transcript.words) || []).map((w, i) => {
    const word = { id: `w${i}`, text: w.text, start: w.start, end: w.end, speaker: w.speaker, unsure: !!w.unsure }
    if (typeof w.logprob === 'number') word.logprob = w.logprob
    return word
  })
  const speakers = (transcript && transcript.speakers) || []
  const spoken = new Set(words.map((w) => w.speaker))
  const persons = {}
  for (const s of speakers) {
    if (s.status === 'confirmed' && s.person_id != null) persons[s.label] = s.person_id
    else if (!spoken.has(s.label)) persons[s.label] = null
  }
  const known = [...new Set([...speakers.map((s) => s.label), ...spoken])]
  return { words, persons, known, seq: words.length }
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

const sortByStart = (words) => [...words].sort((a, b) => a.start - b.start)

// Crosstalk: one Speaker's own words never overlap. Every same-Speaker overlap in `words` as
// [{speaker, at}] (at = start of the later word), earliest first. Touching words and zero-length
// words are fine.
const clashesOf = (words) => {
  const out = []
  const ends = new Map()
  for (const w of sortByStart(words)) {
    const prev = ends.get(w.speaker)
    if (prev !== undefined && ms(prev - w.start) > 0) out.push({ speaker: w.speaker, at: w.start })
    ends.set(w.speaker, Math.max(prev === undefined ? -Infinity : prev, w.end))
  }
  return out
}

// The first same-Speaker overlap in `words`, {speaker, at}, or null.
export const firstClash = (words) => clashesOf(words)[0] || null

// "Speaker 2 already speaks at 12.3 s": the flash for a refused relabel.
export const clashMessage = (clash, nameOf) => `${nameOf(clash.speaker)} already speaks at ${clash.at.toFixed(1)} s`

// The free stretch {lo, hi} of Speaker `label` around second `at`: between the Speaker's own words
// (other Speakers do not count), within 0..duration. null when `at` is inside one of its words.
// Words in `ignore` (ids) are treated as absent, e.g. the ones being moved.
export const freeGap = (words, label, at, duration, ignore = []) => {
  let lo = 0
  let hi = duration
  for (const w of words) {
    if (w.speaker !== label || ignore.includes(w.id)) continue
    if (w.start < at && at < w.end) return null
    if (w.end <= at) lo = Math.max(lo, w.end)
    if (w.start >= at) hi = Math.min(hi, w.start)
  }
  return { lo, hi }
}

const touch = (w, patch) => {
  const { logprob, ...rest } = w // eslint-disable-line no-unused-vars
  return { ...rest, ...patch, unsure: false, touched: true }
}

const INSERT_S = 0.3 // length of an inserted word when there is no next word to fill up to
const ms = (t) => Math.round(t * 1000) / 1000

const MIN_GAP_S = 0.1 // a gap under this is no room: the edited word's own span is shared instead

// Words a text edit creates carry `added` (session only: toSave and fromTranscript never copy it)
// so the lane can highlight them until a person places them. Any op that retimes a word clears it.
const markAdded = (w) => ({ ...w, added: true })

// Edit word `id` to `text`. An empty text deletes it; extra words are inserted after it. With a
// real gap up to the next word the extras share that gap; with none (under 0.1 s) the edited
// word's own span is split evenly, it keeping the first share. Extras after the last word get
// 0.3 s each. An unsure word saved unchanged counts as checked: touched, so never unsure again.
export const editWord = (doc, id, text) => {
  const parts = (text || '').trim().split(/\s+/).filter(Boolean)
  const i = doc.words.findIndex((w) => w.id === id)
  if (i < 0) return doc
  if (!parts.length) return deleteWord(doc, id)
  const w = doc.words[i]
  const [first, ...extra] = parts
  if (w.text === first && !w.unsure && !extra.length) return doc
  let edited = w.text === first && !w.unsure ? w : touch(w, { text: first })
  const next = doc.words.slice(i + 1).find((u) => u.start >= w.end || u.speaker === w.speaker) // the next word of any Speaker
  const gapEnd = next ? Math.max(w.end, next.start) : w.end + INSERT_S * extra.length
  const shareSpan = extra.length > 0 && ms(gapEnd - w.end) < MIN_GAP_S
  // [from, to] is what the first share starts and the extras fill, split into equal steps
  const from = shareSpan ? w.start : w.end
  const to = shareSpan ? w.end : gapEnd
  const step = (to - from) / (extra.length + (shareSpan ? 1 : 0) || 1)
  const offset = shareSpan ? 1 : 0
  if (shareSpan) edited = { ...edited, end: ms(from + step) }
  const added = extra.map((t, k) =>
    markAdded({
      id: `n${doc.seq + k}`,
      text: t,
      start: ms(from + (k + offset) * step),
      end: ms(from + (k + offset + 1) * step),
      speaker: w.speaker,
      unsure: false,
      touched: true,
    }),
  )
  return withInserted(doc, i, edited, added, floorAdded(added, shareSpan ? edited.end : w.end))
}

// Drawing. The span a drag from t0 to t1 draws for Speaker `label`: ordered, then clamped to the
// free gap of the Speaker's own row around t0 (Crosstalk with other Speakers is fine). null when t0
// is inside one of the Speaker's words or no room is left.
export const drawSpan = (words, label, t0, t1, duration) => {
  const gap = freeGap(words, label, t0, duration)
  if (!gap) return null
  const start = ms(Math.max(gap.lo, Math.min(t0, t1)))
  const end = ms(Math.min(gap.hi, Math.max(t0, t1)))
  return end - start >= MIN_WORD_S ? { start, end } : null
}

export const DEFAULT_WORD_S = 0.3 // "Add word here": the length of a word that was not drawn

// The span of a default-length word for Speaker `label` at second `at`: starts at `at` (pulled back
// when the gap ends sooner), clamped to the Speaker's free gap. null when `at` is inside one of its
// words or the gap is too small.
export const defaultSpan = (words, label, at, duration) => {
  const gap = freeGap(words, label, at, duration)
  if (!gap) return null
  const len = Math.min(DEFAULT_WORD_S, gap.hi - gap.lo)
  if (len < MIN_WORD_S) return null
  const start = ms(Math.max(gap.lo, Math.min(at, gap.hi - len)))
  return { start, end: ms(start + len) }
}

// The id the next added word gets (drawWord's new word, when it runs on `doc`).
export const nextWordId = (doc) => `n${doc.seq}`

// A word drawn on Speaker `label`'s row over [start, end] (already clamped, see drawSpan), with the
// typed `text`. Nothing is added for an empty text, so a draw left empty leaves the doc as it was.
// The first word of the text takes the span; extra words are inserted after it like typed extras.
// The word carries `added` until it is placed. Draw and text are one op, hence one undo step.
export const drawWord = (doc, label, start, end, duration, text) => {
  const parts = (text || '').trim().split(/\s+/).filter(Boolean)
  const span = drawSpan(doc.words, label, start, end, duration)
  if (!parts.length || !span) return doc
  const id = nextWordId(doc)
  const w = markAdded({ id, text: parts[0], start: span.start, end: span.end, speaker: label, unsure: false, touched: true })
  const drawn = { ...doc, words: sortByStart([...doc.words, w]), seq: doc.seq + 1 }
  return parts.length > 1 ? editWord(drawn, id, parts.join(' ')) : drawn
}

// Added words never get shorter than MIN_WORD_S: each starts no earlier than the word before it ends
// (`prevEnd` for the first) and is stretched to the minimum if the even split left it shorter.
const floorAdded = (added, prevEnd) => {
  let at = prevEnd
  return added.map((a) => {
    const start = Math.max(a.start, at)
    const end = ms(Math.max(a.end, start + MIN_WORD_S))
    at = end
    return { ...a, start, end }
  })
}

// `edited` and the `floored` added words replace word `i`. When the floor stretched the last added
// word, the later words it now overlaps are shifted later whole (same length, not touched), so
// words stay in order without overlapping.
const withInserted = (doc, i, edited, added, floored) => {
  const words = [...doc.words]
  words.splice(i, 1, edited, ...floored)
  const stretched = floored.length && floored[floored.length - 1].end > added[added.length - 1].end
  let at = stretched ? floored[floored.length - 1].end : -Infinity
  const base = floored.length ? floored[0].start : Infinity // words starting before the extras (Crosstalk) stay
  for (let j = i + floored.length + 1; j < words.length && words[j].start < at; j++) {
    if (words[j].start < base) continue
    const shift = ms(at - words[j].start)
    words[j] = { ...words[j], start: ms(words[j].start + shift), end: ms(words[j].end + shift) }
    at = words[j].end
  }
  return { ...doc, words: sortByStart(words), seq: doc.seq + added.length }
}

// The ways a word is retimed: 'move' shifts it whole, 'start' / 'end' drag one edge.
export const RETIME = { MOVE: 'move', START: 'start', END: 'end' }

const MIN_WORD_S = 0.02 // a retimed or added word never gets shorter
const TOUCH_S = 0.01 // neighbours closer than this touch: they share an edge

// What retiming word `id` changes (neighbours are the word's own Speaker's), as [{id, start, end}] (the word first, then a touching
// neighbour whose shared edge moves along); [] when nothing changes. `mode` is a RETIME value: MOVE (t is the
// new start, length kept), START or END (t is the new edge). A word never crosses its
// neighbours, goes below 0 or runs past `duration`. A move only clamps; an edge dragged into a
// touching neighbour pushes its matching edge along, to at most its minimum length. An edge
// dragged away from a touching neighbour leaves it alone, which opens a pause between the two.
export const planRetime = (words, id, mode, t, duration) => {
  const w = words.find((u) => u.id === id)
  if (!w) return []
  // Neighbours are the same Speaker's: other Speakers' words can be run over (Crosstalk)
  const mine = sortByStart(words.filter((u) => u.speaker === w.speaker))
  const i = mine.indexOf(w)
  const prev = mine[i - 1]
  const next = mine[i + 1]
  const touchPrev = prev && ms(w.start - prev.end) < TOUCH_S
  const touchNext = next && ms(next.start - w.end) < TOUCH_S
  const clamp = (lo, hi) => (lo > hi ? null : ms(Math.max(lo, Math.min(hi, t))))
  let start = w.start
  let end = w.end
  const out = []
  if (mode === RETIME.MOVE) {
    const len = ms(w.end - w.start)
    const s = clamp(prev ? prev.end : 0, (next ? next.start : duration) - len)
    if (s === null) return []
    start = s
    end = ms(s + len)
  } else if (mode === RETIME.START) {
    const s = clamp(prev ? (touchPrev ? prev.start + MIN_WORD_S : prev.end) : 0, w.end - MIN_WORD_S)
    if (s === null) return []
    start = s
    if (touchPrev && s < prev.end) out.push({ id: prev.id, start: prev.start, end: s })
  } else {
    const e = clamp(w.start + MIN_WORD_S, next ? (touchNext ? next.end - MIN_WORD_S : next.start) : duration)
    if (e === null) return []
    end = e
    if (touchNext && e > next.start) out.push({ id: next.id, start: e, end: next.end })
  }
  if (start !== w.start || end !== w.end) out.unshift({ id: w.id, start, end })
  else if (out.length === 1 && out[0].id !== w.id) return []
  return out
}

// The word being retimed is touched like an edited one, and is no longer "added".
const touchRetimed = (w, c) => {
  const { added, ...rest } = touch(w, { start: c.start, end: c.end }) // eslint-disable-line no-unused-vars
  return rest
}

// Applies `plan` (from planRetime) for word `id`. A neighbour in the plan only has its shared edge
// moved: it is not touched, so it keeps its unsure, logprob and added.
const applyPlan = (doc, id, plan) => {
  if (!plan.length) return doc
  const by = Object.fromEntries(plan.map((c) => [c.id, c]))
  const apply = (w) => (w.id === id ? touchRetimed(w, by[id]) : { ...w, start: by[w.id].start, end: by[w.id].end })
  return { ...doc, words: sortByStart(doc.words.map((w) => (by[w.id] ? apply(w) : w))) }
}

// Move word `id` so it starts at `start`, keeping its length.
export const moveWord = (doc, id, start, duration) =>
  applyPlan(doc, id, planRetime(doc.words, id, RETIME.MOVE, start, duration))

// Set one edge ('start' | 'end') of word `id` to `t`.
export const setEdge = (doc, id, edge, t, duration) => applyPlan(doc, id, planRetime(doc.words, id, edge, t, duration))

// Nudge by `delta` seconds: the whole word, or with edge 'end' only its end.
export const nudgeWord = (doc, id, delta, duration, edge) => {
  const w = doc.words.find((u) => u.id === id)
  if (!w) return doc
  return edge === RETIME.END
    ? setEdge(doc, id, RETIME.END, w.end + delta, duration)
    : moveWord(doc, id, w.start + delta, duration)
}

export const deleteWord = (doc, id) => {
  const words = doc.words.filter((w) => w.id !== id)
  return words.length === doc.words.length ? doc : { ...doc, words }
}

// Moves a group of words at once, for the lane's drag and the nudge keys. Every word is shifted by
// the same seconds and keeps its relative timing, so the group is clamped as one.

// The shift nearest `dt` at which every word in `ids` lies inside the free space of its target
// Speaker's own (unmoved) words and inside 0..duration; null when there is none. `label` is the
// Speaker all the words go to, or null to keep each word's own Speaker. A word that stays with its
// Speaker does not jump over that Speaker's other words; a word that changes Speaker may land in any gap.
export const planGroupMove = (words, ids, dt, label, duration) => {
  const moving = words.filter((w) => ids.includes(w.id))
  if (!moving.length) return null
  const gapsOf = (speaker) => {
    const rest = sortByStart(words.filter((u) => u.speaker === speaker && !ids.includes(u.id)))
    const gaps = []
    let lo = 0
    for (const u of rest) {
      gaps.push([lo, u.start])
      lo = Math.max(lo, u.end)
    }
    gaps.push([lo, duration])
    return gaps
  }
  let feasible = [[-Infinity, Infinity]]
  for (const w of moving) {
    const target = label || w.speaker
    const len = w.end - w.start
    let gaps = gapsOf(target)
    if (target === w.speaker) {
      const m = (w.start + w.end) / 2
      const own = gaps.filter(([lo, hi]) => lo <= m && m <= hi)
      if (own.length) gaps = own
    }
    const mine = gaps.filter(([lo, hi]) => ms(hi - lo) >= ms(len)).map(([lo, hi]) => [ms(lo - w.start), ms(hi - w.end)])
    const next = []
    for (const [a, b] of feasible)
      for (const [c, d] of mine) {
        const lo = Math.max(a, c)
        const hi = Math.min(b, d)
        if (lo <= hi) next.push([lo, hi])
      }
    feasible = next
    if (!feasible.length) return null
  }
  let best = null
  for (const [lo, hi] of feasible) {
    const c = Math.max(lo, Math.min(hi, dt))
    if (best === null || Math.abs(c - dt) < Math.abs(best - dt)) best = c
  }
  return ms(best)
}

// Move words `ids` by `dt` seconds and, when `label` is given, to that Speaker (a new label makes a new
// Speaker). One doc change; moved words are touched and no longer "added". The same doc comes back when
// nothing would change, when there is no room (`onNoRoom()`), or when the words would overlap each
// other on the target Speaker (`onClash({speaker, at})`, as the relabels do).
export const moveGroup = (doc, ids, dt, label, duration, { onClash, onNoRoom } = {}) => {
  const moving = doc.words.filter((w) => ids.includes(w.id))
  if (!moving.length) return doc
  const shift = planGroupMove(doc.words, ids, dt, label, duration)
  if (shift === null) {
    if (onNoRoom) onNoRoom()
    return doc
  }
  if (shift === 0 && !moving.some((w) => label && w.speaker !== label)) return doc
  const words = sortByStart(
    doc.words.map((w) => {
      if (!ids.includes(w.id)) return w
      const { added, ...rest } = touch(w, { start: ms(w.start + shift), end: ms(w.end + shift), speaker: label || w.speaker }) // eslint-disable-line no-unused-vars
      return rest
    }),
  )
  const had = clashesOf(doc.words)
  const clash = clashesOf(words).find((c) => !had.some((h) => h.speaker === c.speaker && h.at === c.at))
  if (clash) {
    if (onClash) onClash(clash)
    return doc
  }
  return { ...doc, words }
}

// Delete exactly the words `ids`. Nothing to delete returns the same doc.
export const deleteWords = (doc, ids) => {
  if (!ids.length) return doc
  const gone = new Set(ids)
  const words = doc.words.filter((w) => !gone.has(w.id))
  return words.length === doc.words.length ? doc : { ...doc, words }
}

const LINE_WORD_S = 0.2 // an inserted line's words are never shorter than this

// A new line of Speaker `label`: the words of `text` share the span from..to evenly, each at least
// 0.2 s (a gap too small runs past `to`, which may overlap other Speakers). It never overlaps the
// Speaker's own words: the whole line moves later past any of them it would hit. The words are
// `added`. Empty text returns the same doc.
export const insertLine = (doc, label, text, from, to) => {
  const parts = (text || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return doc
  const each = Math.max(LINE_WORD_S, (to - from) / parts.length)
  const total = each * parts.length
  let start = from
  for (const w of sortByStart(doc.words.filter((u) => u.speaker === label))) {
    if (w.end <= start) continue
    if (w.start >= start + total) break
    start = w.end
  }
  const added = parts.map((t, k) =>
    markAdded({
      id: `n${doc.seq + k}`,
      text: t,
      start: ms(start + k * each),
      end: ms(start + (k + 1) * each),
      speaker: label,
      unsure: false,
      touched: true,
    }),
  )
  return { ...doc, words: sortByStart([...doc.words, ...added]), seq: doc.seq + added.length }
}

// Speaker ops. A Speaker is a label: every word label plus every key of `persons` (a Speaker
// with no words, e.g. one just added, is kept by a `null` Person), as the server counts them.

// Several words relabelled at once, as one edit: {wordId: label}. Relabelled words are touched.
// Refused (the same doc comes back) when a Speaker's words would overlap; `onClash({speaker, at})`
// then gets the first new clash.
const relabel = (doc, changes, onClash) => {
  if (!doc.words.some((w) => changes[w.id] && changes[w.id] !== w.speaker)) return doc
  const words = doc.words.map((w) => (changes[w.id] && changes[w.id] !== w.speaker ? touch(w, { speaker: changes[w.id] }) : w))
  const had = clashesOf(doc.words)
  const clash = clashesOf(words).find((c) => !had.some((h) => h.speaker === c.speaker && h.at === c.at))
  if (clash) {
    if (onClash) onClash(clash)
    return doc
  }
  return { ...doc, words }
}

// Move words `ids` to Speaker `label`.
export const moveWords = (doc, ids, label, onClash) => relabel(doc, Object.fromEntries(ids.map((id) => [id, label])), onClash)

// The selection range for one word. It carries the word's id, so it selects that word and no other
// even when a zero-length word sits on its edge.
export const wordRange = (w) => ({ a: w.start, b: w.end, id: w.id })

// Ids of the selected words: the one a wordRange names, else those whose middle lies in the range.
export const selectedIds = (words, range) => {
  if (!range) return new Set()
  if (range.ids) return new Set(words.filter((w) => range.ids.includes(w.id)).map((w) => w.id))
  if (range.id !== undefined) return new Set(words.filter((w) => w.id === range.id).map((w) => w.id))
  return new Set(words.filter((w) => mid(w) >= range.a && mid(w) <= range.b).map((w) => w.id))
}

// A selection of exactly these word ids (a rectangle, Shift+clicks); null when there are none.
export const idsRange = (words, ids) => {
  const ws = words.filter((w) => ids.includes(w.id))
  if (!ws.length) return null
  return { a: Math.min(...ws.map((w) => w.start)), b: Math.max(...ws.map((w) => w.end)), ids: ws.map((w) => w.id) }
}

// Shift+click: the selection with word `w` added, or removed when it is already in it.
export const toggleWord = (words, range, w) => {
  const ids = selectedIds(words, range)
  if (ids.has(w.id)) ids.delete(w.id)
  else ids.add(w.id)
  return idsRange(words, [...ids])
}

const mid = (w) => (w.start + w.end) / 2

// A dragged boundary between neighbouring turns `before` and `after` (from buildTurns) dropped
// at source second `at`: their words centred before it go to `before`'s Speaker, the rest to `after`'s.
export const moveBoundary = (doc, before, after, at, onClash) => {
  const changes = {}
  for (const w of [...before.words, ...after.words]) changes[w.id] = mid(w) < at ? before.speaker : after.speaker
  return relabel(doc, changes, onClash)
}

const byLabel = (a, b) => labelNumber(a) - labelNumber(b) || (a < b ? -1 : a > b ? 1 : 0)

// The doc's Speakers, in label order.
export const speakerLabels = (doc) => [...new Set([...doc.words.map((w) => w.speaker), ...Object.keys(doc.persons)])].sort(byLabel)

// The label a new Speaker gets: one past every label the doc has or the Clip had.
export const nextLabel = (doc) => `speaker_${Math.max(-1, ...[...(doc.known || []), ...speakerLabels(doc)].map(labelNumber)) + 1}`

const spoken = (doc, label) => doc.words.some((w) => w.speaker === label)

// Persons with `label` set to `personId`. A Speaker with words and no Person needs no entry;
// one without words keeps a null entry, or it would be gone.
const named = (doc, persons, label, personId) => {
  const out = { ...persons }
  if (personId == null && spoken(doc, label)) delete out[label]
  else out[label] = personId == null ? null : personId
  return out
}

const samePersons = (a, b) => {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && a[k] === b[k])
}

// Name Speaker `label` as Person `personId`, or make it anonymous with null.
export const setPerson = (doc, label, personId) => {
  const persons = named(doc, doc.persons, label, personId)
  return samePersons(persons, doc.persons) ? doc : { ...doc, persons }
}

// Fireshare's suggested Persons per label from a Clip Context transcript section:
// {label: {personId, name, score}}. Not part of the Correction until someone accepts one.
export const suggestionsOf = (transcript) => {
  const out = {}
  for (const s of (transcript && transcript.speakers) || [])
    if (s.status === 'suggested' && s.person_id != null) out[s.label] = { personId: s.person_id, name: s.name, score: s.score }
  return out
}

// The suggestion to show for Speaker `label`: only while it has no Person.
export const suggestionFor = (doc, suggestions, label) =>
  doc.persons[label] == null && speakerLabels(doc).includes(label) ? suggestions[label] || null : null

// Accept every suggestion still showing, as one edit.
export const acceptAll = (doc, suggestions) => {
  let persons = doc.persons
  for (const label of speakerLabels(doc)) {
    const s = suggestionFor(doc, suggestions, label)
    if (s) persons = named(doc, persons, label, s.personId)
  }
  return persons === doc.persons ? doc : { ...doc, persons }
}

const withLabel = (doc, label) => ({ ...doc, known: [...new Set([...(doc.known || []), label])] })

// Merge Speaker `from` into `into`: all of `from`'s words go to `into`, `from` is gone, and
// `into` is Person `keepPersonId` (the one the reviewer picked to stay; null = anonymous).
export const mergeSpeakers = (doc, from, into, keepPersonId, onClash) => {
  if (from === into) return doc
  const ids = doc.words.filter((w) => w.speaker === from).map((w) => w.id)
  const moved = moveWords(doc, ids, into, onClash)
  if (ids.length && moved === doc) return doc
  const { [from]: _gone, ...rest } = moved.persons // eslint-disable-line no-unused-vars
  return { ...moved, persons: named(moved, rest, into, keepPersonId) }
}

// A new Speaker with no words yet, for a voice Scribe missed (words are moved to it with 1–9).
export const addSpeaker = (doc) => {
  const label = nextLabel(doc)
  return withLabel({ ...doc, persons: { ...doc.persons, [label]: null } }, label)
}

// Split words `ids` off into a new Speaker (no Person, no suggestion).
export const splitWords = (doc, ids, onClash) => {
  if (!ids.length) return doc
  const label = nextLabel(doc)
  const next = moveWords(doc, ids, label, onClash)
  return next === doc ? doc : withLabel(next, label)
}

const TURN_GAP_S = 2.0 // the server's scribe.TURN_GAP_S: a longer pause within one Speaker starts a turn

// Turns rebuilt from the words: {speaker, start, end, words}, ordered by start, and they may overlap
// (Crosstalk). Same rule as the server's group_turns (shared fixture turn_cases.json): a word joins its
// Speaker's latest turn when the pause is at most TURN_GAP_S and no other Speaker's word lies wholly
// in that pause; another Speaker talking over the turn does not end it.
export const buildTurns = (words) => {
  const turns = []
  const latest = new Map() // speaker -> its latest turn
  const sorted = [...words].sort((a, b) => a.start - b.start)
  for (const w of sorted) {
    const t = latest.get(w.speaker)
    const split = t && sorted.some((u) => u.speaker !== w.speaker && u.start >= t.end && u.end <= w.start)
    if (t && !split && w.start - t.end <= TURN_GAP_S) {
      t.words.push(w)
      t.end = Math.max(t.end, w.end)
    } else {
      const nt = { speaker: w.speaker, start: w.start, end: w.end, words: [w] }
      turns.push(nt)
      latest.set(w.speaker, nt)
    }
  }
  return turns
}

// For each turn (from buildTurns), the index of the closest earlier turn it overlaps in time, or -1.
// The panel indents such a line and labels it "over <name>".
export const overlapIndexes = (turns) =>
  turns.map((tu, k) => {
    for (let j = k - 1; j >= 0; j--) if (turns[j].end > tu.start) return j
    return -1
  })

// Session undo: the docs before each edit made since the editor opened. Nothing is kept
// server-side; an undo is saved like any other edit.
export const startSession = (doc) => ({ doc, history: [], future: [] })

// The session after an edit produced `next` (no step when the edit changed nothing).
// With `merge` {key, at}: an edit with the same key within MERGE_MS of the last merged one joins
// that undo step instead of starting another (a run of quick nudges undoes as one).
const MERGE_MS = 1000
export const record = (session, next, merge) => {
  if (next === session.doc) return session
  const m = session.merge
  if (merge && m && m.key === merge.key && merge.at - m.at <= MERGE_MS && session.history.length)
    return { ...session, doc: next, future: [], merge }
  return { doc: next, history: [...session.history, session.doc], future: [], ...(merge ? { merge } : {}) }
}

export const canUndo = (session) => session.history.length > 0

// Undo pushes the doc it leaves onto `future`; redo puts it back. Any new edit clears `future`.
export const undo = (session) =>
  canUndo(session)
    ? { doc: session.history[session.history.length - 1], history: session.history.slice(0, -1), future: [...session.future, session.doc] }
    : session

export const canRedo = (session) => session.future.length > 0

export const redo = (session) =>
  canRedo(session)
    ? { doc: session.future[session.future.length - 1], history: [...session.history, session.doc], future: session.future.slice(0, -1) }
    : session

const HIGHLIGHT_GRACE_S = 1 // a word stops being current this long after it ended (silence)

// Ids of every word being spoken at source second t, earliest first: per Speaker the last word
// that has started, until HIGHLIGHT_GRACE_S after it ended. Empty before the first word.
export const currentWordIds = (words, t) => {
  const latest = new Map()
  for (const w of words) {
    const seen = latest.get(w.speaker)
    if (w.start <= t && (!seen || w.start >= seen.start)) latest.set(w.speaker, w)
  }
  return [...latest.values()].filter((w) => t <= w.end + HIGHLIGHT_GRACE_S).sort((a, b) => a.start - b.start).map((w) => w.id)
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// How the edit from `prev` to `next` is stored. On a Clip with no Correction, an edit that only
// changes Speakers' Persons goes through the Speaker route ({via: 'speakers', names: {label:
// personId|null}}), so naming alone never starts a Correction. Any word or Speaker-label edit,
// or any edit once the Clip has a Correction, is a Correction save ({via: 'correction'}).
export const saveRoute = (prev, next, hasCorrection) => {
  if (hasCorrection) return { via: 'correction' }
  const labels = speakerLabels(next)
  if (!sameJson(speakerLabels(prev), labels) || !sameJson(toSave(prev).words, toSave(next).words)) return { via: 'correction' }
  const names = {}
  for (const l of labels) {
    const was = prev.persons[l] == null ? null : prev.persons[l]
    const now = next.persons[l] == null ? null : next.persons[l]
    if (was !== now) names[l] = now
  }
  return { via: 'speakers', names }
}

// Laughter Scribe heard, as lane marks {start, end}, from a Clip Context's audio cues.
export const laughterOf = (ctx) =>
  ((ctx && ctx.audio_cues) || []).filter((c) => c.source === 'scribe' && c.kind === 'laughter').map((c) => ({ start: c.t, end: c.end }))

// The Speaker was split off or added in the editor: Fireshare has no voice for it, so "no suggestion"
// is a fact. `speakers` is the Clip Context's transcript.speakers, whose `has_voice` says a Speaker
// row with an embedding exists. A Clip with no voice at all (embedding not done) has none to compare.
export const isAddedInEditor = (speakers, label) =>
  (speakers || []).some((s) => s.has_voice) && !(speakers || []).some((s) => s.label === label && s.has_voice)
