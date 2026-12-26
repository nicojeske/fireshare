import React from 'react'
import { ClipEnrichmentService } from '../../services'

// Speaker editing state for a Clip: Speakers, persons (reviewers only), what the user may do and the onSet
// handler for SpeakerControl. canReview: name Speakers and open the editor; canEdit: force a transcription re-run.
// `initial` is ctx.transcript.speakers.
export const useSpeakerEditing = (videoId, initial) => {
  const [speakers, setSpeakers] = React.useState(initial || [])
  const [persons, setPersons] = React.useState([])
  const [rights, setRights] = React.useState({ canReview: false, canEdit: false })
  const { canReview, canEdit } = rights
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)

  // A reloaded Clip Context (the editor closed) carries the Speakers as stored now.
  React.useEffect(() => {
    setSpeakers(initial || [])
  }, [initial])

  React.useEffect(() => {
    let live = true
    ClipEnrichmentService.status(videoId)
      .then((r) => live && setRights({ canReview: Boolean(r.data.can_review), canEdit: Boolean(r.data.can_edit) }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [videoId])

  React.useEffect(() => {
    if (!canReview) return undefined
    let live = true
    ClipEnrichmentService.speakers(videoId)
      .then((r) => {
        if (!live) return
        setPersons(r.data.persons)
        setSpeakers(r.data.speakers)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [videoId, canReview])

  const onSet = React.useCallback(
    async (label, personId) => {
      setBusy(true)
      setError(null)
      try {
        const view = (await ClipEnrichmentService.setSpeakerPerson(videoId, label, personId)).data
        setSpeakers((prev) => prev.map((s) => (s.label === label ? view : s)))
      } catch (err) {
        setError(err.response?.data?.error || 'Could not update the Speaker.')
      } finally {
        setBusy(false)
      }
    },
    [videoId],
  )

  return { speakers, persons, canReview, canEdit, busy, error, onSet }
}
