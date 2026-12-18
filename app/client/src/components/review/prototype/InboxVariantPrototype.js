// PROTOTYPE (throwaway) for steamreplay issue #86, variant C: inbox. Narrow list on the left, preview of the
// selected clip on the right (Speakers with suggestions, an excerpt with unsure words). J/K move, Enter opens.
// Variant D (combined) is the same with A's filter chips and B's Started / Not started groups in the list.
import React from 'react'
import { Box, Button, Chip, Divider, List, ListItemButton, ListSubheader, Typography } from '@mui/material'
import EditNoteIcon from '@mui/icons-material/EditNote'
import FastForwardIcon from '@mui/icons-material/FastForward'
import { ExcerptLine, fmtLength, isTypingPrototype, relTime, SPEAKER_COLOURS } from './reviewPrototypeData'

const FILTERS = [
  ['all', 'All I may edit', () => true],
  ['mine', 'My uploads', (c, me) => c.uploader?.name === me],
  ['started', 'Started', (c) => !!c.edited],
]

const InboxVariantPrototype = ({ clips, isAdmin, me, onOpen, onSkip, combined = false }) => {
  const [filter, setFilter] = React.useState('all')
  const sorted = React.useMemo(() => {
    const byWait = [...clips].sort((a, b) => a.heldAt - b.heldAt)
    if (!combined) return byWait
    const keep = FILTERS.find(([k]) => k === filter)[2]
    const shown = byWait.filter((c) => keep(c, me))
    // Started first, so J/K walks the list in the order it's drawn.
    return [...shown.filter((c) => c.edited), ...shown.filter((c) => !c.edited)]
  }, [clips, combined, filter, me])
  const startedCount = sorted.filter((c) => c.edited).length
  const [selId, setSelId] = React.useState(null)
  const idx = Math.max(0, sorted.findIndex((c) => c.id === selId))
  const sel = sorted[idx]

  React.useEffect(() => {
    const onKey = (e) => {
      if (isTypingPrototype() || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'j' || e.key === 'k') {
        const n = sorted[Math.min(sorted.length - 1, Math.max(0, idx + (e.key === 'j' ? 1 : -1)))]
        if (n) setSelId(n.id)
      } else if (e.key === 'Enter' && sel) onOpen(sel)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sorted, idx, sel, onOpen])

  return (
    <Box sx={{ display: 'flex', height: 'calc(100vh - 140px)', minHeight: 480, border: '1px solid #FFFFFF1A', borderRadius: 2, overflow: 'hidden' }}>
      <Box sx={{ width: 340, flexShrink: 0, borderRight: '1px solid #FFFFFF1A', display: 'flex', flexDirection: 'column' }}>
        <Box sx={{ p: 2, pb: 1 }}>
          <Typography variant="h6" fontWeight={700}>
            Review queue
          </Typography>
          <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }}>{clips.length} awaiting · J / K to move · Enter to open</Typography>
          {combined && (
            <Box sx={{ display: 'flex', gap: 0.5, mt: 1, flexWrap: 'wrap' }}>
              {FILTERS.map(([k, l]) => (
                <Chip key={k} size="small" label={l} onClick={() => setFilter(k)} color={filter === k ? 'primary' : 'default'} variant={filter === k ? 'filled' : 'outlined'} />
              ))}
            </Box>
          )}
        </Box>
        <List dense sx={{ overflow: 'auto', flex: 1, py: 0 }}>
          {combined && sorted.length === 0 && (
            <Typography sx={{ fontSize: 13, color: '#FFFFFF80', p: 2 }}>No clips match this filter.</Typography>
          )}
          {sorted.map((c, i) => [
            combined && (i === 0 || i === startedCount) && (
              <ListSubheader key={`h-${c.id}`} sx={{ bgcolor: '#0A1A33', lineHeight: '32px', fontSize: 12, fontWeight: 700, color: '#FFFFFFB3' }}>
                {c.edited ? `Started · ${startedCount}` : `Not started · ${sorted.length - startedCount}`}
              </ListSubheader>
            ),
            <ListItemButton
              key={c.id}
              selected={c.id === sel?.id}
              onClick={() => setSelId(c.id)}
              onDoubleClick={() => onOpen(c)}
              sx={{ alignItems: 'flex-start', gap: 1.5, py: 1, borderLeft: '3px solid', borderLeftColor: c.edited ? '#FFB74D' : 'transparent' }}
            >
              <Box sx={{ width: 64, height: 36, flexShrink: 0, borderRadius: 0.5, mt: 0.25, background: c.posterUrl ? `url(${c.posterUrl}) center/cover, ${c.posterFallback}` : c.posterFallback }} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: 14, fontWeight: c.edited ? 400 : 700 }} noWrap>
                  {c.title}
                </Typography>
                <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }} noWrap>
                  {c.uploader?.name} · {relTime(c.heldAt)}
                  {c.edited && ' · edited'}
                </Typography>
              </Box>
              {c.unsure > 0 && <Typography sx={{ fontSize: 12, color: '#FFB74D', mt: 0.25 }}>{c.unsure}</Typography>}
            </ListItemButton>,
          ])}
        </List>
      </Box>

      {sel && (
        <Box sx={{ flex: 1, overflow: 'auto', p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
            <Box
              sx={{
                width: 420,
                maxWidth: '100%',
                aspectRatio: '16 / 9',
                borderRadius: 2,
                background: sel.posterUrl ? `url(${sel.posterUrl}) center/cover, ${sel.posterFallback}` : sel.posterFallback,
              }}
            />
            <Box sx={{ flex: 1, minWidth: 240, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Typography variant="h5" fontWeight={700}>
                {sel.title}
              </Typography>
              <Typography sx={{ color: '#FFFFFF99' }}>
                {sel.game} · {fmtLength(sel.duration)} · uploaded by {sel.uploader?.name}
              </Typography>
              <Typography sx={{ fontSize: 14, color: '#FFFFFF99' }}>
                Awaiting review since {relTime(sel.heldAt)}
                {sel.edited && (
                  <>
                    {' '}
                    · <span style={{ color: '#FFB74D' }}>last saved by {sel.edited.by} {relTime(sel.edited.at)}</span>
                  </>
                )}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                <Button variant="contained" size="large" startIcon={<EditNoteIcon />} onClick={() => onOpen(sel)}>
                  {sel.edited ? 'Continue in timeline editor' : 'Open timeline editor'}
                </Button>
                {isAdmin && (
                  <Button variant="text" color="warning" startIcon={<FastForwardIcon />} onClick={() => onSkip([sel.id])}>
                    Skip review
                  </Button>
                )}
              </Box>
            </Box>
          </Box>

          <Divider />
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 1 }}>Speakers</Typography>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              {sel.speakers.map((s, i) => (
                <Chip
                  key={s.label}
                  variant={s.person ? 'filled' : 'outlined'}
                  sx={{ borderColor: SPEAKER_COLOURS[i % SPEAKER_COLOURS.length] }}
                  icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: SPEAKER_COLOURS[i % SPEAKER_COLOURS.length], ml: '8px !important' }} />}
                  label={
                    s.person
                      ? s.person
                      : s.suggestion
                        ? `Speaker ${i + 1}: maybe ${s.suggestion.name} (${Math.round(s.suggestion.score * 100)}%)`
                        : `Speaker ${i + 1}: unknown`
                  }
                />
              ))}
            </Box>
          </Box>
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 1 }}>
              Transcript excerpt{' '}
              <Typography component="span" sx={{ fontSize: 13, color: '#FFFFFF80', fontWeight: 400 }}>
                · {sel.words} words, {sel.unsure} unsure (dotted)
              </Typography>
            </Typography>
            <Box sx={{ bgcolor: '#FFFFFF08', borderRadius: 1, p: 2, fontSize: 14, lineHeight: 1.7 }}>
              {sel.excerpt.map((l, k) => (
                <ExcerptLine key={k} line={l} speakers={sel.speakers} />
              ))}
              <Typography sx={{ fontSize: 12, color: '#FFFFFF66', mt: 1 }}>…</Typography>
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  )
}

export default InboxVariantPrototype
