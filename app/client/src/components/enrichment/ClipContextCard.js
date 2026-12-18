import React from 'react'
import { Box, Button, Chip, Collapse, IconButton, Tab, Tabs, Typography } from '@mui/material'
import EditNoteIcon from '@mui/icons-material/EditNote'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { ClipEnrichmentService } from '../../services'
import ClipContextSummaries from './ClipContextSummaries'
import ClipContextTimeline from './ClipContextTimeline'
import ClipContextTranscript from './ClipContextTranscript'
import { ClipPlayerProvider, seekPlayer } from './clipSeek'
import ClipContextFlags from './ClipContextFlags'
import { qualityFlags } from './clipFlags'
import ClipContextDetails from './ClipContextDetails'
import { hasEnrichment, reviewSummary, stepStatus } from './clipContextFormat'
import { useSpeakerEditing } from './useSpeakerEditing'
import TranscriptEditor from './TranscriptEditor'

// Collapsible Clip Context card below the player. Always starts collapsed; renders nothing
// when the context cannot be read or the Clip has no Enrichment.
// `playerRef`, `playhead` and `trim` wire the card to the player (see clipSeek.js).
const ClipContextCard = ({ videoId, playerRef, playhead, trim }) => {
  const [ctx, setCtx] = React.useState(null)
  const [open, setOpen] = React.useState(false)
  const [tab, setTab] = React.useState('transcript')
  const [marked, setMarked] = React.useState(null)
  const [version, setVersion] = React.useState(0)

  React.useEffect(() => {
    setCtx(null)
    setOpen(false)
    setMarked(null)
    setTab('transcript')
  }, [videoId])

  React.useEffect(() => {
    let live = true
    ClipEnrichmentService.context(videoId)
      .then((r) => live && setCtx(r.data))
      .catch(() => live && setCtx(null))
    return () => {
      live = false
    }
  }, [videoId, version])

  const reload = React.useCallback(() => setVersion((v) => v + 1), [])

  if (!hasEnrichment(ctx)) return null
  return <LoadedCard key={videoId} ctx={ctx} videoId={videoId} playerRef={playerRef} playhead={playhead} trim={trim} open={open} setOpen={setOpen} tab={tab} setTab={setTab} marked={marked} setMarked={setMarked} reload={reload} />
}

// What users with edit rights get in place of the read-only Transcript: the way into the editor.
const EditorEntry = ({ ctx, onOpen }) => {
  const words = ctx.transcript?.words || []
  const unsure = words.filter((w) => w.unsure).length
  const correction = ctx.transcript?.correction
  return (
    <Box data-testid="context-transcript-editor-entry" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
      <Button variant="contained" size="small" startIcon={<EditNoteIcon />} onClick={onOpen} data-testid="open-transcript-editor">
        Open transcript editor
      </Button>
      <Typography sx={{ fontSize: 13, color: '#FFFFFFB3' }}>
        {words.length} words{unsure ? `, ${unsure} unsure` : ''} · {correction ? 'corrected' : "Scribe's transcript"}
      </Typography>
    </Box>
  )
}

// The card once the context is loaded. Owns the Speaker state shared by Details, Transcript and
// the anonymous-Speakers flag.
const LoadedCard = ({ ctx, videoId, playerRef, playhead, trim, open, setOpen, tab, setTab, marked, setMarked, reload }) => {
  const editing = useSpeakerEditing(videoId, ctx.transcript?.speakers)
  const [editorOpen, setEditorOpen] = React.useState(false)
  const openEditor = () => {
    const player = playerRef && playerRef.current
    if (player && typeof player.pause === 'function') player.pause()
    setEditorOpen(true)
  }
  const closeEditor = () => {
    setEditorOpen(false)
    reload()
  }
  const status = stepStatus(ctx.steps)
  const review = reviewSummary(ctx.review)
  const flags = qualityFlags(ctx, editing.speakers)
  const jump = (flag) => {
    setOpen(true)
    setMarked(flag)
    seekPlayer(playerRef, trim, flag.t)
  }

  return (
    <Box sx={{ border: '1px solid #FFFFFF14', borderRadius: 2, bgcolor: '#0B132B66' }} data-testid="clip-context-card">
      <Box
        onClick={() => setOpen((o) => !o)}
        sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, cursor: 'pointer' }}
      >
        <Typography sx={{ fontSize: 14, fontWeight: 600, color: '#fff', flex: 1 }}>Clip Context</Typography>
        <Chip size="small" variant="outlined" label={status.label} color={status.color} data-testid="context-step-status" />
        <IconButton
          size="small"
          aria-label={open ? 'Collapse Clip Context' : 'Expand Clip Context'}
          sx={{ color: '#FFFFFFB3', transform: open ? 'rotate(180deg)' : 'none' }}
        >
          <ExpandMoreIcon />
        </IconButton>
      </Box>
      {review && (
        <Box data-testid="context-review" sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 1.5, pb: 1 }}>
          {review.label && <Chip size="small" variant="outlined" color={review.color} label={review.label} data-testid="context-review-state" />}
          {review.detail && <Typography sx={{ fontSize: 12, color: '#FFFFFF99' }}>{review.detail}</Typography>}
          {review.saved && <Typography sx={{ fontSize: 12, color: '#FFFFFF99' }} data-testid="context-review-saved">{review.saved}</Typography>}
        </Box>
      )}
      <ClipContextFlags flags={flags} onJump={jump} />
      <Collapse in={open} unmountOnExit>
        <ClipPlayerProvider playerRef={playerRef} playhead={playhead} trim={trim}>
          <Box sx={{ px: 1.5, pb: 1.5 }}>
            <ClipContextTimeline ctx={ctx} marks={marked ? [marked] : []} />
            <Tabs
              value={tab}
              onChange={(_, v) => setTab(v)}
              variant="scrollable"
              scrollButtons={false}
              sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, fontSize: 13 } }}
            >
              <Tab value="transcript" label="Transcript" />
              <Tab value="summaries" label="Summaries" />
              <Tab value="details" label="Details" />
            </Tabs>
            <Box sx={{ pt: 1.5 }}>
              {tab === 'transcript' &&
                (editing.canEdit ? <EditorEntry ctx={ctx} onOpen={openEditor} /> : <ClipContextTranscript ctx={ctx} editing={editing} />)}
              {tab === 'summaries' && <ClipContextSummaries ctx={ctx} />}
              {tab === 'details' && <ClipContextDetails ctx={ctx} editing={editing} videoId={videoId} onChanged={reload} />}
            </Box>
          </Box>
        </ClipPlayerProvider>
      </Collapse>
      {editing.canEdit && <TranscriptEditor videoId={videoId} open={editorOpen} onClose={closeEditor} />}
    </Box>
  )
}

export default ClipContextCard
