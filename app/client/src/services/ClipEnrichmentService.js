import Api from './Api'

// Enrichment of one Clip, for the clip page (session auth).
const service = {
  // {status: not_enriched | in_progress | done | failed, can_edit, can_review}
  status(videoId) {
    return Api().get(`/api/clips/${videoId}/enrichment`)
  },
  // {speakers: [{label, name, person_id, status: confirmed | suggested | anonymous, score}], persons: [{id, name}]}
  speakers(videoId) {
    return Api().get(`/api/clips/${videoId}/speakers`)
  },
  // Member read path: the whole Clip Context {clip, transcript, visual, audio_cues, steps, hints}.
  context(videoId) {
    return Api().get(`/api/clips/${videoId}/context`)
  },
  // personId null clears the Speaker's Person.
  setSpeakerPerson(videoId, label, personId) {
    return Api().put(`/api/clips/${videoId}/speakers/${encodeURIComponent(label)}`, { person_id: personId })
  },
  // Save the whole Correction: body {extends: correctionId | null, revision: int | null, words, persons}
  // -> {id, revision, created_at, saved_by, saved_at}. 409 {code: 'correction_reset'} when `extends` is
  // gone, 409 {code: 'correction_outdated', saved_by, saved_at, ...} when `revision` is not the current one.
  saveCorrection(videoId, body) {
    return Api().put(`/api/clips/${videoId}/correction`, body)
  },
  // Forced Scribe re-run (edit rights, session only): deletes the Correction, awaits review again,
  // re-runs scribe and what depends on it -> {count}.
  forceScribeRerun(videoId) {
    return Api().post(`/api/clips/${videoId}/scribe/force-rerun`)
  },
  // Mark the Clip reviewed / reopen it -> the Clip Context `review` section.
  markReviewed(videoId) {
    return Api().put(`/api/clips/${videoId}/reviewed`)
  },
  unmarkReviewed(videoId) {
    return Api().delete(`/api/clips/${videoId}/reviewed`)
  },
  // The review page's list: [{video_id, title, game, duration, uploader, held_at, saved_by, saved_at}]
  // of the Clips awaiting review that the user may review, longest waiting first.
  awaitingReview() {
    return Api().get('/api/clips/awaiting-review')
  },
  // Skip review (admin) -> the review section.
  skipReview(videoId) {
    return Api().put(`/api/clips/${videoId}/skipped`)
  },
  // Revert to Scribe: delete the Correction (204, idempotent). The server also clears the reviewed mark.
  revertCorrection(videoId) {
    return Api().delete(`/api/clips/${videoId}/correction`)
  },
}

export default service
