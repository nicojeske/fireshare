// PROTOTYPE (throwaway) for steamreplay issue #86 (parent #72).
// Variants of Fireshare's review page on /prototype/review, inside the real app shell, switch with ?variant=A|B|C|D.
// D is the pick from #86: C's inbox with A's filter chips and B's Started / Not started groups.
// The page lists the clips the signed-in user may edit that are awaiting review, opens the timeline editor,
// and gives admins Skip review. Review fields, the editor and Skip review are fakes: see reviewPrototypeData.js.
import React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Box, Button, FormControlLabel, IconButton, Snackbar, Switch, Typography } from '@mui/material'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import TaskAltIcon from '@mui/icons-material/TaskAlt'
import { isTypingPrototype, useReviewPrototype } from './reviewPrototypeData'
import TableVariantPrototype from './TableVariantPrototype'
import BoardVariantPrototype from './BoardVariantPrototype'
import InboxVariantPrototype from './InboxVariantPrototype'

const VARIANTS = [
  { key: 'A', label: 'A (Table)', C: TableVariantPrototype },
  { key: 'B', label: 'B (Card lanes)', C: BoardVariantPrototype },
  { key: 'C', label: 'C (Inbox + preview)', C: InboxVariantPrototype },
  { key: 'D', label: 'D (Combined: C + A filters + B groups)', C: (props) => <InboxVariantPrototype {...props} combined /> },
]

const VariantSwitcher = ({ current }) => {
  const navigate = useNavigate()
  const location = useLocation()
  const i = Math.max(0, VARIANTS.findIndex((v) => v.key === current))
  const go = React.useCallback(
    (d) => {
      const next = VARIANTS[(i + d + VARIANTS.length) % VARIANTS.length]
      const params = new URLSearchParams(location.search)
      params.set('variant', next.key)
      navigate({ pathname: location.pathname, search: `?${params}` }, { replace: true })
    },
    [i, location, navigate],
  )
  React.useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (isTypingPrototype() || e.altKey || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      go(e.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go])
  return (
    <Box
      sx={{
        position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 1400,
        display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25, borderRadius: 999,
        bgcolor: '#5B2A86F2', border: '1px solid #FFFFFF55', boxShadow: 6,
      }}
    >
      <IconButton size="small" onClick={() => go(-1)} aria-label="Previous variant" sx={{ color: '#fff' }}>
        <ChevronLeftIcon />
      </IconButton>
      <Typography sx={{ fontSize: 13, fontWeight: 600, color: '#fff', minWidth: 260, textAlign: 'center' }}>{VARIANTS[i].label}</Typography>
      <IconButton size="small" onClick={() => go(1)} aria-label="Next variant" sx={{ color: '#fff' }}>
        <ChevronRightIcon />
      </IconButton>
      <Typography sx={{ fontSize: 10, color: '#FFFFFF80', pr: 1 }}>←/→</Typography>
    </Box>
  )
}

// Prototype controls and the full state, so every action shows what changed.
const StatePanel = ({ source, asAdmin, setAsAdmin, empty, setEmpty, clips, log, onUnskip }) => {
  const [open, setOpen] = React.useState(true)
  const skipped = (clips || []).filter((c) => c.state === 'skipped')
  const awaiting = (clips || []).filter((c) => c.state === 'awaiting_review')
  return (
    <Box
      sx={{
        position: 'fixed', right: 12, bottom: 12, zIndex: 1300, width: open ? 320 : 'auto', maxHeight: '55vh', overflow: 'auto',
        bgcolor: '#2A0F3DF2', border: '1px solid #FFFFFF33', borderRadius: 2, p: 1, fontSize: 12, color: '#fff', boxShadow: 6,
      }}
    >
      <Typography onClick={() => setOpen((o) => !o)} sx={{ fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
        Prototype state {open ? '▾' : '▸'}
      </Typography>
      {open && (
        <Box sx={{ mt: 0.5 }}>
          <div style={{ opacity: 0.7 }}>data: {source}</div>
          <FormControlLabel control={<Switch size="small" checked={asAdmin} onChange={(e) => setAsAdmin(e.target.checked)} />} label={<span style={{ fontSize: 12 }}>View as admin</span>} />
          <FormControlLabel control={<Switch size="small" checked={empty} onChange={(e) => setEmpty(e.target.checked)} />} label={<span style={{ fontSize: 12 }}>Empty queue</span>} />
          <div>
            awaiting_review: {awaiting.length} ({awaiting.filter((c) => c.edited).length} edited) · skipped: {skipped.length}
          </div>
          {skipped.map((c) => (
            <div key={c.id}>
              ⏭ {c.title} (by {c.stateBy}){' '}
              <a href="#undo" style={{ color: '#CE93D8' }} onClick={(e) => { e.preventDefault(); onUnskip([c.id]) }}>
                undo
              </a>
            </div>
          ))}
          <Typography sx={{ fontSize: 12, fontWeight: 700, mt: 1 }}>Actions</Typography>
          {!log.length && <div style={{ opacity: 0.6 }}>none yet</div>}
          {log.map((l, k) => (
            <div key={k} style={{ fontFamily: 'monospace', fontSize: 11 }}>
              {l}
            </div>
          ))}
        </Box>
      )}
    </Box>
  )
}

const EmptyState = () => (
  <Box sx={{ textAlign: 'center', py: 12, color: '#FFFFFF99' }}>
    <TaskAltIcon sx={{ fontSize: 64, color: '#81C784' }} />
    <Typography variant="h6" sx={{ mt: 1, color: '#fff' }}>
      Nothing to review
    </Typography>
    <Typography>Every clip you may edit has been reviewed or skipped.</Typography>
  </Box>
)

const ReviewPagePrototype = ({ authenticated, isAdmin, currentUser }) => {
  const location = useLocation()
  const asked = (new URLSearchParams(location.search).get('variant') || 'A').toUpperCase()
  const variant = VARIANTS.find((v) => v.key === asked) || VARIANTS[0]
  const me = currentUser?.name || currentUser?.username || 'Nico'
  const [asAdmin, setAsAdmin] = React.useState(true)
  const [empty, setEmpty] = React.useState(false)
  const [toast, setToast] = React.useState(null)
  const { clips, source, log, skip, unskip, openEditor } = useReviewPrototype({ me })

  // Signed in: start from the real admin flag. No server: start as admin so Skip review shows.
  React.useEffect(() => {
    if (authenticated) setAsAdmin(!!isAdmin)
  }, [authenticated, isAdmin])

  const awaiting = empty ? [] : (clips || []).filter((c) => c.state === 'awaiting_review')
  const onOpen = (c) => {
    openEditor(c)
    setToast({ msg: `Would open the timeline editor for “${c.title}”` })
  }
  const onSkip = (ids) => {
    skip(ids)
    setToast({ msg: `Skipped review on ${ids.length} clip${ids.length > 1 ? 's' : ''}; gemini runs on Scribe's Transcript`, undo: ids })
  }

  return (
    <Box sx={{ pb: 10 }}>
      {clips === null ? null : awaiting.length === 0 ? (
        <EmptyState />
      ) : (
        <variant.C clips={awaiting} isAdmin={asAdmin} me={me} onOpen={onOpen} onSkip={onSkip} />
      )}
      <Snackbar
        open={!!toast}
        autoHideDuration={4000}
        onClose={() => setToast(null)}
        message={toast?.msg}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        action={
          toast?.undo && (
            <Button size="small" onClick={() => { unskip(toast.undo); setToast(null) }}>
              Undo
            </Button>
          )
        }
      />
      <StatePanel source={source} asAdmin={asAdmin} setAsAdmin={setAsAdmin} empty={empty} setEmpty={setEmpty} clips={clips} log={log} onUnskip={unskip} />
      {import.meta.env.DEV && <VariantSwitcher current={variant.key} />}
    </Box>
  )
}

export default ReviewPagePrototype
