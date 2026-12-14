import Api from './Api'

const service = {
  get() {
    return Api().get('/api/admin/group-lore')
  },
  // terms: one Lore Term per line
  save(note, terms) {
    return Api().put('/api/admin/group-lore', { note, terms })
  },
}

export default service
