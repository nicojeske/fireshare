// Debounced autosave of a Correction. Every save is whole ({words, persons}); it says which
// Correction it extends and at which revision (null and null start one). One save is in flight
// at a time, so the next save is based on what the last one returned.
//
// `correction` is the {id, revision} the editor loaded, or null.
// send(body) -> Promise of the Correction's meta {id, revision, ...}; it rejects with the axios
// error. Two refusals (409) stop the saver for good, dropping a waiting edit:
//   correction_reset      the Correction no longer exists (reverted, or replaced) -> onReset()
//   correction_outdated   somebody stored something since -> onOutdated({saved_by, saved_at, ...})
import { personName, whenText } from './clipContextFormat'

export const RESET_CODE = 'correction_reset'
export const OUTDATED_CODE = 'correction_outdated'

// What the editor says after an outdated refusal, from the refusal's body.
export const outdatedNotice = ({ saved_by, saved_at }) => {
  const at = whenText(saved_at)
  return `${personName(saved_by) || 'Someone'} changed this clip${at ? ` (${at})` : ''}. The editor loaded that version; your last edit was not saved.`
}

const refusalMessage = (err) => (err && err.response && err.response.data && err.response.data.error) || 'Could not save the correction.'

// status: idle | pending (an edit waits for the debounce) | saving | saved | error | reset | outdated
export const createAutosaver = ({ send, correction = null, delay = 1500, onChange = () => {}, onReset = () => {}, onOutdated = () => {} }) => {
  let id = correction ? correction.id : null
  let revision = correction ? correction.revision : null
  let waiting = null // newest body not yet sent
  let timer = null
  let inFlight = false
  let state = { status: 'idle', error: null, correctionId: id }
  let waiters = []

  const stopped = () => state.status === 'reset' || state.status === 'outdated'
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
    if (inFlight || !waiting || stopped()) return
    const body = { extends: id, revision, ...waiting }
    waiting = null
    inFlight = true
    set({ status: 'saving', error: null })
    send(body).then(
      (meta) => {
        inFlight = false
        id = meta.id
        revision = meta.revision
        if (waiting) {
          set({ status: 'pending' })
          fire()
        } else set({ status: 'saved' })
        notify()
      },
      (err) => {
        inFlight = false
        const data = (err && err.response && err.response.status === 409 && err.response.data) || {}
        if (data.code === RESET_CODE) {
          waiting = null
          set({ status: 'reset', error: refusalMessage(err) })
          onReset()
        } else if (data.code === OUTDATED_CODE) {
          waiting = null
          set({ status: 'outdated', error: refusalMessage(err) })
          onOutdated(data)
        } else set({ status: 'error', error: refusalMessage(err) })
        notify()
      },
    )
  }

  return {
    // An edit happened; `body` is the whole doc to save ({words, persons}).
    edit(body) {
      if (stopped()) return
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
