import { personName } from '../enrichment/clipContextFormat'

// Who is reviewing a Clip now. Pure: the calls to the server are passed in.

export const REVIEWING_COLOUR = '#4FC3F7' // who is reviewing, wherever it is shown

// "Tim is reviewing", "Tim and Ana are reviewing"; null when nobody is.
export const reviewingText = (users) => {
  const names = (users || []).map(personName).filter(Boolean)
  if (!names.length) return null
  if (names.length === 1) return `${names[0]} is reviewing`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are reviewing`
}

const RENEW_MS = 30000 // the server counts a report for 2 minutes

// Reports one Clip as open for review, from start() to stop().
// report(onlyIfFree) -> Promise of {reported, reviewing: [user]}; leave() -> Promise.
// onChange({status, others}): `checking` until the first answer; `taken` when someone else has the
// Clip open, with nothing reported until openAnyway(); `open` from then on, `others` following every
// renewal. A report that fails never holds up the Clip: it counts as `open` and is tried again at the
// next renewal.
export const createReviewing = ({ report, leave, onChange }) => {
  let state = { status: 'checking', others: [] }
  let timer = null
  let stopped = false
  let mayBeReported = false // also after a failure: the server may have stored the report
  let last = Promise.resolve()

  const set = (patch) => {
    if (stopped) return
    state = { ...state, ...patch }
    onChange(state)
  }

  const send = (onlyIfFree) => {
    last = report(onlyIfFree).then(
      (answer) => {
        if (answer.reported) mayBeReported = true
        set({ status: answer.reported ? 'open' : 'taken', others: answer.reviewing })
      },
      () => {
        mayBeReported = true
        set({ status: 'open' })
      },
    )
    return last
  }
  const renew = () => {
    timer = setInterval(() => send(false), RENEW_MS)
  }

  return {
    start() {
      send(true).then(() => {
        if (!stopped && state.status === 'open') renew()
      })
    },
    openAnyway() {
      set({ status: 'open' })
      send(false)
      renew()
    },
    // The Clip was closed: withdraw the report once one still on its way has arrived.
    stop() {
      stopped = true
      clearInterval(timer)
      last.then(() => {
        if (mayBeReported) leave().catch(() => {})
      })
    },
    // The page is going away: nothing can be waited for.
    leaveNow() {
      if (mayBeReported) leave().catch(() => {})
    },
  }
}
