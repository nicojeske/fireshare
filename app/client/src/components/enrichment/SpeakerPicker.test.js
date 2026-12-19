import { describe, expect, it } from 'vitest'
import { commonSpeaker } from './SpeakerPicker'

describe('commonSpeaker', () => {
  it('is the one Speaker all the words share', () => {
    expect(commonSpeaker([{ speaker: 'speaker_1' }, { speaker: 'speaker_1' }])).toBe('speaker_1')
  })
  it('is null for a mixed or empty set', () => {
    expect(commonSpeaker([{ speaker: 'speaker_0' }, { speaker: 'speaker_1' }])).toBeNull()
    expect(commonSpeaker([])).toBeNull()
  })
})
