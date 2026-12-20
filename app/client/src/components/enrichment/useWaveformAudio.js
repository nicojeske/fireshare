import React from 'react'
import { getUrl } from '../../common/utils'
import { isSilent } from './laneView'

const TIMEOUT_MS = 180000 // the first request makes the extract, which takes a while on a long Clip
const DECODE_RATE = 22050 // the extract's own rate: decoding at it avoids a resample

// Fetches the uncut original's audio extract once and decodes it to mono samples (source seconds
// from 0). status: 'loading' | 'ready' | 'silent' (no audio track) | 'error'. A failure never
// throws into the editor: it only sets status 'error'.
export const useWaveformAudio = (videoId) => {
  const [state, setState] = React.useState({ status: 'loading', samples: null, sampleRate: DECODE_RATE })

  React.useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    setState({ status: 'loading', samples: null, sampleRate: DECODE_RATE })
    ;(async () => {
      try {
        const res = await fetch(`${getUrl()}/api/video/audio?id=${encodeURIComponent(videoId)}`, {
          credentials: 'include',
          signal: controller.signal,
        })
        if (!res.ok) throw new Error(`audio ${res.status}`)
        const bytes = await res.arrayBuffer()
        const ctx = new OfflineAudioContext(1, 1, DECODE_RATE)
        const buffer = await ctx.decodeAudioData(bytes)
        const samples = buffer.getChannelData(0)
        if (!controller.signal.aborted)
          setState({ status: isSilent(samples) ? 'silent' : 'ready', samples, sampleRate: buffer.sampleRate })
      } catch (e) {
        if (!controller.signal.aborted) setState({ status: 'error', samples: null, sampleRate: DECODE_RATE })
      } finally {
        clearTimeout(timer)
      }
    })()
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [videoId])

  return state
}
