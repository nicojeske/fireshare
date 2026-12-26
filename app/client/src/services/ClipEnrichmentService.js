import Api from './Api'
import { getUrl } from '../common/utils'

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
  // Forced transcription re-run (edit rights, session only): deletes the Correction, awaits review again,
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
  // Say that this account has the Clip open for review (repeat every 30 s) -> {reported, reviewing: [user]},
  // the others reviewing it now. With onlyIfFree nothing is reported when there are any. Gives up
  // early: opening the Clip waits for the first answer.
  reportReviewing(videoId, onlyIfFree) {
    return Api().put(`/api/clips/${videoId}/reviewing`, { only_if_free: onlyIfFree }, { timeout: 5000 })
  },
  // The account left the Clip. A keepalive fetch, so that it also arrives while the page goes away.
  leaveReviewing(videoId) {
    return fetch(`${getUrl()}/api/clips/${videoId}/reviewing`, { method: 'DELETE', credentials: 'include', keepalive: true })
  },
  // The review page's list: [{video_id, title, game, duration, uploader, own, held_at, saved_by, saved_at, reviewing}]
  // of the Clips awaiting review that the user may review, longest waiting first.
  awaitingReview() {
    return Api().get('/api/clips/awaiting-review')
  },
  // Skip review (admin) -> the review section.
  skipReview(videoId) {
    return Api().put(`/api/clips/${videoId}/skipped`)
  },
  // Revert to the automatic Transcript: delete the Correction (204, idempotent). The server also clears the reviewed mark.
  // `base` {id, revision}: what the editor shows. 409 {code: 'correction_outdated', ...} when the
  // Correction has changed since.
  revertCorrection(videoId, base) {
    return Api().delete(`/api/clips/${videoId}/correction`, { params: { extends: base.id, revision: base.revision } })
  },
}

export default service
