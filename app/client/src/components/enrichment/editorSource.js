// The source the timeline editor plays, from getVideoSources' list.
//
// Originals are often HEVC at ultrawide resolutions (5120x1440 at 60 fps), which many
// browsers cannot decode at all (a black picture with sound) and which make each seek
// (every word or turn click) decode seconds of video. The H.264 transcodes play everywhere
// and seek fast, and they are cut from the same crop as the original, so the editor's trim
// mapping holds. The original plays only when the Clip has no transcode.
const PREFERRED = ['1080p', '720p', '480p']

export const editorSource = (sources) => {
  for (const label of PREFERRED) {
    const s = sources.find((x) => x.label === label)
    if (s) return s.src
  }
  const s = sources.find((x) => x.selected) || sources[0]
  return s && s.src
}
