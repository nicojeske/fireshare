import React from 'react'
import { Box, Button, IconButton, MenuItem, Select, Tooltip, Typography } from '@mui/material'
import CheckIcon from '@mui/icons-material/Check'
import { acceptAll, addSpeaker, mergeSpeakers, setPerson, suggestionFor } from './correctionModel'
import { speakerColour } from './speakerStyle'

const pct = (score) => `${Math.round(score * 100)}%`
const selectSx = { height: 26, fontSize: 12, '& .MuiSelect-select': { py: 0.25, pl: 1 } }

// "lukas? 79%" with Accept, or why there is none.
const Suggestion = ({ label, suggestion, isAddedInEditor, onAccept }) => {
  if (!suggestion)
    return (
      <Typography component="span" sx={{ fontSize: 11, lineHeight: 1.15, color: '#FFFFFF66', fontStyle: 'italic' }} data-testid={`speaker-nosuggestion-${label}`}>
        {isAddedInEditor ? 'no suggestion: new Speaker' : 'no suggestion'}
      </Typography>
    )
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, minWidth: 0 }}>
      <Tooltip title="Suggested from Voice Profiles; not part of the Transcript until accepted">
        <Typography component="span" sx={{ fontSize: 12, color: '#FFD54F', fontStyle: 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {suggestion.name}? {pct(suggestion.score)}
        </Typography>
      </Tooltip>
      <Tooltip title={`Accept: this Speaker is ${suggestion.name}`}>
        <IconButton size="small" onClick={onAccept} aria-label={`Accept ${suggestion.name}`} data-testid={`speaker-accept-${label}`} sx={{ p: 0.25, color: '#81C784' }}>
          <CheckIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
    </Box>
  )
}

const SpeakerRow = ({ doc, label, index, labels, persons, personName, nameOf, suggestion, isAddedInEditor, apply, onClash }) => {
  const [into, setInto] = React.useState(null)
  const [keep, setKeep] = React.useState('')
  const count = doc.words.filter((w) => w.speaker === label).length
  const mine = doc.persons[label] == null ? null : doc.persons[label]
  const name = (id) => personName(id) || `Person ${id}`

  const startMerge = (target) => {
    const theirs = doc.persons[target] == null ? null : doc.persons[target]
    setInto(target)
    setKeep(theirs ?? mine ?? '')
  }
  const keepOptions = into ? [...new Set([doc.persons[into] == null ? null : doc.persons[into], mine])] : []

  return (
    <Box sx={{ py: 0.25, borderBottom: '1px solid #FFFFFF0D' }} data-testid={`speaker-row-${label}`}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minHeight: 30 }}>
        <Box component="kbd" sx={{ fontFamily: 'monospace', fontSize: 11, px: 0.5, border: '1px solid #FFFFFF33', borderRadius: 0.5, color: '#FFFFFFB3', visibility: index < 9 ? 'visible' : 'hidden', flex: 'none' }}>
          {index + 1}
        </Box>
        <Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: speakerColour(label), flex: 'none' }} />
        <Typography title={`${nameOf(label)} · ${count} word(s)`} sx={{ fontSize: 13, width: 76, flex: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: mine != null ? 'primary.light' : '#fff' }}>
          {nameOf(label)}
        </Typography>
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', overflow: 'hidden' }}>
          {mine == null && <Suggestion label={label} suggestion={suggestion} isAddedInEditor={isAddedInEditor} onAccept={() => apply((d) => setPerson(d, label, suggestion.personId))} />}
        </Box>
        <Select
          size="small"
          value={mine ?? ''}
          displayEmpty
          renderValue={(v) => (v === '' ? <i>{suggestion ? 'Pick…' : 'Anonymous'}</i> : name(v))}
          onChange={(e) => apply((d) => setPerson(d, label, e.target.value === '' ? null : Number(e.target.value)))}
          inputProps={{ 'aria-label': `Person of ${nameOf(label)}`, 'data-testid': `speaker-person-${label}` }}
          sx={{ ...selectSx, width: 114, flex: 'none' }}
        >
          <MenuItem value="" sx={{ fontSize: 13 }}>
            <i>Anonymous</i>
          </MenuItem>
          {persons.map((p) => (
            <MenuItem key={p.id} value={p.id} sx={{ fontSize: 13 }}>
              {p.name}
              {suggestion && suggestion.personId === p.id ? ` (suggested ${pct(suggestion.score)})` : ''}
            </MenuItem>
          ))}
        </Select>
        <Select
          size="small"
          value=""
          displayEmpty
          disabled={labels.length < 2}
          renderValue={() => 'Merge…'}
          onChange={(e) => e.target.value && startMerge(e.target.value)}
          inputProps={{ 'aria-label': `Merge ${nameOf(label)} into another Speaker`, 'data-testid': `speaker-merge-${label}` }}
          sx={{ ...selectSx, width: 96, flex: 'none' }}
        >
          {labels
            .filter((l) => l !== label)
            .map((l) => (
              <MenuItem key={l} value={l} sx={{ fontSize: 13 }}>
                into {nameOf(l)}
              </MenuItem>
            ))}
        </Select>
      </Box>
      {into && (
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75, my: 0.5, ml: 3, p: 0.75, bgcolor: '#FFFFFF0A', borderRadius: 1, fontSize: 12 }} data-testid={`speaker-merge-confirm-${label}`}>
          <span>
            Merge {nameOf(label)} into {nameOf(into)}. Person that stays:
          </span>
          <Select size="small" value={keep} displayEmpty onChange={(e) => setKeep(e.target.value)} inputProps={{ 'aria-label': 'Person that stays' }} sx={selectSx}>
            {keepOptions.map((id) => (
              <MenuItem key={id ?? 'anon'} value={id ?? ''} sx={{ fontSize: 13 }}>
                {id == null ? <i>anonymous</i> : name(id)}
              </MenuItem>
            ))}
          </Select>
          <Button
            size="small"
            variant="contained"
            onClick={() => {
              apply((d) => mergeSpeakers(d, label, into, keep === '' ? null : keep, onClash))
              setInto(null)
            }}
          >
            Merge
          </Button>
          <Button size="small" color="inherit" onClick={() => setInto(null)}>
            Cancel
          </Button>
        </Box>
      )}
    </Box>
  )
}

// Compact Speaker list: a Person picker per Speaker, Fireshare's suggestions with Accept and
// Accept all, Merge… (asks which Person stays) and Add Speaker. Every change goes through
// apply(op) like any other edit. isAddedInEditor(label): the Speaker was split off or added in the editor (no voice to suggest from).
const TranscriptEditorSpeakers = ({ doc, labels, persons, suggestions, isAddedInEditor, nameOf, apply, onClash }) => {
  const personName = React.useCallback((id) => (persons.find((p) => p.id === id) || {}).name, [persons])
  const pending = labels.filter((l) => suggestionFor(doc, suggestions, l)).length
  return (
    <Box sx={{ flex: 'none', maxHeight: '38%', overflowY: 'auto' }} data-testid="editor-speakers">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#FFFFFFB3', flex: 1 }}>SPEAKERS</Typography>
        <Button size="small" disabled={!pending} onClick={() => apply((d) => acceptAll(d, suggestions))} data-testid="speakers-accept-all" sx={{ fontSize: 12, py: 0 }}>
          Accept all suggestions{pending ? ` (${pending})` : ''}
        </Button>
        <Button size="small" color="inherit" onClick={() => apply(addSpeaker)} data-testid="speakers-add" sx={{ fontSize: 12, py: 0 }}>
          + Add Speaker
        </Button>
      </Box>
      {labels.map((l, i) => (
        <SpeakerRow
          key={l}
          doc={doc}
          label={l}
          index={i}
          labels={labels}
          persons={persons}
          personName={personName}
          nameOf={nameOf}
          suggestion={suggestionFor(doc, suggestions, l)}
          isAddedInEditor={isAddedInEditor(l)}
          apply={apply}
          onClash={onClash}
        />
      ))}
    </Box>
  )
}

export default TranscriptEditorSpeakers
