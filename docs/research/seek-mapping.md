# Seeking the Watch player to a Clip Context time

Question: Clip Context times are source seconds over the whole served file. For a trimmed Clip, what does the player's `currentTime` mean, and what must a UI add or subtract to seek to a Clip Context time?

## Answer

For a trimmed Clip the player plays the **trimmed file**, so `currentTime` is **trim-relative**: `currentTime = sourceSecond - start_time`.

- To seek to Clip Context time `t`: `seek(t - (start_time ?? 0))` when `has_crop`, else `seek(t)`.
- To turn the playhead into a Clip Context time: `currentTime + (start_time ?? 0)`.
- A Clip Context time outside `[start_time, end_time]` (`end_time` null means the source end) is not in the served file. Clamp or disable that jump instead of seeking.
- Applies to turns, events, cues and the Key Moment alike. All are in source seconds, because enrichment reads the uncut original.

## Evidence

1. Enrichment times are over the uncut original. `app/server/fireshare/enrichment/runner.py:_media_path` hands adapters `processed/video_links/<id><ext>`, the uncut original. Section output (`enrichment/context.py`: transcript, visual events, audio cues, steps, `key_moment`) is therefore in source seconds.
2. Clip Context exposes the trim. `app/server/fireshare/library_api/context.py:clip_section` returns `duration` (source duration), `start_time` and `end_time` (source seconds, nullable).
3. Watch plays the crop when one exists. `app/client/src/common/utils.js:getVideoSources`: with `has_crop` (and not `forceOriginal`, which only the editor uses) the original-quality source is the `-cropped.mp4` (`/_content/derived/<id>/<id>-cropped.mp4` under nginx, `/api/video?id=..&quality=cropped` under Flask). Watch.js calls it without `forceOriginal`. The SDR copy and the 480p/720p/1080p transcodes are cut from the crop (`api/video.py:_rebuild_derived_async`: `source_path = cropped_path`), so **every quality the viewer can pick starts at source second `start_time`**. Server fallback is also crop-first (`api/helpers.py:get_video_path`).
4. The crop is made with `-ss start_time -to end_time` (`util.py:create_video_crop`), so the crop's time 0 is source `start_time`. `VideoInfo._cropped_duration` (`models.py`) is `end - start`.
5. Library API already encodes the same rule. `library_api/video_download.py` (`GET /api/library/clips/<id>/video?copy=preview|source`) sets `X-Fireshare-Trim-Offset`: the preview (1080p, cut from the crop) has offset `start_time` when `has_crop`, 0 if untrimmed or no 1080p copy (falls back to the original); `source` is always 0. The viewer UI's Watch path has no such header: it must derive the offset from `details.info.has_crop` and `start_time`.

Caveat: `has_crop` can be true while a new crop's derived files are rebuilding (`_reset_derived_videos` deletes them and sets `has_crop=False` until the new crop exists). Use `info.has_crop` from the same details payload that built the sources, so offset and file agree. `start_time`/`end_time` can be set in the DB while `has_crop` is false, so key the offset on `has_crop`, not on `start_time` alone (note `video_download.py` also requires `has_crop`).

## Player API available for seeking

Player is Video.js 10 (`@videojs/react`), not v8. `app/client/src/components/player/VideoJSPlayer.js`:

- `PlayerEffects` calls `onReady(playerWrapper)` once the media element exists. The wrapper mimics the v8 API: `currentTime()`, `duration()`, `paused()`, `play()`, `pause()`, `seek(time)` (sets `media.currentTime = time`), `el()` (the media element).
- `Watch.js` stores it: `onReady={(player) => { videoPlayerRef.current = player }}`. So `videoPlayerRef.current.seek(t)` is the existing programmatic seek. `Watch.js:getCurrentTime()` reads `currentTime()`.
- `onTimeUpdate({ playedSeconds })` fires on each `currentTime` change (player-relative seconds, so a UI highlighting the active turn needs `+ start_time`).
- Deep link: `?t=` is parsed as `startTime` (seconds) and applied once on load in `PlayerEffects`. This is also player-relative: `copyTimestamp` in Watch.js writes the raw `currentTime`. Note `applySeek` skips the seek when `startTime < 10` or past 90% of duration, so it is not suitable for jumps. Use `seek()`.
- No "seek then play" helper exists. Call `seek(x)` then `play()` if wanted. `store.play`/`pause` are used for play/pause. `SpacebarToggle` and `FrameStepKeys` set `media.currentTime` directly.
- Switching quality (`CustomVideoSkin.js` ~L145-163) saves and restores `media.currentTime` itself, so a seek done by the UI survives a quality change, and all qualities share the same time base (point 3).

## Reuse

- Seek: `videoPlayerRef.current.seek(...)` in `views/Watch.js`. No transcript or cue seeking code exists yet.
- Suggested helper (not yet written), kept next to `getVideoSources` in `common/utils.js`: `toPlayerTime(t, info) = t - (info?.has_crop ? info.start_time || 0 : 0)` and its inverse.
