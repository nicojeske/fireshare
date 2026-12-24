import React from 'react'
import { ClipEnrichmentService } from '../../services'
import { createReviewing } from './reviewing'

const CHECKING = { status: 'checking', others: [] }

// Reports the Clip as being reviewed while `open`. -> {status: checking | taken | open, others,
// openAnyway()}; see createReviewing.
export const useReviewing = (videoId, open) => {
  const [state, setState] = React.useState(CHECKING)
  const current = React.useRef(null)

  React.useEffect(() => {
    if (!open) return undefined
    const reviewing = createReviewing({
      report: (onlyIfFree) => ClipEnrichmentService.reportReviewing(videoId, onlyIfFree).then((r) => r.data),
      leave: () => ClipEnrichmentService.leaveReviewing(videoId),
      onChange: setState,
    })
    current.current = reviewing
    reviewing.start()
    window.addEventListener('pagehide', reviewing.leaveNow)
    return () => {
      window.removeEventListener('pagehide', reviewing.leaveNow)
      reviewing.stop()
      setState((s) => ({ ...s, status: 'checking' })) // `others` stays while the question fades out
    }
  }, [videoId, open])

  const openAnyway = React.useCallback(() => current.current.openAnyway(), [])
  return { ...state, openAnyway }
}
