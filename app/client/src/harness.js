import React from 'react'
import { createRoot } from 'react-dom/client'
import Lane from './components/enrichment/TranscriptEditorLane'
import { buildTurns, idsRange, selectedIds, toggleWord, wordRange } from './components/enrichment/correctionModel'
import { createPlayhead } from './components/enrichment/clipSeek'
import CheatSheet from './components/enrichment/CheatSheet'
import { laneLayout } from './components/enrichment/laneLayout'

const words = [
  { id: 'a', speaker: 'speaker_0', start: 1, end: 2, text: 'hello' },
  { id: 'b', speaker: 'speaker_0', start: 2.2, end: 3, text: 'there', unsure: true },
  { id: 'c', speaker: 'speaker_1', start: 2.5, end: 3.5, text: 'hey', added: true },
  { id: 'd', speaker: 'speaker_2', start: 6, end: 7, text: 'yo' },
]
const labels = ['speaker_0', 'speaker_1', 'speaker_2']
const App = () => {
  const [range, setRange] = React.useState(null)
  const [log, setLog] = React.useState([])
  const ph = React.useMemo(() => createPlayhead(), [])
  const selected = React.useMemo(() => selectedIds(words, range), [range])
  const L = (m) => setLog((l) => [...l, m])
  window.__sel = () => [...selected]
  window.__log = log
  return (
    <div>
      <div id="sel">{[...selected].join(',')}</div>
      <div id="log">{log.join(' | ')}</div>
      <div style={{ height: 150, overflow: 'hidden' }} id="lanebox">
      <Lane words={words} turns={buildTurns(words)} labels={labels} nameOf={(l) => l} selected={selected} range={range}
        onRange={setRange} onSelectTurn={(t) => { L('turn'); setRange({ a: t.start, b: t.end }) }} onSeek={(t) => L('seek ' + t.toFixed(1))}
        onBoundary={() => L('boundary')} onSelectWord={(w) => { L('word ' + w.id); setRange(wordRange(w)) }}
        onToggleWord={(w) => setRange((r) => toggleWord(words, r, w))} onSelectIds={(ids) => setRange(idsRange(words, ids))}
        onRetime={(id, m, t) => L(`retime ${id} ${m} ${t.toFixed(2)}`)} playhead={ph} toSource={(t) => t} duration={10}
        laughter={[]} videoRef={{ current: null }} waveform={{ status: 'silent' }} trim={null} />
      </div>
      <CheatSheet anchorEl={null} onClose={() => {}} />
    </div>
  )
}
createRoot(document.getElementById('r')).render(<App />)
