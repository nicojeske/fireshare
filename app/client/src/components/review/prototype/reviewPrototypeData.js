// PROTOTYPE (throwaway) for steamreplay issue #86: fake review data for the review page variants.
// The review routes don't exist yet. Real clips from /api/videos (when a server answers) lend
// id, title, game, uploader, length and poster; everything about review is made up here.
import React from 'react'
import { VideoService } from '../../../services'
import { getPosterUrl } from '../../../common/utils'

const MIN = 60 * 1000

const FIXTURE = [
  {
    title: 'Clutch 1v3 on Inferno B',
    game: 'Counter-Strike 2',
    uploader: { username: 'nico', name: 'Nico' },
    duration: 48,
    heldMinutesAgo: 14,
    speakers: [
      { label: 'speaker_0', person: null, suggestion: { name: 'Nico', score: 0.91 } },
      { label: 'speaker_1', person: null, suggestion: { name: 'Jonas', score: 0.74 } },
      { label: 'speaker_2', person: null, suggestion: null },
    ],
    words: 132,
    unsure: 9,
    edited: null,
    excerpt: [
      { speaker: 0, text: 'okay he is [B short] I have the [awp] nobody push' },
      { speaker: 1, text: 'one [tunnels] one [tunnels] he is [lit]' },
      { speaker: 2, text: 'no way no way [Lukas] go go go' },
    ],
  },
  {
    title: 'Raid wipe at 2% (again)',
    game: 'Deep Rock Galactic',
    uploader: { username: 'jonas', name: 'Jonas' },
    duration: 95,
    heldMinutesAgo: 60 * 5,
    speakers: [
      { label: 'speaker_0', person: 'Jonas', suggestion: null },
      { label: 'speaker_1', person: null, suggestion: { name: 'Mira', score: 0.82 } },
    ],
    words: 241,
    unsure: 3,
    edited: { by: 'Jonas', minutesAgo: 60 * 4 },
    excerpt: [
      { speaker: 0, text: 'rock and stone, [Karl] would be proud' },
      { speaker: 1, text: 'I am out of [nitra] somebody call a resupply' },
    ],
  },
  {
    title: 'The bridge incident',
    game: 'Lethal Company',
    uploader: { username: 'nico', name: 'Nico' },
    duration: 31,
    heldMinutesAgo: 60 * 26,
    speakers: [
      { label: 'speaker_0', person: null, suggestion: { name: 'Nico', score: 0.88 } },
      { label: 'speaker_1', person: null, suggestion: { name: 'Lukas', score: 0.67 } },
      { label: 'speaker_2', person: null, suggestion: { name: 'Mira', score: 0.55 } },
      { label: 'speaker_3', person: null, suggestion: null },
    ],
    words: 87,
    unsure: 14,
    edited: null,
    excerpt: [
      { speaker: 2, text: 'do not jump do not [jump]' },
      { speaker: 0, text: 'the [quota] is gone, we are so dead' },
    ],
  },
  {
    title: 'Speedrun reset compilation',
    game: 'Celeste',
    uploader: { username: 'mira', name: 'Mira' },
    duration: 212,
    heldMinutesAgo: 60 * 24 * 3,
    speakers: [{ label: 'speaker_0', person: 'Mira', suggestion: null }],
    words: 402,
    unsure: 1,
    edited: null,
    excerpt: [{ speaker: 0, text: 'and that is reset number [forty] two for today' }],
  },
  {
    title: 'Ranked promo game 5',
    game: 'Rocket League',
    uploader: { username: 'lukas', name: 'Lukas' },
    duration: 64,
    heldMinutesAgo: 60 * 24 * 6,
    speakers: [
      { label: 'speaker_0', person: 'Lukas', suggestion: null },
      { label: 'speaker_1', person: 'Nico', suggestion: null },
    ],
    words: 158,
    unsure: 0,
    edited: { by: 'Nico', minutesAgo: 60 * 24 * 5 },
    excerpt: [
      { speaker: 0, text: 'I got the kickoff, rotate back' },
      { speaker: 1, text: 'what a save, what a save' },
    ],
  },
  {
    title: 'Boss first try?!',
    game: 'Elden Ring',
    uploader: { username: 'nico', name: 'Nico' },
    duration: 143,
    heldMinutesAgo: 60 * 24 * 12,
    speakers: [
      { label: 'speaker_0', person: null, suggestion: { name: 'Nico', score: 0.94 } },
      { label: 'speaker_1', person: null, suggestion: null },
    ],
    words: 310,
    unsure: 22,
    edited: null,
    excerpt: [
      { speaker: 0, text: 'roll roll roll, [Malenia] is not real' },
      { speaker: 1, text: 'heal now, [waterfowl] incoming' },
    ],
  },
  {
    title: 'Proximity chat chaos',
    game: 'Lethal Company',
    uploader: { username: 'jonas', name: 'Jonas' },
    duration: 77,
    heldMinutesAgo: 60 * 24 * 40,
    speakers: [
      { label: 'speaker_0', person: null, suggestion: { name: 'Jonas', score: 0.79 } },
      { label: 'speaker_1', person: null, suggestion: { name: 'Lukas', score: 0.71 } },
    ],
    words: 198,
    unsure: 6,
    edited: null,
    excerpt: [{ speaker: 1, text: 'who is that, [Jonas] is that you' }],
  },
]

const fakeGradient = (i) => {
  const hue = (i * 47) % 360
  return `linear-gradient(135deg, hsl(${hue} 45% 28%), hsl(${(hue + 60) % 360} 50% 14%))`
}

const fromFixture = (f, i, real) => {
  const now = Date.now()
  return {
    id: real?.video_id || `fake-${i}`,
    real: !!real,
    title: real?.info?.title || f.title,
    game: real?.game?.name || f.game,
    uploader: real?.uploader
      ? { username: real.uploader.username, name: real.uploader.name || real.uploader.username }
      : f.uploader,
    duration: real?.info?.duration || f.duration,
    posterUrl: real ? getPosterUrl(real.video_id) : null,
    posterFallback: fakeGradient(i),
    heldAt: now - f.heldMinutesAgo * MIN,
    speakers: f.speakers,
    words: f.words,
    unsure: f.unsure,
    edited: f.edited ? { by: f.edited.by, at: now - f.edited.minutesAgo * MIN } : null,
    excerpt: f.excerpt,
    state: 'awaiting_review',
    stateBy: null,
    stateAt: null,
  }
}

export const relTime = (t) => {
  const m = Math.round((Date.now() - t) / MIN)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

export const fmtLength = (s) => {
  const t = Math.round(s || 0)
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

export const isTypingPrototype = () => {
  const el = document.activeElement
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}

export const SPEAKER_COLOURS = ['#4FC3F7', '#FFB74D', '#81C784', '#E57373', '#BA68C8', '#FFD54F']

// Words in [brackets] in the excerpt are Scribe's unsure words.
export const ExcerptLine = ({ line, speakers }) => {
  const sp = speakers[line.speaker]
  const name = sp?.person || (sp?.suggestion ? `${sp.suggestion.name}?` : `Speaker ${line.speaker + 1}`)
  const parts = line.text.split(/(\[[^\]]+\])/)
  return (
    <div style={{ marginBottom: 4 }}>
      <b style={{ color: SPEAKER_COLOURS[line.speaker % SPEAKER_COLOURS.length] }}>{name}:</b>{' '}
      {parts.map((p, k) =>
        p.startsWith('[') ? (
          <span key={k} style={{ textDecoration: 'underline dotted #FFB74D', textUnderlineOffset: 3, color: '#FFE0B2' }}>
            {p.slice(1, -1)}
          </span>
        ) : (
          <span key={k}>{p}</span>
        ),
      )}
    </div>
  )
}

// Clips plus the two stubbed actions. Skip review only flips in-memory state.
export const useReviewPrototype = ({ me }) => {
  const [clips, setClips] = React.useState(null)
  const [source, setSource] = React.useState('loading')
  const [log, setLog] = React.useState([])

  React.useEffect(() => {
    let live = true
    VideoService.getVideos()
      .then((res) => {
        const real = (res.data?.videos || []).slice(0, FIXTURE.length)
        if (!live) return
        setClips(FIXTURE.map((f, i) => fromFixture(f, i, real[i])))
        setSource(real.length ? `server (${real.length} real clips, review fields fake)` : 'fixture (server has no clips)')
      })
      .catch(() => {
        if (!live) return
        setClips(FIXTURE.map((f, i) => fromFixture(f, i, null)))
        setSource('fixture (no server)')
      })
    return () => {
      live = false
    }
  }, [])

  const note = (msg) => setLog((l) => [`${new Date().toLocaleTimeString()} ${msg}`, ...l].slice(0, 8))

  const skip = React.useCallback(
    (ids) => {
      const set = new Set(ids)
      setClips((cs) => cs.map((c) => (set.has(c.id) ? { ...c, state: 'skipped', stateBy: me, stateAt: Date.now() } : c)))
      note(`Skip review → ${ids.length} clip(s) skipped by ${me}`)
    },
    [me],
  )
  const unskip = React.useCallback((ids) => {
    const set = new Set(ids)
    setClips((cs) => cs.map((c) => (set.has(c.id) ? { ...c, state: 'awaiting_review', stateBy: null, stateAt: null } : c)))
    note(`Undo → ${ids.length} clip(s) awaiting review again`)
  }, [])
  const openEditor = React.useCallback((clip) => note(`Open timeline editor → ${clip.title} (${clip.id})`), [])

  return { clips, source, log, skip, unskip, openEditor }
}
