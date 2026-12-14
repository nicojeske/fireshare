import Api from './Api'

// Read-only API tokens for the library read API (admin only).
const service = {
  list() {
    return Api().get('/api/admin/api-tokens')
  },
  create(name) {
    return Api().post('/api/admin/api-tokens', { name })
  },
  revoke(id) {
    return Api().delete(`/api/admin/api-tokens/${id}`)
  },
}

export default service
