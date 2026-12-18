import React from 'react'
import { ClipEnrichmentService } from '../../services'
import { createAutosaver } from './correctionAutosave'
import { canUndo, fromTranscript, record, startSession, toSave, undo } from './correctionModel'

const AUTOSAVE_MS = 1500

export const RESET_NOTICE = 'The correction was reset (reverted, or replaced by a forced re-run). The editor reloaded the current Transcript; your last edit was not saved.'

// Editor state for one Clip: loads its Clip Context, keeps the session (doc + undo) and
// autosaves every edit as a whole Correction. A reset refusal reloads the Clip and sets `notice`.
// -> {ctx, doc, loadError, save: {status, error, correctionId}, notice, apply(op), undo(), canUndo, close()}
export const useCorrectionEditor = (videoId) => {
  const [ctx, setCtx] = React.useState(null)
  const [loadError, setLoadError] = React.useState(null)
  const [session, setSession] = React.useState(null)
  const [save, setSave] = React.useState({ status: 'idle', error: null, correctionId: null })
  const [notice, setNotice] = React.useState(null)
  const [review, setReview] = React.useState(null)
  const [reviewBusy, setReviewBusy] = React.useState(false)
  const [reviewError, setReviewError] = React.useState(null)
  const sessionRef = React.useRef(null)
  const saverRef = React.useRef(null)
  const alive = React.useRef(true)

  const load = React.useCallback(() => {
    if (saverRef.current) saverRef.current.dispose()
    ClipEnrichmentService.context(videoId)
      .then((r) => {
        if (!alive.current) return
        const c = r.data
        const s = startSession(fromTranscript(c.transcript))
        const correctionId = (c.transcript && c.transcript.correction && c.transcript.correction.id) || null
        sessionRef.current = s
        saverRef.current = createAutosaver({
          send: (body) => ClipEnrichmentService.saveCorrection(videoId, body).then((res) => res.data),
          correctionId,
          delay: AUTOSAVE_MS,
          onChange: (st) => {
            if (!alive.current) return
            setSave({ status: st.status, error: st.error, correctionId: st.correctionId })
            // The server reopens a reviewed/skipped Clip when an edit is stored.
            if (st.status === 'saved') setReview((r) => (r && (r.state === 'reviewed' || r.state === 'skipped') ? { ...r, state: 'awaiting_review', by: null, automatic: false } : r))
          },
          onReset: () => {
            if (!alive.current) return
            setNotice(RESET_NOTICE)
            load()
          },
        })
        setCtx(c)
        setReview(c.review || null)
        setSession(s)
        setSave({ status: 'idle', error: null, correctionId })
      })
      .catch((err) => alive.current && setLoadError(err.response?.data?.error || 'Could not load the Transcript.'))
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
      if (saverRef.current && saverRef.current.dirty()) {
        saverRef.current.flush()
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [])

  const commit = (next) => {
    sessionRef.current = next
    setSession(next)
    saverRef.current.edit(toSave(next.doc))
  }

  // apply(op): op(doc) -> next doc, run on the latest doc; recorded for undo and autosaved.
  const apply = React.useCallback((op) => {
    const s = sessionRef.current
    if (!s) return
    const next = record(s, op(s.doc))
    if (next !== s) commit(next)
  }, [])

  const undoLast = React.useCallback(() => {
    const s = sessionRef.current
    if (s && canUndo(s)) commit(undo(s))
  }, [])

  // Send a waiting edit now; resolves once it is stored (or refused).
  const close = React.useCallback(() => {
    const saver = saverRef.current
    if (!saver) return Promise.resolve()
    saver.flush()
    return saver.settled()
  }, [])

  // Review actions: each resolves the server's new `review` section. Edits are stored first.
  const reviewAction = React.useCallback(
    async (call) => {
      setReviewBusy(true)
      setReviewError(null)
      try {
        const saver = saverRef.current
        if (saver) {
          saver.flush()
          await saver.settled()
        }
        await call()
        return true
      } catch (err) {
        if (alive.current) setReviewError(err.response?.data?.error || 'The Review state could not be changed.')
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
      reviewAction(async () => {
        await ClipEnrichmentService.revertCorrection(videoId)
        if (alive.current) load()
      }),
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
    loadError,
    save,
    notice,
    dismissNotice: () => setNotice(null),
    apply,
    undo: undoLast,
    canUndo: Boolean(session && canUndo(session)),
    close,
  }
}
