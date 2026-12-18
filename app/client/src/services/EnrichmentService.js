import Api from './Api'

const service = {
  status() {
    return Api().get('/api/admin/enrichment')
  },
  // Hold gemini until a clip is reviewed (admin setting, on by default)
  setHoldGemini(value) {
    return Api().put('/api/admin/enrichment/settings', { hold_gemini_until_reviewed: value })
  },
  backfill() {
    return Api().post('/api/admin/enrichment/backfill')
  },
  retryFailed(step) {
    return Api().post('/api/admin/enrichment/retry-failed', { step })
  },
  // videoIds omitted = every stale clip of the step
  rerun(step, videoIds) {
    return Api().post('/api/admin/enrichment/rerun', { step, ...(videoIds ? { video_ids: videoIds } : {}) })
  },
}

export default service
