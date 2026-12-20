// The editor's cheat sheet: every key and gesture, as sections of [how, what] pairs. This is the one
// place to list a new key or gesture; CheatSheet.js renders it (the "?" button and "?" key open it).
export const CHEAT_SHEET = [
  {
    title: 'Select',
    entries: [
      ['Drag in the ruler or waveform', 'select every Speaker’s words in a time range'],
      ['Shift+drag', 'select the words a rectangle touches, across rows and time'],
      ['Click a word', 'select it and seek'],
      ['Shift+click', 'add or remove a word'],
      ['Click a turn background', 'select the turn'],
      ['Click elsewhere', 'seek and clear the selection'],
      ['Esc', 'clear the selection, then close the editor'],
    ],
  },
  {
    title: 'Edit words',
    entries: [
      ['Drag a word', 'move it in time (sideways) and to another Speaker (up or down); a selection moves together'],
      ['Drag a word below the last row', 'move it to a new Speaker'],
      ['Drag on empty row space', 'draw a word for that Speaker (clamped to its free gap; a short drag only seeks)'],
      ['Double-click a word, or Enter on one selected word', 'edit its text in a floating field (Enter or clicking away saves, empty deletes, extra words go after, Esc cancels, Tab / Shift+Tab save and open the next / previous word)'],

      ['Drag a word’s edge', 'retime that edge'],
      ['Alt+← / →', 'nudge the selection 10 ms (Shift 50); with Ctrl one word’s end only'],
      ['Delete / Backspace', 'delete the selected words (Ctrl+Z brings them back)'],
      ['1–9', 'move the selection to that Speaker'],
      ['N', 'split the selection into a new Speaker'],
      ['Drag a turn boundary', 'move words across it'],
      ['Right-click a word or selection', 'menu: Edit text, Delete, Move to Speaker, Insert word after, Play these words (each with its key)'],
      ['Right-click empty row space', 'Add word here (default length, clamped to the free gap)'],
      ['Ctrl/⌘+Z', 'undo'],
      ['Ctrl/⌘+Shift+Z, Ctrl+Y', 'redo'],
    ],
  },
  {
    title: 'Transcript panel',
    entries: [
      ['Click a word', 'edit it (Enter or clicking away saves, empty deletes, extra words go after, Esc cancels)'],
      ['Tab / Shift+Tab', 'save and edit the next / previous word'],
      ['Drag across words, or Shift+click', 'select them to change who said them'],
      ['Click a Speaker name', 'select the whole turn'],
      ['Hover between lines, click + line', 'add a line: pick the Speaker (1–9, N for new), type, Enter saves, Esc cancels'],
      ['⋯ on a line', 'Delete line, Play line, Change Speaker'],
    ],
  },
  {
    title: 'Playback and view',
    entries: [
      ['Space', 'play / pause'],
      ['J / K', 'next / previous unsure word'],
      ['Ctrl/⌘+wheel, + / −', 'zoom the lane'],
      ['0', 'fit the whole Clip'],
      ['Shift+wheel, sideways swipe', 'pan the lane'],
    ],
  },
  {
    title: 'Review',
    entries: [
      ['R', 'mark reviewed'],
      ['?', 'show this cheat sheet'],
    ],
  },
]
