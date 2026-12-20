import React from 'react'
import { seekTarget } from './clipSeek'

// Playing exactly [a, b] (source seconds) once: seek to a, play, pause at b. The user pausing or
// seeking cancels the automatic pause. `rootRef` is an element around the <video>: the video's events
// are heard on it (capture), so the <video> may mount after the editor does.
// -> audition(a, b); a span outside the trim calls onOutside() instead.
export const useAudition = ({ rootRef, videoRef, playhead, toSource, trim, onOutside }) => {
  const auditionRef = React.useRef(null) // {end, ownSeek}: ownSeek is true until our own seek's event arrives
  const audition = React.useCallback(
    (a, b) => {
      const target = seekTarget(a, trim)
      const v = videoRef.current
      if (!v) return
      if (target === null) {
        onOutside()
        return
      }
      auditionRef.current = { end: b, ownSeek: true }
      v.currentTime = target
      playhead.set(target)
      v.play().catch(() => {})
    },
    [trim, playhead, videoRef, onOutside],
  )
  React.useEffect(() => {
    const unsub = playhead.subscribe(() => {
      const au = auditionRef.current
      const v = videoRef.current
      if (au && v && toSource(playhead.get()) >= au.end) {
        auditionRef.current = null
        v.pause()
      }
    })
    const root = rootRef.current
    const fromVideo = (e) => e.target === videoRef.current
    const cancel = (e) => {
      if (fromVideo(e)) auditionRef.current = null
    }
    // Our own seek raises one 'seeking'; any other one is the user's and cancels.
    const onSeeking = (e) => {
      const au = auditionRef.current
      if (!au || !fromVideo(e)) return
      if (au.ownSeek) au.ownSeek = false
      else auditionRef.current = null
    }
    root.addEventListener('pause', cancel, true)
    root.addEventListener('seeking', onSeeking, true)
    return () => {
      unsub()
      root.removeEventListener('pause', cancel, true)
      root.removeEventListener('seeking', onSeeking, true)
    }
  }, [rootRef, videoRef, playhead, toSource])
  return audition
}
