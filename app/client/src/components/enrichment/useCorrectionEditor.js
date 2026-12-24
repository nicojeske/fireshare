import React from 'react'
import { ClipEnrichmentService } from '../../services'
import { createAutosaver, lostEditNotice, OUTDATED_CODE, outdatedNotice, RESET_CODE } from './correctionAutosave'
import { lostEdits } from './lostEdits'
import { REVIEW_STATE } from './clipContextFormat'
import { adoptPersons, adoptSession, canRedo, canUndo, firstSave, fromTranscript, isAddedInEditor, laughterOf, record, redo, saveRoute, startSession, suggestionsOf, toSave, trimSelfOverlaps, undo } from './correctionModel'

const AUTOSAVE_MS = 1500

const refusal = (message) => Object.assign(new Error(message), { refusal: message })

export const RESET_NOTICE = 'The correction was reset (reverted, or replaced by a forced re-run). The editor reloaded the current Transcript; your last edit was not saved.'

// Editor state for one Clip: loads its Clip Context and the Persons, keeps the session (doc +
// undo) and stores every edit. On a Clip with no Correction, naming Speakers goes through the
// Speaker route; the first word or Speaker-label edit starts a Correction, and from then on every
// edit autosaves as the whole Correction. A refusal because the Correction was reset, or because
// somebody else changed it since, reloads the Clip as a new session (no undo back over their
// version) and sets `notice`. A save that fails once the editor is gone is told through
// `lostEdits` instead, naming the Clip by `title`.
// A load that is answered after a newer one started is dropped.
// -> {ctx, doc, persons, suggestions, loadError, save: {status, error, correctionId}, notice,
//     dismissNotice(), apply(op), undo(), canUndo, redo(), canRedo,
//     flushAndSettle(): sends a waiting edit now, resolves with the saver's state once
//     everything is stored (or refused),
//     speakers (the Clip Context's Speakers), laughter (lane marks), isAddedInEditor(label),
//     review, reviewBusy, reviewError, setReviewed(on), revert()}
// Review actions (setReviewed, revert) store edits first and refuse, with `reviewError`, when an
// edit failed to save or the Correction was reset.
export const useCorrectionEditor = (videoId, title) => {
  const [ctx, setCtx] = React.useState(null)
  const [persons, setPersons] = React.useState([])
  const [loadError, setLoadError] = React.useState(null)
  const [session, setSession] = React.useState(null)
  const [save, setSave] = React.useState({ status: 'idle', error: null, correctionId: null })
  const [notice, setNotice] = React.useState(null)
  const [review, setReview] = React.useState(null)
  const [reviewBusy, setReviewBusy] = React.useState(false)
  const [reviewError, setReviewError] = React.useState(null)
  const sessionRef = React.useRef(null)
  const saverRef = React.useRef(null)
  const startedRef = React.useRef(false) // a Correction save was asked for since the last load
  const namesRef = React.useRef({ queue: Promise.resolve(), pending: 0 })
  const failedNames = React.useRef(new Set()) // Speaker labels whose name could not be stored
  const otherSaver = React.useRef(null) // somebody else whose save a name was written into
  const knownNames = React.useRef({}) // {label: personId} as this editor knows the server to have them
  const titleRef = React.useRef(title)
  titleRef.current = title
  const loadSeq = React.useRef(0)
  const alive = React.useRef(true)

  // The server reopens a reviewed/skipped Clip when an edit or a name is stored.
  const reopen = () =>
    setReview((r) => (r && (r.state === REVIEW_STATE.REVIEWED || r.state === REVIEW_STATE.SKIPPED) ? { ...r, state: REVIEW_STATE.AWAITING, by: null, automatic: false } : r))

  const tellLost = (failure) => lostEdits.post(lostEditNotice(titleRef.current, failure, otherSaver.current))

  const load = React.useCallback(() => {
    if (saverRef.current) saverRef.current.dispose()
    const seq = ++loadSeq.current
    const current = () => alive.current && seq === loadSeq.current
    ClipEnrichmentService.speakers(videoId)
      .then((r) => current() && setPersons(r.data.persons || []))
      .catch(() => {})
    ClipEnrichmentService.context(videoId)
      .then((r) => {
        if (!current()) return
        const c = r.data
        startedRef.current = false
        failedNames.current.clear()
        otherSaver.current = null
        const s = startSession(trimSelfOverlaps(fromTranscript(c.transcript, seq)))
        const correction = (c.transcript && c.transcript.correction) || null
        const correctionId = correction ? correction.id : null
        sessionRef.current = s
        knownNames.current = { ...s.doc.persons }
        // The save that starts the Correction: names the editor didn't touch are the server's to
        // keep, and the editor takes over what it kept, so that its later saves don't undo that.
        const start = async (body) => {
          const first = firstSave(body, knownNames.current)
          const stored = (await ClipEnrichmentService.saveCorrection(videoId, first.body)).data
          const kept = { ...Object.fromEntries(first.untouched.map((label) => [label, null])), ...stored.kept_persons }
          const known = knownNames.current
          knownNames.current = adoptPersons(known, known, kept)
          saver.amend((waiting) => ({ ...waiting, persons: adoptPersons(waiting.persons, known, kept) }))
          if (current()) {
            sessionRef.current = adoptSession(sessionRef.current, known, kept)
            setSession(sessionRef.current)
          }
          return stored
        }
        const saver = createAutosaver({
          // Names still on their way go first: one arriving after this save started a Correction
          // would be written into it, and make our own next save outdated.
          send: (body) =>
            namesRef.current.queue.then(async () =>
              body.extends === null ? start(body) : (await ClipEnrichmentService.saveCorrection(videoId, body)).data,
            ),
          correction,
          delay: AUTOSAVE_MS,
          onChange: (st) => {
            if (!current()) {
              if (st.status === 'error') tellLost({ error: st.error })
              return
            }
            setSave({ status: st.status, error: st.error, correctionId: st.correctionId })
            if (st.status === 'saved') reopen()
          },
          onReset: () => {
            if (!current()) return tellLost({ code: RESET_CODE })
            setNotice(RESET_NOTICE)
            load()
          },
          onOutdated: (theirs) => {
            if (!current()) return tellLost({ ...theirs, code: OUTDATED_CODE })
            setNotice(outdatedNotice(theirs, otherSaver.current))
            load()
          },
        })
        saverRef.current = saver
        setCtx(c)
        setReview(c.review || null)
        setSession(s)
        setSave({ status: 'idle', error: null, correctionId })
      })
      .catch((err) => current() && setLoadError(err.response?.data?.error || 'Could not load the Transcript.'))
  }, [videoId])

  React.useEffect(() => {
    alive.current = true
    load()
    return () => {
      alive.current = false
      if (saverRef.current) saverRef.current.flush()
    }
  }, [load])

  // Leaving the page with an edit not yet stored asks first.
  React.useEffect(() => {
    const onUnload = (e) => {
      if (namesRef.current.pending || (saverRef.current && saverRef.current.dirty())) {
        if (saverRef.current) saverRef.current.flush()
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [])

  // Names-only edits, one PUT per Speaker, in order.
  const sendNames = (names) => {
    const n = namesRef.current
    for (const [label, personId] of Object.entries(names)) {
      n.pending += 1
      setSave((s) => ({ ...s, status: 'saving', error: null }))
      n.queue = n.queue
        .then(() => ClipEnrichmentService.setSpeakerPerson(videoId, label, personId))
        .then(
          (res) => {
            n.pending -= 1
            // The first one stays: a later name is written over our own.
            otherSaver.current = otherSaver.current || res.data.previous_saved_by
            knownNames.current = { ...knownNames.current, [label]: personId }
            failedNames.current.delete(label)
            if (!alive.current) return
            reopen()
            if (!n.pending) setSave((s) => (s.status === 'error' ? s : { ...s, status: 'saved' }))
          },
          (err) => {
            n.pending -= 1
            failedNames.current.add(label)
            const error = err.response?.data?.error || 'Could not name the Speaker.'
            if (!alive.current) return tellLost({ error })
            setSave((s) => ({ ...s, status: 'error', error }))
          },
        )
    }
  }

  const commit = (next, prevDoc) => {
    sessionRef.current = next
    setSession(next)
    const saver = saverRef.current
    const route = saveRoute(prevDoc, next.doc, startedRef.current || Boolean(saver.state().correctionId))
    if (route.via === 'speakers') return sendNames(route.names)
    startedRef.current = true
    saver.edit(toSave(next.doc))
  }

  // apply(op, mergeKey?): op(doc) -> next doc, run on the latest doc; recorded for undo and
  // autosaved. Edits with the same mergeKey within ~1 s share one undo step.
  const apply = React.useCallback((op, mergeKey) => {
    const s = sessionRef.current
    if (!s) return
    const next = record(s, op(s.doc), mergeKey ? { key: mergeKey, at: Date.now() } : undefined)
    if (next !== s) commit(next, s.doc)
  }, [])

  const undoLast = React.useCallback(() => {
    const s = sessionRef.current
    if (s && canUndo(s)) commit(undo(s), s.doc)
  }, [])

  const redoLast = React.useCallback(() => {
    const s = sessionRef.current
    if (s && canRedo(s)) commit(redo(s), s.doc)
  }, [])

  // Send a waiting edit now; resolves once it is stored (or refused).
  const flushAndSettle = React.useCallback(() => {
    const saver = saverRef.current
    const names = namesRef.current.queue
    if (!saver) return names
    saver.flush()
    return Promise.all([saver.settled(), names]).then(([st]) => st)
  }, [])

  const suggestions = React.useMemo(() => suggestionsOf(ctx && ctx.transcript), [ctx])
  const speakers = React.useMemo(() => (ctx && ctx.transcript && ctx.transcript.speakers) || [], [ctx])
  const laughter = React.useMemo(() => laughterOf(ctx), [ctx])
  const addedInEditor = React.useCallback((label) => isAddedInEditor(speakers, label), [speakers])

  // Review actions: each resolves the server's new `review` section. Edits are stored first.
  const reviewAction = React.useCallback(
    async (call, { requireStored = true } = {}) => {
      setReviewBusy(true)
      setReviewError(null)
      try {
        const saver = saverRef.current
        if (saver) {
          saver.flush()
          const st = await saver.settled()
          if (st.status === 'outdated') throw refusal('This clip was changed since you loaded it; the editor loaded the current version. Check it first.')
          if (requireStored && st.status === 'error') throw refusal(`Your last edit was not saved (${st.error}). Redo it before changing the Review state.`)
          if (requireStored && st.status === 'reset') throw refusal('The correction was reset; the editor reloaded the Transcript. Check it before changing the Review state.')
        }
        await namesRef.current.queue
        if (requireStored && failedNames.current.size) throw refusal('A Speaker name was not saved. Name the Speaker again before changing the Review state.')
        await call()
        return true
      } catch (err) {
        if (alive.current) setReviewError(err.refusal || err.response?.data?.error || 'The Review state could not be changed.')
        return false
      } finally {
        if (alive.current) setReviewBusy(false)
      }
    },
    [],
  )
  const setReviewed = React.useCallback(
    (on) =>
      reviewAction(async () => {
        const r = await (on ? ClipEnrichmentService.markReviewed(videoId) : ClipEnrichmentService.unmarkReviewed(videoId))
        if (alive.current) setReview(r.data)
      }),
    [reviewAction, videoId],
  )
  // Revert to Scribe: delete the Correction, then reload Scribe's Transcript (and Review state).
  const revert = React.useCallback(
    () =>
      // The Correction is discarded, so an edit that failed to save does not matter.
      reviewAction(
        async () => {
          try {
            await ClipEnrichmentService.revertCorrection(videoId, saverRef.current.base())
          } catch (err) {
            const theirs = err.response?.status === 409 ? err.response.data : null
            if (theirs?.code !== OUTDATED_CODE) throw err
            if (alive.current) setNotice(outdatedNotice(theirs, otherSaver.current, 'nothing was reverted'))
          }
          if (alive.current) load()
        },
        { requireStored: false },
      ),
    [reviewAction, videoId, load],
  )

  return {
    ctx,
    review,
    reviewBusy,
    reviewError,
    setReviewed,
    revert,
    doc: session ? session.doc : null,
    persons,
    suggestions,
    loadError,
    save,
    notice,
    dismissNotice: () => setNotice(null),
    apply,
    undo: undoLast,
    canUndo: Boolean(session && canUndo(session)),
    redo: redoLast,
    canRedo: Boolean(session && canRedo(session)),
    flushAndSettle,
    speakers,
    laughter,
    isAddedInEditor: addedInEditor,
  }
}
