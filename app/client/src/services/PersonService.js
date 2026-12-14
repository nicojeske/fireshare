import Api from './Api'

// Persons: person tags, optionally linked to the Fireshare User of that Person. Admin only.
const service = {
  list() {
    return Api().get('/api/admin/persons')
  },
  // Marks the tag as a person tag and sets its User link (userId null = unlinked).
  set(tagId, userId = null) {
    return Api().put(`/api/admin/persons/${tagId}`, { user_id: userId })
  },
  unmark(tagId) {
    return Api().delete(`/api/admin/persons/${tagId}`)
  },
}

export default service
