// PROTOTYPE, throwaway (wayfinder ticket #58). Never merge.
// Three layout variants of the Clip Context card on the clip page, switched with ?variant=A|B|C
// (arrow keys too). Data: fixtures.local.json (real context from enriched prod clips, gitignored),
// picked by ?clip=<index>, else the fixture whose id matches the open clip, else the first.
// ?trim=10-40 simulates a trimmed clip (start_time-end_time) to try the seek mapping.
import React from 'react'
import { useSearchParams } from 'react-router-dom'
import { Box, Chip, Collapse, IconButton, Tab, Tabs, Tooltip, Typography } from '@mui/material'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'

const files = import.meta.glob('./fixtures.local.json', { eager: true })
const FIXTURES = Object.values(files)[0]?.default ?? []

const SRC = { ebur128: '#FFB74D', scribe: '#81C784', gemini: '#BA68C8' }
const SRC_LABEL = { ebur128: 'Loudness', scribe: 'Laughter', gemini: 'Gemini cues' }
const border = '1px solid #FFFFFF14'
const dim = '#FFFFFFB3'
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// ---- shared logic -------------------------------------------------------------------------

function useCtx(videoId, info) {
  const [sp] = useSearchParams()
  const clipIdx = sp.get('clip')
  let ctx = FIXTURES[clipIdx != null ? Number(clipIdx) : Math.max(0, FIXTURES.findIndex((f) => f.clip.id === videoId))]
  ctx = ctx ?? FIXTURES[0]
  const trim = (sp.get('trim') || '').split('-').map(Number)
  const simTrim = trim.length === 2 && trim.every((n) => !Number.isNaN(n))
  const lo = simTrim ? trim[0] : info?.has_crop && ctx?.clip.id === videoId ? info.start_time : 0
  const hi = simTrim ? trim[1] : info?.has_crop && ctx?.clip.id === videoId ? info.end_time : ctx?.clip.duration
  return { ctx, lo: lo ?? 0, hi: hi ?? ctx?.clip.duration, matches: ctx?.clip.id === videoId }
}

// The playhead lives in a context so only its consumers (playhead line, Transcript turns)
// re-render every tick, not the whole card with its many Tooltips.
const PlayheadCtx = React.createContext(null)
function PlayheadProvider({ playerRef, offset, children }) {
  const [t, setT] = React.useState(null)
  React.useEffect(() => {
    const id = setInterval(() => {
      const p = playerRef.current
      if (p && typeof p.currentTime === 'function') {
        const v = Math.round((p.currentTime() + offset) * 4) / 4
        setT((old) => (old === v ? old : v))
      }
    }, 250)
    return () => clearInterval(id)
  }, [playerRef, offset])
  return <PlayheadCtx.Provider value={t}>{children}</PlayheadCtx.Provider>
}

// Quality flags: the known problems, found by cheap heuristics.
const DE = /\b(der|die|das|und|ist|nicht|ein|eine|er|sie|wird|mit|auf|sich|den|dem|zu|von|bis|als)\b/gi
const EN = /\b(the|and|is|are|with|his|her|their|into|until|that|this|from|player|while|as)\b/gi
const langOf = (s) => {
  const de = (s.match(DE) || []).length
  const en = (s.match(EN) || []).length
  return de === en ? '?' : de > en ? 'de' : 'en'
}
function flags({ ctx }) {
  const out = []
  const v = ctx.visual
  const km = v?.key_moment
  const laughs = ctx.audio_cues.filter((c) => c.kind === 'laughter')
  const lastLaugh = laughs.length ? Math.max(...laughs.map((c) => c.end ?? c.t)) : null
  if (km && lastLaugh != null && km.reaction_end < lastLaugh - 0.5)
    out.push({ id: 'km', text: `Key Moment ends ${mmss(km.reaction_end)}, laughter until ${mmss(lastLaugh)}`, at: km.reaction_end })
  const langs = [v?.summary, v?.visual_summary].filter(Boolean).map(langOf)
  if (langs.includes('en') && langs.includes('de')) out.push({ id: 'lang', text: 'Summaries in mixed German/English' })
  const anon = (ctx.transcript.speakers || []).filter((s) => s.status === 'anonymous').length
  if (anon) out.push({ id: 'anon', text: `${anon} anonymous Speaker${anon > 1 ? 's' : ''}` })
  Object.entries(ctx.steps).forEach(([k, s]) => s.status !== 'done' && out.push({ id: 'step' + k, text: `${k}: ${s.status}` }))
  if (!v?.summary) out.push({ id: 'nogem', text: 'No visual summary (Gemini step missing)' })
  return out
}

function useSeek(playerRef, lo, hi) {
  const can = (t) => t >= lo && t <= hi
  const seek = (t) => {
    if (can(t) && playerRef.current?.seek) playerRef.current.seek(t - lo)
  }
  return { can, seek }
}

const speakerName = (ctx, label) => {
  const s = (ctx.transcript.speakers || []).find((x) => x.label === label)
  return s?.name || label.replace('speaker_', 'Speaker ')
}
const speakerColor = (label) => ['#64B5F6', '#F06292', '#AED581', '#FFD54F', '#4DB6AC'][Number(label.replace(/\D/g, '')) % 5]

// ---- shared bits --------------------------------------------------------------------------

function FlagChips({ fl, onJump }) {
  if (!fl.length) return <Chip size="small" label="no problems found" sx={{ bgcolor: '#2E7D3233', color: '#A5D6A7' }} />
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
      {fl.map((f) => (
        <Chip key={f.id} size="small" label={f.text} onClick={f.at != null ? () => onJump(f.at) : undefined}
          sx={{ bgcolor: '#FF980033', color: '#FFCC80', maxWidth: '100%' }} />
      ))}
    </Box>
  )
}

// Time axis with lanes. compact = single combined row (variant C).
function Strip({ d, seek, can, lo, hi, compact }) {
  const { ctx } = d
  const span = hi - lo || 1
  const x = (t) => `${Math.min(100, Math.max(0, ((t - lo) / span) * 100))}%`
  const km = ctx.visual?.key_moment
  const lanes = compact
    ? [{ key: 'all', label: '', items: [] }]
    : [
        { key: 'km', label: 'Key Moment' },
        { key: 'ev', label: 'Visual' },
        ...['ebur128', 'scribe', 'gemini'].filter((s) => ctx.audio_cues.some((c) => c.source === s)).map((s) => ({ key: s, label: SRC_LABEL[s] })),
      ]
  const Dot = ({ t, end, color, title, kind }) => (
    <Tooltip title={`${mmss(t)} ${title}`} arrow>
      <Box onClick={() => seek(t)} sx={{
        position: 'absolute', left: x(t), top: '50%', transform: 'translate(-50%,-50%)', cursor: can(t) ? 'pointer' : 'not-allowed',
        opacity: can(t) ? 1 : 0.25, bgcolor: color, borderRadius: kind === 'bar' ? 1 : '50%',
        width: end != null ? `max(6px, calc(${x(end)} - ${x(t)}))` : 9, height: end != null ? 9 : 9, minWidth: 9,
        '&:hover': { outline: '2px solid #fff' },
      }} />
    </Tooltip>
  )
  const laneBody = (k) => {
    if (k === 'km' && km)
      return (
        <>
          <Box sx={{ position: 'absolute', left: x(km.setup_start), width: `calc(${x(km.reaction_end)} - ${x(km.setup_start)})`, top: 4, bottom: 4, bgcolor: '#FF572244', border: '1px solid #FF5722', borderRadius: 1 }} />
          <Tooltip title={`payoff ${mmss(km.payoff)}`} arrow>
            <Box onClick={() => seek(km.payoff)} sx={{ position: 'absolute', left: x(km.payoff), top: 0, bottom: 0, width: 3, bgcolor: '#FF5722', cursor: 'pointer' }} />
          </Tooltip>
        </>
      )
    if (k === 'ev') return (ctx.visual?.visual_events || []).map((e, i) => <Dot key={i} t={e.t} color="#4FC3F7" title={`${e.type}: ${e.desc}`} />)
    return ctx.audio_cues.filter((c) => c.source === k).map((c, i) => (
      <Dot key={i} t={c.t} end={c.end} kind={c.end != null ? 'bar' : 'dot'} color={SRC[k]}
        title={c.kind === 'loudness_jump' ? `loudness ${c.direction} ${c.delta_lu} LU` : `${c.kind} ${c.desc || ''}`} />
    ))
  }
  const Head = () => { const t = React.useContext(PlayheadCtx); return t != null && t >= lo && t <= hi && <Box sx={{ position: 'absolute', left: x(t), top: 0, bottom: 0, width: 2, bgcolor: '#fff', pointerEvents: 'none', zIndex: 2 }} /> }
  return (
    <Box sx={{ position: 'relative' }}>
      {(compact ? [{ key: 'one' }] : lanes).map((l) => (
        <Box key={l.key} sx={{ display: 'flex', alignItems: 'center', height: compact ? 44 : 22 }}>
          {!compact && <Typography sx={{ width: { xs: 54, sm: 84 }, fontSize: 10, color: '#FFFFFF80', flexShrink: 0 }} noWrap>{l.label}</Typography>}
          <Box sx={{ position: 'relative', flex: 1, height: '100%', borderBottom: compact ? 'none' : '1px solid #FFFFFF0A' }}>
            {compact ? (
              <>
                {['km', 'ev', 'ebur128', 'scribe', 'gemini'].map((k) => <React.Fragment key={k}>{laneBody(k)}</React.Fragment>)}
              </>
            ) : laneBody(l.key)}
            <Head />
          </Box>
        </Box>
      ))}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', pl: compact ? 0 : { xs: '54px', sm: '84px' }, fontSize: 10, color: '#FFFFFF66' }}>
        <span>{mmss(lo)}</span><span>{mmss(hi)}</span>
      </Box>
    </Box>
  )
}

function Turn({ turn, ctx, seek, can, words }) {
  const playhead = React.useContext(PlayheadCtx)
  const active = playhead != null && playhead >= turn.start && playhead <= turn.end
  return (
    <Box onClick={() => seek(turn.start)} sx={{ display: 'flex', gap: 1, py: 0.5, px: 0.75, borderRadius: 1, cursor: can(turn.start) ? 'pointer' : 'not-allowed', opacity: can(turn.start) ? 1 : 0.35, bgcolor: active ? '#FFFFFF14' : 'transparent', '&:hover': { bgcolor: '#FFFFFF0D' } }}>
      <Typography sx={{ fontSize: 11, color: '#FFFFFF66', width: 34, flexShrink: 0, pt: '2px' }}>{mmss(turn.start)}</Typography>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 11, fontWeight: 600, color: speakerColor(turn.speaker) }}>{speakerName(ctx, turn.speaker)}</Typography>
        <Typography sx={{ fontSize: 14, color: '#fff', lineHeight: 1.45 }}>
          {active && words
            ? words.filter((w) => w.start >= turn.start - 0.01 && w.end <= turn.end + 0.01).map((w, i) => (
                <span key={i} style={{ background: playhead >= w.start && playhead <= w.end ? '#FF572288' : 'transparent' }}>{w.text} </span>))
            : turn.text}
        </Typography>
      </Box>
    </Box>
  )
}

const Scroll = ({ children, h = 340 }) => <Box sx={{ maxHeight: h, overflowY: 'auto', pr: 0.5 }}>{children}</Box>
const Field = ({ k, v }) => v == null || v === '' ? null : (
  <Box sx={{ display: 'flex', gap: 1.5, py: 0.4 }}><Typography sx={{ fontSize: 12, color: '#FFFFFF80', width: 110, flexShrink: 0 }}>{k}</Typography><Typography sx={{ fontSize: 13, color: '#fff', wordBreak: 'break-word' }}>{v}</Typography></Box>
)
function Summaries({ ctx }) {
  const v = ctx.visual
  if (!v?.summary) return <Typography sx={{ color: dim, fontSize: 13 }}>No visual summary yet.</Typography>
  return (
    <Box>
      <Typography sx={{ fontSize: 11, color: '#FFFFFF80' }}>Summary</Typography><Typography sx={{ fontSize: 14, color: '#fff', mb: 1.5 }}>{v.summary}</Typography>
      <Typography sx={{ fontSize: 11, color: '#FFFFFF80' }}>Visual summary</Typography><Typography sx={{ fontSize: 14, color: '#fff', mb: 1.5 }}>{v.visual_summary}</Typography>
      <Typography sx={{ fontSize: 11, color: '#FFFFFF80' }}>HUD</Typography><Typography sx={{ fontSize: 13, color: dim }}>{v.hud}</Typography>
    </Box>
  )
}
function Details({ ctx }) {
  const km = ctx.visual?.key_moment
  return (
    <Box>
      <Field k="Key Moment" v={km && `setup ${mmss(km.setup_start)} → payoff ${mmss(km.payoff)} → reaction end ${mmss(km.reaction_end)}`} />
      <Field k="Language" v={ctx.transcript.language} />
      <Field k="Source Note" v={ctx.hints && `${ctx.hints.kind || ''} ${ctx.hints.reason || ''} ${ctx.hints.quote || ''}`} />
      <Field k="Duration" v={ctx.clip.duration && `${ctx.clip.duration.toFixed(1)} s`} />
      {Object.entries(ctx.steps).map(([k, s]) => <Field key={k} k={k} v={`${s.status}${s.stale ? ' (stale)' : ''} · ${s.provider || ''} ${s.model || ''} ${s.prompt_version || ''}`} />)}
    </Box>
  )
}

// ---- Variant A: strip on top, tabs below (the settled layout) -----------------------------

function VariantA(p) {
  const [open, setOpen] = React.useState(true)
  const [tab, setTab] = React.useState(0)
  const { ctx } = p.d
  const fl = flags(p.d)
  return (
    <Shell open={open} setOpen={setOpen} title="Clip Context" right={fl.length ? <Chip size="small" label={`${fl.length} issue${fl.length > 1 ? 's' : ''}`} sx={{ bgcolor: '#FF980033', color: '#FFCC80' }} /> : null}>
      <Strip {...p} />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ minHeight: 36, mt: 1, '& .MuiTab-root': { minHeight: 36, fontSize: 13 } }}>
        <Tab label={`Transcript (${ctx.transcript.turns?.length || 0})`} /><Tab label="Summaries" /><Tab label="Details" />
      </Tabs>
      <Box sx={{ pt: 1 }}>
        {tab === 0 && <Scroll>{(ctx.transcript.turns || []).map((t, i) => <Turn key={i} turn={t} ctx={ctx} words={ctx.transcript.words} {...p} />)}</Scroll>}
        {tab === 1 && <Summaries ctx={ctx} />}
        {tab === 2 && <><Box sx={{ mb: 1 }}><FlagChips fl={fl} onJump={p.seek} /></Box><Details ctx={ctx} /></>}
      </Box>
    </Shell>
  )
}

// ---- Variant B: one chronological feed, no tabs -------------------------------------------

function VariantB(p) {
  const [open, setOpen] = React.useState(true)
  const { ctx } = p.d
  const km = ctx.visual?.key_moment
  const items = [
    ...(ctx.transcript.turns || []).map((t) => ({ t: t.start, kind: 'turn', t_: t })),
    ...(ctx.visual?.visual_events || []).map((e) => ({ t: e.t, kind: 'event', e })),
    ...ctx.audio_cues.map((c) => ({ t: c.t, kind: 'cue', c })),
    ...(km ? [['setup_start', 'Key Moment starts'], ['payoff', 'Payoff'], ['reaction_end', 'Key Moment ends']].map(([k, l]) => ({ t: km[k], kind: 'km', l })) : []),
  ].sort((a, b) => a.t - b.t)
  const [show, setShow] = React.useState({ turn: true, event: true, cue: true })
  const fl = flags(p.d)
  return (
    <Shell open={open} setOpen={setOpen} title="Clip Context · feed">
      <Typography sx={{ fontSize: 14, color: '#fff', mb: 0.5 }}>{ctx.visual?.summary}</Typography>
      <Box sx={{ mb: 1 }}><FlagChips fl={fl} onJump={p.seek} /></Box>
      <Box sx={{ display: 'flex', gap: 0.75, mb: 1 }}>
        {['turn', 'event', 'cue'].map((k) => <Chip key={k} size="small" label={k === 'turn' ? 'speech' : k === 'event' ? 'visual' : 'audio cues'} variant={show[k] ? 'filled' : 'outlined'} onClick={() => setShow({ ...show, [k]: !show[k] })} />)}
      </Box>
      <Scroll h={420}>
        {items.filter((i) => i.kind === 'km' || show[i.kind]).map((i, n) =>
          i.kind === 'km' ? (
            <Box key={n} onClick={() => p.seek(i.t)} sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 0.75, cursor: 'pointer', color: '#FF8A65', fontSize: 11 }}>
              <Box sx={{ flex: 1, borderTop: '1px dashed #FF8A65' }} />{i.l} · {mmss(i.t)}<Box sx={{ flex: 1, borderTop: '1px dashed #FF8A65' }} />
            </Box>
          ) : i.kind === 'turn' ? <Turn key={n} turn={i.t_} ctx={ctx} words={ctx.transcript.words} {...p} />
          : (
            <Box key={n} onClick={() => p.seek(i.t)} sx={{ display: 'flex', gap: 1, py: 0.25, px: 0.75, cursor: p.can(i.t) ? 'pointer' : 'not-allowed', opacity: p.can(i.t) ? 1 : 0.35 }}>
              <Typography sx={{ fontSize: 11, color: '#FFFFFF66', width: 34, flexShrink: 0 }}>{mmss(i.t)}</Typography>
              <Typography sx={{ fontSize: 12, color: i.kind === 'event' ? '#4FC3F7' : SRC[i.c.source] }}>
                {i.kind === 'event' ? `▣ ${i.e.type}: ${i.e.desc}` : `♪ ${SRC_LABEL[i.c.source]} · ${i.c.kind === 'loudness_jump' ? `${i.c.direction} ${i.c.delta_lu} LU` : `${i.c.kind} ${i.c.desc || ''}`}`}
              </Typography>
            </Box>
          ))}
      </Scroll>
    </Shell>
  )
}

// ---- Variant C: health first, compact strip, accordions -----------------------------------

function VariantC(p) {
  const [open, setOpen] = React.useState(false)
  const [sec, setSec] = React.useState(null)
  const { ctx } = p.d
  const fl = flags(p.d)
  const Sec = ({ id, title, children }) => (
    <Box sx={{ borderTop: border }}>
      <Box onClick={() => setSec(sec === id ? null : id)} sx={{ py: 1, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', fontSize: 13, color: dim }}>{title}<ExpandMoreIcon fontSize="small" sx={{ transform: sec === id ? 'rotate(180deg)' : 'none' }} /></Box>
      {sec === id && <Box sx={{ pb: 1.5 }}>{children}</Box>}
    </Box>
  )
  return (
    <Shell open={open} setOpen={setOpen} title="Clip Context" sub={fl.length ? fl.map((f) => f.text).join(' · ') : 'all good'} warn={fl.length > 0}>
      <Box sx={{ mb: 1 }}><FlagChips fl={fl} onJump={p.seek} /></Box>
      <Strip {...p} compact />
      <Sec id="s" title="Summaries"><Summaries ctx={ctx} /></Sec>
      <Sec id="t" title={`Transcript (${ctx.transcript.turns?.length || 0} turns)`}><Scroll>{(ctx.transcript.turns || []).map((t, i) => <Turn key={i} turn={t} ctx={ctx} words={ctx.transcript.words} {...p} />)}</Scroll></Sec>
      <Sec id="d" title="Details & pipeline"><Details ctx={ctx} /></Sec>
    </Shell>
  )
}

// ---- chrome -------------------------------------------------------------------------------

function Shell({ open, setOpen, title, right, sub, warn, children }) {
  return (
    <Box sx={{ border: warn ? '1px solid #FF980066' : border, borderRadius: 2, bgcolor: '#0B132B66' }}>
      <Box onClick={() => setOpen(!open)} sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, cursor: 'pointer' }}>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 600, color: '#fff' }}>{title}</Typography>
          {sub && !open && <Typography noWrap sx={{ fontSize: 12, color: '#FFCC80' }}>{sub}</Typography>}
        </Box>
        {right}
        <IconButton size="small" sx={{ color: dim, transform: open ? 'rotate(180deg)' : 'none' }}><ExpandMoreIcon /></IconButton>
      </Box>
      <Collapse in={open}><Box sx={{ px: 1.5, pb: 1.5 }}>{children}</Box></Collapse>
    </Box>
  )
}

const VARIANTS = { A: ['Strip + tabs', VariantA], B: ['Chronological feed', VariantB], C: ['Health first + accordions', VariantC] }

function Switcher({ variant, nClips }) {
  const [sp, setSp] = useSearchParams()
  const keys = Object.keys(VARIANTS)
  const go = (dv) => { const n = new URLSearchParams(sp); n.set('variant', keys[(keys.indexOf(variant) + dv + keys.length) % keys.length]); setSp(n, { replace: true }) }
  const clip = (dv) => { const n = new URLSearchParams(sp); n.set('clip', String((Number(sp.get('clip') || 0) + dv + nClips) % nClips)); setSp(n, { replace: true }) }
  React.useEffect(() => {
    const h = (e) => {
      if (/INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return
      if (e.key === 'ArrowLeft') go(-1)
      if (e.key === 'ArrowRight') go(1)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })
  const btn = { cursor: 'pointer', px: 1, userSelect: 'none' }
  return (
    <Box sx={{ position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 2000, bgcolor: '#fff', color: '#000', borderRadius: 99, boxShadow: 6, px: 1.5, py: 0.75, display: 'flex', gap: 1, fontSize: 13, alignItems: 'center', whiteSpace: 'nowrap' }}>
      <Box sx={btn} onClick={() => go(-1)}>←</Box><b>{variant}</b> {VARIANTS[variant][0]}<Box sx={btn} onClick={() => go(1)}>→</Box>
      <Box sx={{ borderLeft: '1px solid #ccc', pl: 1, display: { xs: 'none', sm: 'block' } }}>clip <Box component="span" sx={btn} onClick={() => clip(-1)}>‹</Box>{Number(sp.get('clip') || 0) + 1}/{nClips}<Box component="span" sx={btn} onClick={() => clip(1)}>›</Box></Box>
    </Box>
  )
}

export default function ContextCardPrototype({ videoId, playerRef, info }) {
  const [sp] = useSearchParams()
  const variant = VARIANTS[sp.get('variant')] ? sp.get('variant') : 'A'
  const d = useCtx(videoId, info)
  const { lo, hi } = d
  const { can, seek } = useSeek(playerRef, lo, hi)
  if (!d.ctx) return <Typography sx={{ color: '#FFB74D', fontSize: 13 }}>PROTOTYPE: no fixtures.local.json found.</Typography>
  const V = VARIANTS[variant][1]
  return (
    <>
      {!d.matches && <Typography sx={{ fontSize: 11, color: '#FFB74D' }}>PROTOTYPE: showing “{d.ctx.clip.title}”, not this clip, so seeks only line up if the clip is similar. Range {lo}–{hi}.</Typography>}
      <PlayheadProvider playerRef={playerRef} offset={lo}><V d={d} lo={lo} hi={hi} seek={seek} can={can} /></PlayheadProvider>
      {import.meta.env.DEV && <Switcher variant={variant} nClips={FIXTURES.length} />}
    </>
  )
}
