import { describe, expect, it } from 'vitest'
import { editorSource } from './editorSource'

const src = (label, extra = {}) => ({ src: `/${label}.mp4`, label, ...extra })

describe('editorSource', () => {
  it('prefers the 1080p transcode over the original', () => {
    expect(editorSource([src('Source', { selected: true }), src('1080p'), src('720p'), src('480p')])).toBe('/1080p.mp4')
  })
  it('falls back to the next smaller transcode', () => {
    expect(editorSource([src('Source', { selected: true }), src('720p'), src('480p')])).toBe('/720p.mp4')
    expect(editorSource([src('Source', { selected: true }), src('480p')])).toBe('/480p.mp4')
  })
  it('plays the selected source when the Clip has no transcode', () => {
    expect(editorSource([src('Source (HDR)'), src('Source', { selected: true })])).toBe('/Source.mp4')
    expect(editorSource([src('Source')])).toBe('/Source.mp4')
  })
  it('is undefined without sources', () => {
    expect(editorSource([])).toBeUndefined()
  })
})
