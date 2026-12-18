import { describe, expect, it } from 'vitest'
import { labelNumber, speakerColour } from './speakerStyle'

describe('labelNumber', () => {
  it('reads the trailing number, -1 without one', () => {
    expect(labelNumber('speaker_0')).toBe(0)
    expect(labelNumber('speaker_12')).toBe(12)
    expect(labelNumber('guest')).toBe(-1)
    expect(labelNumber(null)).toBe(-1)
  })
})

describe('speakerColour', () => {
  it('is stable per label and wraps around the palette', () => {
    expect(speakerColour('speaker_1')).toBe(speakerColour('speaker_1'))
    expect(speakerColour('speaker_0')).not.toBe(speakerColour('speaker_1'))
    expect(speakerColour('speaker_9')).toBe(speakerColour('speaker_0'))
    expect(speakerColour('guest')).toBe(speakerColour('speaker_0'))
  })
})
