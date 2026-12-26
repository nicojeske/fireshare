import React from 'react'
import { Alert, Box, Button, Chip, CircularProgress, Divider, List, ListItemButton, ListSubheader, Snackbar, Typography } from '@mui/material'
import EditNoteIcon from '@mui/icons-material/EditNote'
import FastForwardIcon from '@mui/icons-material/FastForward'
import TaskAltIcon from '@mui/icons-material/TaskAlt'
import { ClipEnrichmentService } from '../services'
import { getPosterUrl } from '../common/utils'
import TranscriptEditor from '../components/enrichment/TranscriptEditor'
import { speakerName } from '../components/enrichment/clipTranscript'
import { mmss, personName, whenText } from '../components/enrichment/clipContextFormat'
import { isInteractive, isTyping } from '../components/enrichment/keyGuards'
import { speakerColour } from '../components/enrichment/speakerStyle'
import { groupQueue, excerpt, FILTERS, neighbour, REVIEW_PERMISSIONS } from '../components/review/reviewQueue'
import { REVIEWING_COLOUR, reviewingText } from '../components/review/reviewing'

const MUTED = '#FFFFFF80'
const REFRESH_MS = 30000

const Poster = ({ videoId, sx }) => (
  <Box sx={{ borderRadius: 1, bgcolor: '#FFFFFF14', background: `url(${getPosterUrl(videoId)}) center/cover, #FFFFFF14`, ...sx }} />
)

// Speakers with Fireshare's suggestions, and the first turns of the Transcript with unsure words dotted.
// One clip in the queue. Memoized: J/K changes only two rows' `selected`, so the other
// rows (hundreds of MUI items with posters) are not rendered again on every keypress.
const QueueRow = React.memo(({ clip: c, selected, onSelect, onOpen }) => {
  const ref = React.useRef(null)
  const reviewing = reviewingText(c.reviewing)
  React.useEffect(() => {
    if (selected && ref.current) ref.current.scrollIntoView({ block: 'nearest' })
  }, [selected])
  return (
    <ListItemButton
      ref={ref}
      data-testid="review-entry"
      selected={selected}
      onClick={() => onSelect(c.video_id)}
      onDoubleClick={() => onOpen(c.video_id)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(c.video_id)}
      sx={{ alignItems: 'flex-start', gap: 1.5, py: 1, borderLeft: '3px solid', borderLeftColor: c.saved_at ? '#FFB74D' : 'transparent' }}
    >
      <Poster videoId={c.video_id} sx={{ width: 64, height: 36, flexShrink: 0, mt: 0.25 }} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: 14, fontWeight: c.saved_at ? 400 : 700 }} noWrap>{c.title}</Typography>
        <Typography sx={{ fontSize: 12, color: MUTED }} noWrap>
          {personName(c.uploader) || 'Unknown uploader'} · {whenText(c.held_at)}
        </Typography>
        {reviewing && <Typography sx={{ fontSize: 12, color: REVIEWING_COLOUR }} noWrap data-testid="review-entry-reviewing">{reviewing}</Typography>}
      </Box>
    </ListItemButton>
  )
})

const Preview = ({ ctx, error }) => {
  const transcript = ctx?.transcript
  const speakers = transcript?.speakers || []
  const ex = React.useMemo(() => excerpt(transcript, 4), [transcript])
  const colour = speakerColour
  if (error) return <Alert severity="warning">{error}</Alert>
  if (!ctx) return <CircularProgress size={24} />
  return (
    <>
      <Box>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>Speakers</Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          {speakers.length === 0 && <Typography sx={{ color: MUTED, fontSize: 14 }}>No speech found.</Typography>}
          {speakers.map((s) => {
            const base = speakerName(s, s.label)
            const label =
              s.status === 'confirmed' ? base : s.status === 'suggested' ? `${base}: maybe ${s.name} (${Math.round((s.score || 0) * 100)}%)` : `${base}: unknown`
            return (
              <Chip
                key={s.label}
                data-testid="review-speaker"
                variant={s.status === 'confirmed' ? 'filled' : 'outlined'}
                sx={{ borderColor: colour(s.label) }}
                icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: colour(s.label), ml: '8px !important' }} />}
                label={label}
              />
            )
          })}
        </Box>
      </Box>
      <Box>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>
          Transcript excerpt{' '}
          <Typography component="span" sx={{ fontSize: 13, color: MUTED, fontWeight: 400 }}>
            · {ex.words} words, {ex.unsure} unsure (dotted)
          </Typography>
        </Typography>
        <Box sx={{ bgcolor: '#FFFFFF08', borderRadius: 1, p: 2, fontSize: 14, lineHeight: 1.7 }}>
          {ex.lines.length === 0 && <Typography sx={{ color: MUTED, fontSize: 14 }}>The Transcript is empty.</Typography>}
          {ex.lines.map((l, i) => (
            <div key={i}>
              <span style={{ color: colour(l.speaker), fontWeight: 600 }}>{speakerName(speakers.find((s) => s.label === l.speaker), l.speaker)}: </span>
              {l.words.map((w, k) => (
                <span key={k} data-unsure={w.unsure || undefined} style={w.unsure ? { textDecoration: 'underline dotted #FFFFFF99', textUnderlineOffset: 3 } : undefined}>
                  {w.text}{' '}
                </span>
              ))}
            </div>
          ))}
          {ex.more && <Typography sx={{ fontSize: 12, color: '#FFFFFF66', mt: 1 }}>…</Typography>}
        </Box>
      </Box>
    </>
  )
}

// Clips the signed-in user may review that are awaiting review: an inbox on the left, a preview of
// the selected Clip on the right. J/K move, Enter opens the timeline editor.
const Review = ({ isAdmin, currentUser, can }) => {
  const allowed = Boolean(can && REVIEW_PERMISSIONS.some((p) => can(p)))
  const me = currentUser?.username
  const [items, setItems] = React.useState(null)
  const [loadError, setLoadError] = React.useState(null)
  const [filter, setFilter] = React.useState('all')
  const [selId, setSelId] = React.useState(null)
  const [openId, setOpenId] = React.useState(null)
  const [ctx, setCtx] = React.useState(null)
  const [ctxError, setCtxError] = React.useState(null)
  const [ctxTick, setCtxTick] = React.useState(0)
  const [toast, setToast] = React.useState(null)
  const [skipping, setSkipping] = React.useState(false)

  const loadSeq = React.useRef(0)
  const load = React.useCallback(async () => {
    const seq = ++loadSeq.current // an answer overtaken by a newer read is dropped
    try {
      const { data } = await ClipEnrichmentService.awaitingReview()
      if (seq !== loadSeq.current) return
      setItems(data)
      setLoadError(null)
    } catch {
      if (seq === loadSeq.current) setLoadError('Could not load the review queue.')
    }
  }, [])
  React.useEffect(() => {
    if (allowed) load()
  }, [allowed, load])
  // Read again while the list is on screen, so that it shows who is reviewing what now.
  React.useEffect(() => {
    if (!allowed || openId) return undefined
    const refresh = () => {
      if (!document.hidden) load()
    }
    const timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [allowed, openId, load])

  const { groups, flat } = React.useMemo(() => groupQueue(items || [], filter, me), [items, filter, me])
  const sel = flat.find((c) => c.video_id === selId) || flat[0] || null
  const selVideoId = sel?.video_id
  // Keep the clip on show selected when a refresh reorders the list above it.
  React.useEffect(() => {
    if (selVideoId && !items.some((c) => c.video_id === selId)) setSelId(selVideoId)
  }, [items, selId, selVideoId])

  React.useEffect(() => {
    setCtx(null)
  }, [selVideoId])
  // Refetched when the editor closes, so the preview shows what was just saved.
  React.useEffect(() => {
    if (!selVideoId) return undefined
    let live = true
    setCtxError(null)
    ClipEnrichmentService.context(selVideoId)
      .then((r) => live && setCtx(r.data))
      .catch(() => live && setCtxError('Could not load the Transcript.'))
    return () => {
      live = false
    }
  }, [selVideoId, ctxTick])

  React.useEffect(() => {
    if (openId) return undefined
    const onKey = (e) => {
      if (isTyping() || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'j' || e.key === 'k') setSelId(neighbour(flat, selVideoId, e.key === 'j' ? 1 : -1))
      else if (e.key === 'Enter' && selVideoId && !isInteractive(e.target)) setOpenId(selVideoId) // a focused button or chip takes its own Enter
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flat, selVideoId, openId])

  const closeEditor = () => {
    setOpenId(null)
    setCtxTick((t) => t + 1) // the preview of a clip that stays listed
    load() // marked reviewed leaves the list; a saved Correction moves the clip to Started
  }

  const skip = async () => {
    if (!sel) return
    setSkipping(true)
    try {
      await ClipEnrichmentService.skipReview(sel.video_id)
      setToast(`Skipped review on "${sel.title}"; gemini runs on the automatic Transcript.`)
      await load()
    } catch {
      setToast('Could not skip review.')
    } finally {
      setSkipping(false)
    }
  }

  if (!allowed) return <Alert severity="info" data-testid="review-no-access">You do not have access to the review queue. It is for users who may upload or edit clips.</Alert>
  if (loadError && !items) return <Alert severity="error">{loadError}</Alert>
  if (!items) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>

  return (
    <Box>
      {items.length === 0 ? (
        <Box sx={{ textAlign: 'center', py: 12, color: '#FFFFFF99' }} data-testid="review-empty">
          <TaskAltIcon sx={{ fontSize: 64, color: '#81C784' }} />
          <Typography variant="h6" sx={{ mt: 1, color: '#fff' }}>Nothing to review</Typography>
          <Typography>Every clip you may review has been reviewed or skipped.</Typography>
        </Box>
      ) : (
        <Box sx={{ display: 'flex', height: 'calc(100vh - 100px)', minHeight: 480, border: '1px solid #FFFFFF1A', borderRadius: 2, overflow: 'hidden' }}>
          <Box sx={{ width: 340, flexShrink: 0, borderRight: '1px solid #FFFFFF1A', display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ p: 2, pb: 1 }}>
              <Typography variant="h6" fontWeight={700}>Review queue</Typography>
              <Typography sx={{ fontSize: 12, color: MUTED }}>{items.length} awaiting · J / K to move · Enter to open</Typography>
              <Box sx={{ display: 'flex', gap: 0.5, mt: 1, flexWrap: 'wrap' }}>
                {FILTERS.map((f) => (
                  <Chip key={f.key} size="small" label={f.label} onClick={() => setFilter(f.key)} color={filter === f.key ? 'primary' : 'default'} variant={filter === f.key ? 'filled' : 'outlined'} />
                ))}
              </Box>
            </Box>
            <List dense sx={{ overflow: 'auto', flex: 1, py: 0 }}>
              {flat.length === 0 && <Typography sx={{ fontSize: 13, color: MUTED, p: 2 }}>No clips match this filter.</Typography>}
              {groups.map((g) => [
                <ListSubheader key={`h-${g.key}`} sx={{ bgcolor: '#0A1A33', lineHeight: '32px', fontSize: 12, fontWeight: 700, color: '#FFFFFFB3' }}>
                  {g.title} · {g.items.length}
                </ListSubheader>,
                ...g.items.map((c) => (
                  <QueueRow key={c.video_id} clip={c} selected={c.video_id === sel?.video_id} onSelect={setSelId} onOpen={setOpenId} />
                )),
              ])}
            </List>
          </Box>

          {sel && (
            <Box sx={{ flex: 1, overflow: 'auto', p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                <Poster videoId={sel.video_id} sx={{ width: 420, maxWidth: '100%', aspectRatio: '16 / 9', borderRadius: 2 }} />
                <Box sx={{ flex: 1, minWidth: 240, display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <Typography variant="h5" fontWeight={700}>{sel.title}</Typography>
                  <Typography sx={{ color: '#FFFFFF99' }}>
                    {[sel.game, sel.duration != null ? mmss(sel.duration) : null, `uploaded by ${personName(sel.uploader) || 'unknown'}`].filter(Boolean).join(' · ')}
                  </Typography>
                  <Typography sx={{ fontSize: 14, color: '#FFFFFF99' }}>
                    Awaiting review since {whenText(sel.held_at)}
                    {sel.saved_at && (
                      <span style={{ color: '#FFB74D' }}> · last saved{personName(sel.saved_by) ? ` by ${personName(sel.saved_by)}` : ''} {whenText(sel.saved_at)}</span>
                    )}
                  </Typography>
                  {reviewingText(sel.reviewing) && (
                    <Typography sx={{ fontSize: 14, color: REVIEWING_COLOUR }} data-testid="review-reviewing">{reviewingText(sel.reviewing)} this clip now</Typography>
                  )}
                  <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                    <Button variant="contained" size="large" startIcon={<EditNoteIcon />} onClick={() => setOpenId(sel.video_id)}>
                      {sel.saved_at ? 'Continue in timeline editor' : 'Open timeline editor'}
                    </Button>
                    {isAdmin && (
                      <Button variant="text" color="warning" startIcon={<FastForwardIcon />} disabled={skipping} onClick={skip}>
                        Skip review
                      </Button>
                    )}
                  </Box>
                </Box>
              </Box>
              <Divider />
              <Preview ctx={ctx} error={ctxError} />
            </Box>
          )}
        </Box>
      )}
      {openId && <TranscriptEditor videoId={openId} open onClose={closeEditor} />}
      <Snackbar open={!!toast} autoHideDuration={4000} onClose={() => setToast(null)} message={toast} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} />
    </Box>
  )
}

export default Review
