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

// Who changed the Clip, from an outdated refusal's body: {name, when}, or null when the last save
// was the signed-in account's own (`by_you`) and nobody else is known. A notice never names the
// person it is shown to. `other`: somebody else who is known to have changed it since it was loaded.
const changedBy = ({ saved_by, saved_at, by_you }, other) => {
  if (!by_you) {
    const at = whenText(saved_at)
    return { name: personName(saved_by) || 'Someone', when: at ? ` (${at})` : '' }
  }
  return other ? { name: personName(other), when: ' since you loaded it' } : null
}

// What the editor says after an outdated refusal.
export const outdatedNotice = (theirs, other, outcome = 'your last edit was not saved') => {
  const who = changedBy(theirs, other)
  const what = who ? `${who.name} changed this clip${who.when}` : 'This clip was changed since you loaded it'
  return `${what}. The editor loaded ${theirs.by_you ? 'the current' : 'that'} version; ${outcome}.`
}

// What the app says when a save of the Clip `title` fails after its editor is gone. `failure` is a
// refusal's body, or {error} for any other failure.
export const lostEditNotice = (title, failure, other) => {
  let why = failure.error
  if (failure.code === RESET_CODE) why = 'its correction was reset.'
  if (failure.code === OUTDATED_CODE) {
    const who = changedBy(failure, other)
    why = who ? `${who.name} changed the clip${who.when}.` : 'the clip was changed since you loaded it.'
  }
  return `Your last edit to "${title}" was not saved: ${why}`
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
    // The {id, revision} the next save or a revert is based on; both null for no Correction.
    base: () => ({ id, revision }),
    // Change the body of an edit that still waits.
    amend(change) {
      if (waiting) waiting = change(waiting)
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
