// Debounced autosave of a Correction. Every save is whole ({words, persons}); it says which
// Correction it extends (null starts one). One save is in flight at a time, so a save made
// after a Correction was started extends the id that start returned.
//
// send(body) -> Promise of the Correction's meta {id, ...}; it rejects with the axios error.
// The server refuses a save that extends a Correction that no longer exists (reverted, or
// replaced) with 409 {code: 'correction_reset'}: the saver stops and calls onReset().

export const RESET_CODE = 'correction_reset'

const refusalMessage = (err) => (err && err.response && err.response.data && err.response.data.error) || 'Could not save the correction.'

// status: idle | pending (an edit waits for the debounce) | saving | saved | error | reset
export const createAutosaver = ({ send, correctionId = null, delay = 1500, onChange = () => {}, onReset = () => {} }) => {
  let id = correctionId
  let waiting = null // newest body not yet sent
  let timer = null
  let inFlight = false
  let state = { status: 'idle', error: null, correctionId: id }
  let waiters = []

  const idle = () => !inFlight && !waiting
  const notify = () => {
    if (!idle()) return
    waiters.forEach((resolve) => resolve(state))
    waiters = []
  }

  const set = (patch) => {
    state = { ...state, ...patch, correctionId: id }
    onChange(state)
  }

  const fire = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (inFlight || !waiting || state.status === 'reset') return
    const body = { extends: id, ...waiting }
    waiting = null
    inFlight = true
    set({ status: 'saving', error: null })
    send(body).then(
      (meta) => {
        inFlight = false
        id = meta.id
        if (waiting) {
          set({ status: 'pending' })
          fire()
        } else set({ status: 'saved' })
        notify()
      },
      (err) => {
        inFlight = false
        if (err && err.response && err.response.status === 409 && err.response.data && err.response.data.code === RESET_CODE) {
          waiting = null
          set({ status: 'reset', error: refusalMessage(err) })
          onReset()
        } else set({ status: 'error', error: refusalMessage(err) })
        notify()
      },
    )
  }

  return {
    // An edit happened; `body` is the whole doc to save ({words, persons}).
    edit(body) {
      if (state.status === 'reset') return
      waiting = body
      if (timer) clearTimeout(timer)
      timer = setTimeout(fire, delay)
      if (!inFlight) set({ status: 'pending' })
    },
    // Send a waiting edit now (the editor is closing).
    flush() {
      fire()
    },
    // Resolves with the state once nothing is waiting or in flight (call flush() first).
    settled: () => (idle() ? Promise.resolve(state) : new Promise((resolve) => waiters.push(resolve))),
    state: () => state,
    // True while an edit is not yet stored.
    dirty: () => Boolean(waiting) || inFlight,
    dispose() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
