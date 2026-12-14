// Seek mapping and playhead state shared by every Clip Context tab (strip, Summaries, Transcript).
//
// Clip Context times are source seconds. A cropped Clip plays the cropped file, so the player's
// currentTime is trim-relative: playerTime = sourceSecond - start. See issue #56.
import React from 'react'

// {start, end} of a cropped Clip in source seconds (end null = to the end), null when untrimmed.
export const trimFromInfo = (info) =>
  info && info.has_crop ? { start: info.start_time ?? 0, end: info.end_time ?? null } : null

// Player time for a source second, or null when it is not seekable (non-number or outside the trim).
export const seekTarget = (t, trim) => {
  if (typeof t !== 'number' || !Number.isFinite(t)) return null
  if (!trim) return t
  if (t < trim.start || (trim.end != null && t > trim.end)) return null
  return t - trim.start
}

// Seek the player (VideoJSPlayer wrapper in `playerRef`) to a source second; false when not seekable.
export const seekPlayer = (playerRef, trim, t) => {
  const target = seekTarget(t, trim)
  const player = playerRef && playerRef.current
  if (target === null || !player || typeof player.seek !== 'function') return false
  player.seek(target)
  return true
}

// Player time -> source second (the playhead as a Clip Context time).
export const playheadToSource = (playerTime, trim) => playerTime + (trim ? trim.start : 0)

// Tiny external store for the player's current time; subscribers re-render alone, not the card.
export const createPlayhead = () => {
  let value = 0
  const subs = new Set()
  return {
    get: () => value,
    set: (v) => {
      if (v === value) return
      value = v
      subs.forEach((fn) => fn())
    },
    subscribe: (fn) => {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
}

const NOOP_PLAYHEAD = createPlayhead()
const ClipPlayerContext = React.createContext({ trim: null, playhead: NOOP_PLAYHEAD, seek: () => false, canSeek: () => false })

// Provide {trim, playhead, seek(t), canSeek(t)} to the Clip Context tabs. `playerRef.current` is the
// VideoJSPlayer wrapper from Watch (`seek(playerTime)`).
export const ClipPlayerProvider = ({ playerRef, playhead, trim, children }) => {
  const value = React.useMemo(
    () => ({
      trim,
      playhead,
      canSeek: (t) => seekTarget(t, trim) !== null,
      seek: (t) => seekPlayer(playerRef, trim, t),
    }),
    [playerRef, playhead, trim],
  )
  return <ClipPlayerContext.Provider value={value}>{children}</ClipPlayerContext.Provider>
}

// Seek helper for tabs: `const { seek, canSeek, trim } = useClipPlayer()`; `seek(sourceSecond)`
// returns false (and does nothing) when the time is outside the trim.
export const useClipPlayer = () => React.useContext(ClipPlayerContext)

// Current playhead as a Clip Context (source) second; re-renders only the calling component.
export const usePlayheadSource = () => {
  const { playhead, trim } = useClipPlayer()
  const player = React.useSyncExternalStore(playhead.subscribe, playhead.get)
  return playheadToSource(player, trim)
}
