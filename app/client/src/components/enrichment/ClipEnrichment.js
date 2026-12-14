import React from 'react'
import { Box, Button, Chip, Menu, MenuItem, Typography } from '@mui/material'
import { ClipEnrichmentService } from '../../services'

const POLL_MS = 10000

const STATUS = {
  not_enriched: { label: 'Not enriched', color: 'default' },
  in_progress: { label: 'Enrichment in progress', color: 'info' },
  done: { label: 'Enriched', color: 'success' },
  failed: { label: 'Enrichment failed', color: 'error' },
}

const describe = (s) => {
  if (s.status === 'confirmed') return s.name
  if (s.status === 'suggested') return `${s.name}? (${Math.round(s.score * 100)}%)`
  return 'Anonymous'
}

const SpeakerRow = ({ speaker, persons, canEdit, busy, onSet }) => {
  const [anchor, setAnchor] = React.useState(null)
  return (
    <Box
      sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}
      data-testid={`speaker-${speaker.label}`}
    >
      <Typography sx={{ fontSize: 13, color: '#FFFFFF80', minWidth: 80 }}>{speaker.label}</Typography>
      <Typography sx={{ fontSize: 14, color: '#FFFFFFB3', minWidth: 110 }}>{describe(speaker)}</Typography>
      {canEdit && (
        <>
          {speaker.status === 'suggested' && (
            <Button size="small" disabled={busy} onClick={() => onSet(speaker.label, speaker.person_id)}>
              Confirm
            </Button>
          )}
          <Button size="small" color="inherit" disabled={busy} onClick={(e) => setAnchor(e.currentTarget)}>
            Change
          </Button>
          <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
            {persons.map((p) => (
              <MenuItem
                key={p.id}
                onClick={() => {
                  setAnchor(null)
                  onSet(speaker.label, p.id)
                }}
              >
                {p.name}
              </MenuItem>
            ))}
          </Menu>
          {speaker.status === 'confirmed' && (
            <Button size="small" color="inherit" disabled={busy} onClick={() => onSet(speaker.label, null)}>
              Clear
            </Button>
          )}
        </>
      )}
    </Box>
  )
}

// Enrichment status of a Clip plus the Speaker control. Speakers show only once Enrichment
// produced some; editing needs the server's can_edit.
const ClipEnrichment = ({ videoId }) => {
  const [info, setInfo] = React.useState(null)
  const [speakers, setSpeakers] = React.useState([])
  const [persons, setPersons] = React.useState([])
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)

  const load = React.useCallback(async () => {
    try {
      const status = (await ClipEnrichmentService.status(videoId)).data
      setInfo(status)
      if (status.status !== 'not_enriched') {
        const sp = (await ClipEnrichmentService.speakers(videoId)).data
        setSpeakers(sp.speakers)
        setPersons(sp.persons)
      } else {
        setSpeakers([])
      }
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

  const onSet = async (label, personId) => {
    setBusy(true)
    setError(null)
    try {
      const view = (await ClipEnrichmentService.setSpeakerPerson(videoId, label, personId)).data
      setSpeakers((prev) => prev.map((s) => (s.label === label ? view : s)))
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update the Speaker.')
    } finally {
      setBusy(false)
    }
  }

  if (!info) return null
  const chip = STATUS[info.status] || STATUS.not_enriched

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Box>
        <Chip size="small" label={chip.label} color={chip.color} variant="outlined" data-testid="enrichment-status" />
      </Box>
      {speakers.length > 0 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }} data-testid="speaker-control">
          <Typography sx={{ fontSize: 13, color: '#FFFFFF80' }}>Speakers</Typography>
          {speakers.map((s) => (
            <SpeakerRow key={s.label} speaker={s} persons={persons} canEdit={info.can_edit} busy={busy} onSet={onSet} />
          ))}
          {error && (
            <Typography variant="caption" color="error">
              {error}
            </Typography>
          )}
        </Box>
      )}
    </Box>
  )
}

export default ClipEnrichment
