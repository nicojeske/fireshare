import { labelNumber } from './speakerStyle'

// Pure correction model under the timeline editor. A doc is the Transcript being corrected:
// {words: [{id, text, start, end, speaker, logprob?, unsure, touched?}], persons: {label: personId|null}, known, seq, load}.
// `known` lists every Speaker label the Clip has had (never shrinks), so a new Speaker gets a
// label no Speaker row has, and with it no stale suggestion.
// Ops return a new doc and never mutate. Times are source seconds; words stay sorted by start.

const loadTag = (load) => (load ? `@${load}` : '')

// The doc for a Clip Context transcript section. Persons are the confirmed Speakers' (a
// suggestion is not part of a Correction until someone accepts it); a Speaker with no words
// keeps its place with a null Person. `load` numbers the editor's loads and goes into every word
// id, so a text field or selection left over from an earlier load never hits a word of this one.
export const fromTranscript = (transcript, load = 0) => {
  const words = ((transcript && transcript.words) || []).map((w, i) => {
    const word = { id: `w${i}${loadTag(load)}`, text: w.text, start: w.start, end: w.end, speaker: w.speaker, unsure: !!w.unsure }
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
  return { words, persons, known, seq: words.length, load }
}

// The body of a Correction save, minus `extends`: whole word list and the Speakers' Persons.
// `logprob` and `unsure` go only with words nobody touched. `logprob` (Transcripts from Scribe alone)
// already says that a word is unsure.
export const toSave = (doc) => ({
  words: doc.words.map((w) => {
    const out = { text: w.text, start: w.start, end: w.end, speaker: w.speaker }
    if (typeof w.logprob === 'number') out.logprob = w.logprob
    else if (w.unsure) out.unsure = true
    return out
  }),
  persons: { ...doc.persons },
})

const sortByStart = (words) => [...words].sort((a, b) => a.start - b.start)

// Word lengths and gaps, in seconds.
export const DEFAULT_WORD_S = 0.3 // a word nobody timed: "Add word here", typed extras after the last word
const LINE_WORD_S = 0.2 // an inserted line's words are never shorter than this
const MIN_WORD_S = 0.02 // a retimed or added word never gets shorter
const MIN_GAP_S = 0.1 // a gap under this is no room: the edited word's own span is shared instead
const TOUCH_S = 0.01 // neighbours closer than this touch: they share an edge

// Crosstalk: one Speaker's own words never overlap. Every same-Speaker overlap in `words` as
// [{speaker, at}] (at = start of the later word), earliest first. Touching words and zero-length
// words are fine.
const clashesOf = (words) => {
  const out = []
  const ends = new Map()
  for (const w of sortByStart(words)) {
    const prev = ends.get(w.speaker)
    if (prev !== undefined && roundS(prev - w.start) > 0) out.push({ speaker: w.speaker, at: w.start })
    ends.set(w.speaker, Math.max(prev === undefined ? -Infinity : prev, w.end))
  }
  return out
}

// The first same-Speaker overlap `after` has that `before` did not, {speaker, at}, or null: what an edit would newly break.
const newClash = (before, after) => {
  const had = clashesOf(before)
  return clashesOf(after).find((c) => !had.some((h) => h.speaker === c.speaker && h.at === c.at)) || null
}

// The first same-Speaker overlap in `words`, {speaker, at}, or null.
// The doc with every same-Speaker overlap trimmed away: the earlier word ends where the later one starts.
// For a Clip saved before overlaps were refused, so it can be saved again. The same doc when none overlap.
export const trimSelfOverlaps = (doc) => {
  const last = new Map() // speaker -> index (in doc.words) of its latest word
  let words = doc.words
  for (const w of sortByStart(doc.words.map((x, idx) => ({ ...x, idx })))) {
    const p = last.get(w.speaker)
    const prev = p === undefined ? null : words[p]
    if (prev && roundS(prev.end - w.start) > 0) {
      if (words === doc.words) words = [...words]
      words[p] = { ...prev, end: w.start }
    }
    last.set(w.speaker, w.idx)
  }
  return words === doc.words ? doc : { ...doc, words }
}

export const firstClash = (words) => clashesOf(words)[0] || null

// "Speaker 2 already speaks at 12.3 s": the flash for a refused relabel.
export const clashMessage = (clash, nameOf) => `${nameOf(clash.speaker)} already speaks at ${clash.at.toFixed(1)} s`

// The stretches {lo, hi} between Speaker `label`'s own words, in order, within 0..end (other Speakers do
// not count). Words in `ignore` (ids) are treated as absent, e.g. the ones being moved. Every placement
// (retime, group move, draw, insert) builds on this.
export const speakerGaps = (words, label, end, ignore = []) => {
  const gaps = []
  let lo = 0
  for (const u of sortByStart(words.filter((x) => x.speaker === label && !ignore.includes(x.id)))) {
    if (u.start >= lo) gaps.push({ lo, hi: u.start })
    lo = Math.max(lo, u.end)
  }
  gaps.push({ lo, hi: end })
  return gaps
}

// The free stretch {lo, hi} of Speaker `label` around second `at`, within 0..duration. null when `at` is
// inside one of its words.
export const freeGap = (words, label, at, duration, ignore = []) => {
  if (words.some((w) => w.speaker === label && !ignore.includes(w.id) && w.start < at && at < w.end)) return null
  const around = speakerGaps(words, label, duration, ignore).filter((g) => g.lo <= at && at <= g.hi)
  if (!around.length) return null
  return { lo: Math.max(...around.map((g) => g.lo)), hi: Math.min(...around.map((g) => g.hi)) }
}

const touch = (w, patch) => {
  const { logprob, ...rest } = w // eslint-disable-line no-unused-vars
  return { ...rest, ...patch, unsure: false, touched: true }
}

const roundS = (t) => Math.round(t * 1000) / 1000 // seconds rounded to the millisecond

// Words a text edit creates carry `added` (session only: toSave and fromTranscript never copy it)
// so the lane can highlight them until a person places them. Any op that retimes a word clears it.
const markAdded = (w) => ({ ...w, added: true })

// The id the next added word gets (drawWord's new word, when it runs on `doc`); `k` counts the ones
// added in the same op.
const newId = (doc, k = 0) => `n${doc.seq + k}${loadTag(doc.load)}`
export const nextWordId = (doc) => newId(doc)

// A word an op adds to `doc` as its `k`-th new one: placed by nobody yet, so `added` and touched.
const newWord = (doc, k, text, start, end, speaker) => markAdded({ id: newId(doc, k), text, start, end, speaker, unsure: false, touched: true })

const wordsOf = (text) => (text || '').trim().split(/\s+/).filter(Boolean)

// Edit word `id` to `text`. An empty text deletes it; extra words are inserted after it. With a
// real gap up to the next word the extras share that gap; with none (under 0.1 s) the edited
// word's own span is split evenly, it keeping the first share. Extras after the last word get
// 0.3 s each. An unsure word saved unchanged counts as checked: touched, so never unsure again.
export const editWord = (doc, id, text) => {
  const parts = wordsOf(text)
  const i = doc.words.findIndex((w) => w.id === id)
  if (i < 0) return doc
  if (!parts.length) return deleteWords(doc, [id])
  const w = doc.words[i]
  const [first, ...extra] = parts
  if (w.text === first && !w.unsure && !extra.length) return doc
  return withExtras(doc, i, w.text === first && !w.unsure ? w : touch(w, { text: first }), extra)
}

// Word `i` (already `edited`) followed by the typed `extra` words, timed as editWord describes.
const withExtras = (doc, i, edited, extra) => {
  const w = doc.words[i]
  const next = doc.words.slice(i + 1).find((u) => u.start >= w.end || u.speaker === w.speaker) // the next word of any Speaker
  const gapEnd = next ? Math.max(w.end, next.start) : w.end + DEFAULT_WORD_S * extra.length
  const shareSpan = extra.length > 0 && roundS(gapEnd - w.end) < MIN_GAP_S
  // [from, to] is what the first share starts and the extras fill, split into equal steps
  const from = shareSpan ? w.start : w.end
  const to = shareSpan ? w.end : gapEnd
  const step = (to - from) / (extra.length + (shareSpan ? 1 : 0) || 1)
  const offset = shareSpan ? 1 : 0
  if (shareSpan) edited = { ...edited, end: roundS(from + step) }
  const added = extra.map((t, k) => newWord(doc, k, t, roundS(from + (k + offset) * step), roundS(from + (k + offset + 1) * step), w.speaker))
  return withInserted(doc, i, edited, added, floorAdded(added, shareSpan ? edited.end : w.end))
}

// "Insert word after" word `id`: the typed `text` becomes a new word after it, timed like typed extras
// (the word itself is left as it is). Empty text returns the same doc.
export const insertAfter = (doc, id, text) => {
  const i = doc.words.findIndex((w) => w.id === id)
  const extra = wordsOf(text)
  return i < 0 || !extra.length ? doc : withExtras(doc, i, doc.words[i], extra)
}

// {start, end} where the word "Insert word after" `id` adds will land, for the field to sit on before
// anything is typed; null for an unknown word.
export const insertAfterSpan = (doc, id) => {
  const added = insertAfter(doc, id, 'x').words.find((w) => w.id === nextWordId(doc))
  return added ? { start: added.start, end: added.end } : null
}

// A span [t0, t1] (any order) clamped into `gap` ({lo, hi}); null when under the minimum word length.
const clampSpan = (gap, t0, t1) => {
  const start = roundS(Math.max(gap.lo, Math.min(t0, t1)))
  const end = roundS(Math.min(gap.hi, Math.max(t0, t1)))
  return end - start >= MIN_WORD_S ? { start, end } : null
}

// Drawing. The span a drag from t0 to t1 draws for Speaker `label`: ordered, then clamped to the
// free gap of the Speaker's own row around t0 (Crosstalk with other Speakers is fine). null when t0
// is inside one of the Speaker's words or no room is left.
export const drawSpan = (words, label, t0, t1, duration) => {
  const gap = freeGap(words, label, t0, duration)
  return gap && clampSpan(gap, t0, t1)
}

// The span of a default-length word for Speaker `label` at second `at`: starts at `at` (pulled back
// when the gap ends sooner), clamped to the Speaker's free gap. null when `at` is inside one of its
// words or the gap is too small.
export const defaultSpan = (words, label, at, duration) => {
  const gap = freeGap(words, label, at, duration)
  if (!gap) return null
  const len = Math.min(DEFAULT_WORD_S, gap.hi - gap.lo)
  const start = Math.min(at, gap.hi - len)
  return clampSpan(gap, start, start + len)
}

// A word drawn on Speaker `label`'s row over [start, end] (already clamped, see drawSpan), with the
// typed `text`. Nothing is added for an empty text, so a draw left empty leaves the doc as it was.
// The first word of the text takes the span; extra words are inserted after it like typed extras.
// The word carries `added` until it is placed. Draw and text are one op, hence one undo step.
export const drawWord = (doc, label, start, end, duration, text) => {
  const parts = wordsOf(text)
  const span = drawSpan(doc.words, label, start, end, duration)
  if (!parts.length || !span) return doc
  const w = newWord(doc, 0, parts[0], span.start, span.end, label)
  const drawn = { ...doc, words: sortByStart([...doc.words, w]), seq: doc.seq + 1 }
  return parts.length > 1 ? editWord(drawn, w.id, parts.join(' ')) : drawn
}

// Added words never get shorter than MIN_WORD_S: each starts no earlier than the word before it ends
// (`prevEnd` for the first) and is stretched to the minimum if the even split left it shorter.
const floorAdded = (added, prevEnd) => {
  let at = prevEnd
  return added.map((a) => {
    const start = Math.max(a.start, at)
    const end = roundS(Math.max(a.end, start + MIN_WORD_S))
    at = end
    return { ...a, start, end }
  })
}

// `edited` and the `floored` added words replace word `i`. When the floor stretched the last added
// word, the later words of the same Speaker it now overlaps are shifted later whole (same length, not
// touched), so that Speaker never overlaps itself; other Speakers' words stay where they are.
const withInserted = (doc, i, edited, added, floored) => {
  const words = [...doc.words]
  words.splice(i, 1, edited, ...floored)
  const stretched = floored.length && floored[floored.length - 1].end > added[added.length - 1].end
  let at = stretched ? floored[floored.length - 1].end : -Infinity
  const base = floored.length ? floored[0].start : Infinity // words starting before the extras stay
  for (let j = i + floored.length + 1; j < words.length; j++) {
    if (words[j].speaker !== edited.speaker || words[j].start < base) continue
    if (words[j].start >= at) break
    const shift = roundS(at - words[j].start)
    words[j] = { ...words[j], start: roundS(words[j].start + shift), end: roundS(words[j].end + shift) }
    at = words[j].end
  }
  return { ...doc, words: sortByStart(words), seq: doc.seq + added.length }
}

// The ways a word is retimed: 'move' shifts it whole, 'start' / 'end' drag one edge.
export const RETIME = { MOVE: 'move', START: 'start', END: 'end' }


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
  const gap = freeGap(words, w.speaker, (w.start + w.end) / 2, duration, [id])
  if (!gap) return []
  const mine = sortByStart(words.filter((u) => u.speaker === w.speaker))
  const i = mine.indexOf(w)
  const prev = mine[i - 1]
  const next = mine[i + 1]
  const touchPrev = prev && roundS(w.start - prev.end) < TOUCH_S
  const touchNext = next && roundS(next.start - w.end) < TOUCH_S
  const clamp = (lo, hi) => (lo > hi ? null : roundS(Math.max(lo, Math.min(hi, t))))
  let start = w.start
  let end = w.end
  const out = []
  if (mode === RETIME.MOVE) {
    const len = roundS(w.end - w.start)
    const s = clamp(gap.lo, gap.hi - len)
    if (s === null) return []
    start = s
    end = roundS(s + len)
  } else if (mode === RETIME.START) {
    const s = clamp(touchPrev ? prev.start + MIN_WORD_S : gap.lo, w.end - MIN_WORD_S)
    if (s === null) return []
    start = s
    if (touchPrev && s < prev.end) out.push({ id: prev.id, start: prev.start, end: s })
  } else {
    const e = clamp(w.start + MIN_WORD_S, touchNext ? next.end - MIN_WORD_S : gap.hi)
    if (e === null) return []
    end = e
    if (touchNext && e > next.start) out.push({ id: next.id, start: e, end: next.end })
  }
  if (start !== w.start || end !== w.end) out.unshift({ id: w.id, start, end })
  else if (out.length === 1 && out[0].id !== w.id) return []
  return out
}

// A word someone placed (retimed, moved) is touched like an edited one, and is no longer "added".
const touchPlaced = (w, patch) => {
  const { added, ...rest } = touch(w, patch) // eslint-disable-line no-unused-vars
  return rest
}

// Applies `plan` (from planRetime) for word `id`. A neighbour in the plan only has its shared edge
// moved: it is not touched, so it keeps its unsure, logprob and added.
const applyPlan = (doc, id, plan) => {
  if (!plan.length) return doc
  const by = Object.fromEntries(plan.map((c) => [c.id, c]))
  const apply = (w) => (w.id === id ? touchPlaced(w, { start: by[id].start, end: by[id].end }) : { ...w, start: by[w.id].start, end: by[w.id].end })
  return { ...doc, words: sortByStart(doc.words.map((w) => (by[w.id] ? apply(w) : w))) }
}

// Move word `id` so it starts at `start`, keeping its length.
export const moveWord = (doc, id, start, duration) =>
  applyPlan(doc, id, planRetime(doc.words, id, RETIME.MOVE, start, duration))

// Set one edge ('start' | 'end') of word `id` to `t`.
export const setEdge = (doc, id, edge, t, duration) => applyPlan(doc, id, planRetime(doc.words, id, edge, t, duration))

// Moves a group of words at once, for the lane's drag and the nudge keys. Every word is shifted by
// the same seconds and keeps its relative timing, so the group is clamped as one.

// The shift nearest `dt` at which every word in `ids` lies inside the free space of its target
// Speaker's own (unmoved) words and inside 0..duration; null when there is none. `label` is the
// Speaker all the words go to, or null to keep each word's own Speaker. A word that stays with its
// Speaker does not jump over that Speaker's other words; a word that changes Speaker may land in any gap.
export const planGroupMove = (words, ids, dt, label, duration) => {
  const moving = words.filter((w) => ids.includes(w.id))
  if (!moving.length) return null
  const gapsOf = (speaker) => speakerGaps(words, speaker, duration, ids).map((g) => [g.lo, g.hi])
  let feasible = [[-Infinity, Infinity]]
  for (const w of moving) {
    const target = label || w.speaker
    const len = w.end - w.start
    let gaps = gapsOf(target)
    if (target === w.speaker) {
      const m = mid(w)
      const own = gaps.filter(([lo, hi]) => lo <= m && m <= hi)
      if (own.length) gaps = own
    }
    const mine = gaps.filter(([lo, hi]) => roundS(hi - lo) >= roundS(len)).map(([lo, hi]) => [roundS(lo - w.start), roundS(hi - w.end)])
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
  return roundS(best)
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
      return touchPlaced(w, { start: roundS(w.start + shift), end: roundS(w.end + shift), speaker: label || w.speaker })
    }),
  )
  const clash = newClash(doc.words, words)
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

// A new line of Speaker `label`: the words of `text` share the span from..to evenly, each at least
// 0.2 s (a gap too small runs past `to`, which may overlap other Speakers). It never overlaps the
// Speaker's own words: the whole line moves later to the first gap of theirs it fits. The words are
// `added`. Empty text returns the same doc.
export const insertLine = (doc, label, text, from, to) => {
  const parts = wordsOf(text)
  if (!parts.length) return doc
  const each = Math.max(LINE_WORD_S, (to - from) / parts.length)
  const total = each * parts.length
  const gap = speakerGaps(doc.words, label, Infinity).find((g) => Math.max(from, g.lo) + total <= g.hi)
  const start = Math.max(from, gap.lo)
  const added = parts.map((t, k) => newWord(doc, k, t, roundS(start + k * each), roundS(start + (k + 1) * each), label))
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
  const clash = newClash(doc.words, words)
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

const mid = (w) => (w.start + w.end) / 2

// The words a drag in the Transcript panel from word index `i` to `j` selects: those between, of the
// Speaker the drag started on (another Speaker's Crosstalk words in between are not part of it).
export const speakerSpan = (words, i, j) => words.slice(Math.min(i, j), Math.max(i, j) + 1).filter((w) => w.speaker === words[i].speaker)

// Shift+click: the selection with word `w` added, or removed when it is already in it.
export const toggleWord = (words, range, w) => {
  const ids = selectedIds(words, range)
  if (ids.has(w.id)) ids.delete(w.id)
  else ids.add(w.id)
  return idsRange(words, [...ids])
}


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

// A new Speaker with no words yet, for a voice the transcription missed (words are moved to it with 1–9).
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

// The draggable lines between turns (from buildTurns): {i, a, b, at} for each pair of consecutive turns
// of different Speakers that do not overlap, `at` the middle of the pause between them.
export const turnBoundaries = (turns) =>
  turns.slice(0, -1).flatMap((a, i) => {
    const b = turns[i + 1]
    return a.speaker !== b.speaker && a.end <= b.start ? [{ i, a, b, at: (a.end + b.start) / 2 }] : []
  })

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

// Names on the first Correction of a Clip. `base` is {label: personId}: the names as the editor
// last knew the server to have them.
const spokenIn = (words, label) => words.some((w) => w.speaker === label)
const personAt = (persons, label) => (persons[label] == null ? null : persons[label])

// What the save that starts a Correction says about Persons -> {body, untouched: labels left out}.
// A name the editor did not touch is left out, so that the server keeps the one the Speaker has
// by then; one it cleared is stated as null.
export const firstSave = (body, base) => {
  const persons = { ...body.persons }
  const untouched = []
  for (const label of Object.keys(base)) {
    if (base[label] == null || !spokenIn(body.words, label)) continue
    if (persons[label] === base[label]) {
      delete persons[label]
      untouched.push(label)
    } else if (persons[label] == null) persons[label] = null
  }
  return { body: { ...body, persons }, untouched }
}

// `persons` with the names the server kept ({label: personId or null}), wherever they still are
// what `base` says, that is, unchanged by the editor.
export const adoptPersons = (persons, base, kept) => {
  const out = { ...persons }
  for (const [label, personId] of Object.entries(kept)) {
    if (personAt(persons, label) !== personAt(base, label)) continue
    if (personId == null) delete out[label]
    else out[label] = personId
  }
  return out
}

// The same for every doc of an editing session, so that undo doesn't take a kept name away.
export const adoptSession = (session, base, kept) => {
  const adopt = (doc) => ({ ...doc, persons: adoptPersons(doc.persons, base, kept) })
  return { ...session, doc: adopt(session.doc), history: session.history.map(adopt), future: session.future.map(adopt) }
}
