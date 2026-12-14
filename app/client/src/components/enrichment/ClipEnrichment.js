import React from 'react'
import { Box, Chip } from '@mui/material'
import { ClipEnrichmentService } from '../../services'

const POLL_MS = 10000

const STATUS = {
  not_enriched: { label: 'Not enriched', color: 'default' },
  in_progress: { label: 'Enrichment in progress', color: 'info' },
  done: { label: 'Enriched', color: 'success' },
  failed: { label: 'Enrichment failed', color: 'error' },
}

// Enrichment status chip of a Clip. Speakers are named in the Clip Context card's Details tab.
const ClipEnrichment = ({ videoId }) => {
  const [info, setInfo] = React.useState(null)

  const load = React.useCallback(async () => {
    try {
      setInfo((await ClipEnrichmentService.status(videoId)).data)
    } catch (err) {
      setInfo(null)
    }
  }, [videoId])

  React.useEffect(() => {
    load()
  }, [load])

  const inProgress = info?.status === 'in_progress'
  React.useEffect(() => {
    if (!inProgress) return undefined
    const t = setInterval(load, POLL_MS)
    return () => clearInterval(t)
  }, [inProgress, load])

  if (!info) return null
  const chip = STATUS[info.status] || STATUS.not_enriched

  return (
    <Box>
      <Chip size="small" label={chip.label} color={chip.color} variant="outlined" data-testid="enrichment-status" />
    </Box>
  )
}

export default ClipEnrichment
