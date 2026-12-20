import React from 'react'
import { clashMessage, moveWords, RETIME, splitWords, wordRange } from './correctionModel'
import { isInteractive, isTyping, overlayOpen } from './keyGuards'

const JUMP_LEAD_S = 0.4 // J/K seek a little before the unsure word, to hear it in context
const ZOOM_KEY = 1.5 // one press of + or -

// The editor's keyboard, on window capture so the page under it (its player, its arrow keys)
// never sees the keys the editor handles: J/K (unsure words), Space, 1-9 / N (move or split
// the selected words), Enter (edit the one selected word), + / - / 0 (zoom the lane), ? (the cheat sheet), R, Alt+arrows (nudge the selection), Delete/Backspace (delete the selection),
// Ctrl/Cmd+Z, redo (Ctrl/Cmd+Shift+Z, Ctrl+Y), Esc (clear the selection, else close).
// Any other key goes on to whoever wants it. The editor leaves every key alone while a text
// field has focus, a dialog or a Select/Menu popover is open (those keep their own keys, Esc
// included), or the editor is closing.
// `rootRef` is an element inside the editor's own modal. `s` is the editor's latest state:
// {openField, setFlash, ed, words, range, setRange, selected, labels, nameOf, reviewed, closing, close, seek,
// toSource, playhead, videoRef, laneRef, retime, moveSelection, deleteSelection, toggleCheatSheet}.
// `s.setFlash(message)` shows a short message about what a key did (or why it did nothing).
export const useEditorKeys = (rootRef, s) => {
  const latest = React.useRef(s)
  latest.current = s

  React.useEffect(() => {
    // True when the editor took the key.
    const handle = (e) => {
      const { setFlash, ed, words, range, setRange, selected, labels, nameOf } = latest.current
      const { openField } = latest.current
      const { reviewed, close, seek, toSource, playhead, videoRef, laneRef, retime, toggleCheatSheet } = latest.current
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'z') {
        e.preventDefault()
        ed.undo()
        return true
      }
      if (!e.altKey && ((e.ctrlKey || e.metaKey) && e.shiftKey ? k === 'z' : e.ctrlKey && !e.metaKey && !e.shiftKey && k === 'y')) {
        e.preventDefault()
        ed.redo()
        return true
      }
      if (e.altKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        // Nudge the selection 10 ms, or with Shift 50 ms, clamped together (Alt+Ctrl on one word: only its
        // end). Taken even without a word so the browser's Back never fires from the editor.
        e.preventDefault()
        const d = (e.shiftKey ? 0.05 : 0.01) * (e.key === 'ArrowLeft' ? -1 : 1)
        const w = selected.size === 1 ? words.find((u) => selected.has(u.id)) : null
        if (!selected.size) setFlash('Select words to nudge them')
        else if (e.ctrlKey && !w) setFlash('Select exactly one word to nudge its end')
        else if (e.ctrlKey) retime(w.id, RETIME.END, w.end + d, { mergeKey: `nudge:${w.id}:${RETIME.END}` })
        else if (w) retime(w.id, RETIME.MOVE, w.start + d, { mergeKey: `nudge:${w.id}:${RETIME.MOVE}` })
        else moveSelection([...selected], d, null, { mergeKey: `nudge:${[...selected].sort().join(',')}` })
        return true
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return false
      if (e.code === 'Space') {
        e.preventDefault()
        const v = videoRef.current
        if (v) v.paused ? v.play().catch(() => {}) : v.pause()
      } else if (/^[1-9]$/.test(e.key)) {
        const label = labels[Number(e.key) - 1]
        if (!label) setFlash(`No Speaker ${e.key}`)
        else if (!selected.size) setFlash('Select words on the Speakers lane first')
        else {
          const moving = words.filter((w) => selected.has(w.id) && w.speaker !== label).length
          if (!moving) setFlash(`Already ${nameOf(label)}`)
          else {
            let refused = false
            ed.apply((doc) => moveWords(doc, [...selected], label, (c) => { refused = true; setFlash(clashMessage(c, nameOf)) }))
            if (!refused) setFlash(`${moving} word(s) → ${nameOf(label)}`)
          }
        }
      } else if (e.key === 'Enter') {
        // Edit the one selected word in the lane's floating field. Left to buttons and links otherwise.
        const w = selected.size === 1 && !isInteractive(e.target) ? words.find((u) => selected.has(u.id)) : null
        if (!w) return false
        e.preventDefault()
        openField({ kind: 'word', id: w.id })
      } else if (k === 'n') {
        if (!selected.size) setFlash('Select words on the Speakers lane first')
        else {
          let refused = false
          ed.apply((doc) => splitWords(doc, [...selected], (c) => { refused = true; setFlash(clashMessage(c, nameOf)) }))
          if (!refused) setFlash(`Split ${selected.size} word(s) into a new Speaker`)
        }
      } else if (k === 'j' || k === 'k') {
        // Step from the selected word, not the playhead: J/K seek to just before the word.
        const now = toSource(playhead.get())
        const from = range ? (k === 'j' ? Math.max(now, range.a) : Math.min(now, range.a)) : now
        const list = words.filter((w) => w.unsure)
        const w = k === 'j' ? list.find((u) => u.start > from + 0.05) : [...list].reverse().find((u) => u.start < from - 0.05)
        if (!w) setFlash('No more unsure words that way')
        else {
          seek(Math.max(0, w.start - JUMP_LEAD_S))
          setRange(wordRange(w))
        }
      } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0') {
        // Zoom the Speakers lane around the playhead; 0 fits the whole Clip.
        e.preventDefault()
        const lane = laneRef && laneRef.current
        if (lane) e.key === '0' ? lane.fit() : lane.zoomBy(e.key === '-' ? 1 / ZOOM_KEY : ZOOM_KEY)
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (!selected.size) setFlash('Select words to delete them')
        else deleteSelection([...selected])
      } else if (e.key === '?') {
        e.preventDefault()
        toggleCheatSheet()
      } else if (k === 'r') {
        e.preventDefault()
        if (reviewed) setFlash('Already reviewed')
        else if (!ed.reviewBusy && ed.doc) ed.setReviewed(true)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        if (range) setRange(null)
        else close()
      } else return false
      return true
    }
    const onKey = (e) => {
      if (latest.current.closing || e.key === 'Tab' || isTyping()) return
      const root = rootRef.current
      if (overlayOpen(e.target, root && root.closest('.MuiModal-root'))) return
      if (handle(e)) e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [rootRef])
}
