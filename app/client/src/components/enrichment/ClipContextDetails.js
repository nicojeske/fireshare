import React from 'react'
import { Box, Chip, Typography } from '@mui/material'
import SpeakerControl from './SpeakerControl'
import ForceRerunButton from './ForceRerunButton'
import { stepRows } from './clipContextFormat'

const Label = ({ children }) => <Typography sx={{ fontSize: 11, color: '#FFFFFF80', mb: 0.5 }}>{children}</Typography>
const Section = ({ label, testId, children }) => (
  <Box sx={{ mb: 2 }} data-testid={testId}>
    <Label>{label}</Label>
    {children}
  </Box>
)
const bodyText = { fontSize: 13, color: '#fff' }

const STEP_COLOR = { done: 'success', failed: 'error', missing: 'default' }

const when = (iso) => (iso ? new Date(iso.endsWith('Z') ? iso : `${iso}Z`).toLocaleString() : '')

// Details tab: step status, Source Note, Speakers table and model/language info.
// Admins (server's can_edit) get the Speaker control per row; members see it read-only.
const ClipContextDetails = ({ ctx, editing, videoId, onChanged }) => {
  const { speakers, persons, canEdit, busy, error, onSet } = editing

  const steps = stepRows(ctx.steps)
  const note = ctx.hints
  const noteRows = note
    ? [['Kind', note.kind], ['Reason', note.reason], ['Quote', note.quote]].filter(([, v]) => v)
    : []
  const models = Object.entries(ctx.steps || {}).filter(([, s]) => s.model)

  return (
    <Box data-testid="context-details">
      <Section label="Enrichment steps" testId="details-steps">
        {steps.map((s) => (
          <Box key={s.step} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.25, flexWrap: 'wrap' }}>
            <Typography sx={{ ...bodyText, width: 70 }}>{s.step}</Typography>
            <Chip size="small" variant="outlined" label={s.status} color={STEP_COLOR[s.status] || 'info'} />
            {s.finished_at && <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }}>{when(s.finished_at)}</Typography>}
            {s.error && <Typography sx={{ fontSize: 12, color: 'error.main' }}>{s.error}</Typography>}
          </Box>
        ))}
        {canEdit && videoId && (
          <Box sx={{ mt: 1 }}>
            <ForceRerunButton ctx={ctx} videoId={videoId} onDone={onChanged} />
          </Box>
        )}
      </Section>

      {noteRows.length > 0 && (
        <Section label="Source Note (a hint, not fact)" testId="details-source-note">
          {noteRows.map(([k, v]) => (
            <Typography key={k} sx={bodyText}>
              <span style={{ color: '#FFFFFF80' }}>{k}: </span>
              {v}
            </Typography>
          ))}
        </Section>
      )}

      {speakers.length > 0 && (
        <Section label="Speakers" testId="details-speakers">
          <Box component="table" sx={{ borderCollapse: 'collapse', width: '100%' }}>
            <Box component="tbody">
              {speakers.map((s) => (
                <Box component="tr" key={s.label}>
                  <Box component="td" sx={{ ...bodyText, color: '#FFFFFF80', pr: 2, py: 0.5, whiteSpace: 'nowrap' }}>
                    {s.label}
                  </Box>
                  <Box component="td" sx={{ py: 0.5, pr: 2 }}>
                    <SpeakerControl speaker={s} persons={persons} canEdit={canEdit} busy={busy} onSet={onSet} />
                  </Box>
                  <Box component="td" sx={{ ...bodyText, color: '#FFFFFF80', py: 0.5, whiteSpace: 'nowrap' }}>
                    {s.score != null ? `Voice Profile ${Math.round(s.score * 100)}%` : ''}
                  </Box>
                </Box>
              ))}
            </Box>
          </Box>
          {error && (
            <Typography variant="caption" color="error">
              {error}
            </Typography>
          )}
        </Section>
      )}

      {(models.length > 0 || ctx.transcript?.language) && (
        <Section label="Models and language" testId="details-models">
          {ctx.transcript?.language && <Typography sx={bodyText}>Language: {ctx.transcript.language}</Typography>}
          {models.map(([name, s]) => (
            <Typography key={name} sx={bodyText}>
              <span style={{ color: '#FFFFFF80' }}>{name}: </span>
              {[s.provider, s.model].filter(Boolean).join(' / ')}
            </Typography>
          ))}
        </Section>
      )}
    </Box>
  )
}

export default ClipContextDetails
