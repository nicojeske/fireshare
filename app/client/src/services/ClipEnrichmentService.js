import Api from './Api'

// Enrichment of one Clip, for the clip page (session auth).
const service = {
  // {status: not_enriched | in_progress | done | failed, can_edit}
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
}

export default service
