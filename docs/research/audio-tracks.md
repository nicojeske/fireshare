# Can recordings carry mic and Discord voice as separate audio tracks into Enrichment?

Research for issue #36. Date: 2026-12-14.

## Answer

Not today, and not through the Steam path the group uses. Steam Game Recording has no documented multi-track option, and SteamReplay would drop extra tracks anyway. Fireshare's transcodes would drop them too. The only recorders that can write separate tracks are OBS (up to 6, MKV) and the NVIDIA overlay (mic as a second track). Using one means asking players to change recorder, and then changing SteamReplay and Fireshare. ElevenLabs Scribe can read one channel per speaker, so the end of the pipeline is not the blocker.

## Recorders

| Recorder | Separate tracks? | Source |
|---|---|---|
| Steam Game Recording | No option found. One audio stream. | see below |
| OBS Studio | Yes, up to 6 tracks, Advanced output mode, MKV recommended. Each source is assigned to tracks in Advanced Audio Properties. Per-app capture (Windows 10 2004+, OBS 28+) can isolate an app such as Discord, if it is compatible. | [OBS multi-track guide](https://obsproject.com/kb/advanced-recording-guide-and-multi-track-audio), [Application Audio Capture](https://obsproject.com/kb/application-audio-capture-guide) |
| NVIDIA app overlay | Mic as a separate track ("enable multi-track audio to make your mic input a separate recording"). Only the mic is documented as splitting off. | [NVIDIA app launch article](https://www.nvidia.com/en-in/geforce/news/nvidia-app-download-and-features/) |
| AMD Adrenalin ReLive | Mic can be saved as a separate file, not a track. No game/Discord split. Not fetched directly (AMD site timed out); taken from AMD's support article via search: [DH3-023](https://www.amd.com/en/resources/support-articles/faqs/DH3-023.html). Unverified. | AMD support article |

### Steam Game Recording

Valve's own pages did not give usable text. The Steam Game Recording store page and the Steam Support FAQ pages render without article text for an automated fetch, so I could not quote them. What a search surfaced from Valve-owned pages (summarised, not quoted verbatim): you can include audio from other programs such as voice chat, and choose which audio channels are included; the mic can be recorded optionally.

What is checkable is in the Steam Client Beta community thread ["Steam Game Recording"](https://steamcommunity.com/groups/SteamClientBeta/discussions/3/4630357487253510557/): no Valve staff reply, several users asking for "support for multiple audio tracks" and for picking the audio source. The requests are open; nothing says it shipped. Treat "Steam records one mixed audio track" as strongly indicated by Valve's own export format (next section), not as a quoted Valve statement.

Primary evidence from the local code: Steam's recording is DASH (`session.mpd`, `.m4s` chunks). SteamReplay parses the manifest and takes only the first audio representation (`~/projects/steamreplay/src-tauri/core/src/steam/mpd.rs`, `Some(Kind::Audio) if audio.is_none()`). Its `MpdInfo` has a single `audio: StreamInfo`. Whether Steam ever writes a second audio AdaptationSet is not something I could confirm without a real session.mpd with multiple tracks; every session the tool handles so far presents one.

## SteamReplay export

`~/projects/steamreplay/src-tauri/src/media/export.rs`:
- Precise export: `-map 0:v:0 -map 1:a:0 ... -c:a aac -b:a <AUDIO_KBPS>k` (lines ~312-335). Exactly one audio stream out.
- Fast (copy) export: `-map 0:v:0 -map 1:a:0 -c copy` (line ~562). Same.
- Preview transcode and ASR audio also map `1:a:0` / `0:a:0`.

So extra tracks would be dropped even if Steam recorded them. Changing this is a small edit (map every audio representation), but only matters if Steam provides more than one.

## Fireshare ingest and transcode

`/home/njeske/projects/fireshare/app/server/fireshare/util.py` (no `-map` for audio in the paths that make library files):
- `_build_transcode_command` (line ~1445): no `-map`, then `-c:a <aac|libopus> -b:a 128k`. FFmpeg's default stream selection picks one audio stream per output: [ffmpeg docs, automatic stream selection](https://ffmpeg.org/ffmpeg.html#Automatic-stream-selection) ("the stream with the most channels"; ties go to the lowest index). Transcodes (480/720/1080) therefore keep one audio track.
- `transcode_video` (line ~1267): same, no `-map`.
- `create_video_crop` (line ~526): `-c copy` without `-map`, so the same default applies: one audio stream survives a crop.
- `remux_faststart` (line ~1799): `-map 0 -c copy`, keeps everything.
- `create_discord_preview`: `-map 0:v:0 -map 0:a:0?`, one track, stereo.
- `create_audio_extract`: `-vn -ac 1`, mono MP3 for the waveform.

The original file is stored untouched (ingest does not rewrite it), so a multi-track original would stay on disk. What breaks is every derived file. Enrichment would need to read the original, or the ingest would need explicit `-map 0:a` plus a decision on what the browser player plays (browsers play only the first audio track of an MP4; players do not mix tracks).

## Scribe side

[ElevenLabs speech-to-text API](https://elevenlabs.io/docs/api-reference/speech-to-text/convert): `use_multi_channel` transcribes each channel of a file as one speaker, up to 5 channels, billed per channel at full audio duration, each word carries `channel_index`. So one stereo-or-wider file with the mic on one channel and Discord on another would work, or separate per-track files. Cost multiplies by the track count. Discord is itself a mix of several friends, so a Discord track still needs diarization; only the local mic is a clean single voice. Per-track input would therefore isolate one person (the recorder), not everyone.

## What it means for asking the group

- Everyone on Steam Game Recording: nothing to change in settings, the option does not exist. Moving to OBS or NVIDIA overlay is a recorder switch, not a setting.
- Only the recording player's own mic can be cleanly separated; the other friends arrive mixed in the Discord track. The group would only need to separate where that matters: one track per player recording would give "who is the recorder talking" for free.
- Naming is already 91% accurate on the mixed track (#17), so the gain is accuracy at the margin, against a recorder change, a SteamReplay change, a Fireshare change and a multiplied Scribe bill.

## Open items

- No quoted Valve primary source for "single track"; confirm in the Steam client's Game Recording settings screen (Audio section) and with a real `session.mpd`.
- AMD page was not fetched directly.
