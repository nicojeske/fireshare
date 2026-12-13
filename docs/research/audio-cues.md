# Cheap audio cues for funny moments (ticket #9)

Question: which cheap audio signals can flag likely funny or hype moments in a Clip on CPU, as time-coded cues alongside the Transcript? Audio is one mixed track (game, mic, Discord), mostly German speech.

Note: `GLOSSARY.md` does not exist yet on `main`; terms (Clip, Transcript, Speaker, Enrichment, Clip Context) are taken from map #5.

Evidence grading used below: **[primary]** read in the vendor doc, model card, repo or paper; **[inferred]** my own arithmetic or reasoning from primary facts; **[measured]** run locally by me; **[thin]** little or no direct evidence.

## Summary

- **No source I found evaluates any of these cues on mixed gaming audio.** Every reliability statement below is extrapolated from noisy in-the-wild audio (AudioSet) or other domains. This is the main evidence gap.
- Loudness peaks via ffmpeg `ebur128` are effectively free and need no model, but cannot tell a scream from an explosion.
- A pretrained AudioSet tagger (YAMNet, PANNs) gives time-coded `Laughter`, `Shout`, `Yell`, `Screaming`, `Cheering`, `Explosion`, `Gunshot` scores, cheap on CPU. Laughter precision in noise is mediocre, and game sounds are exactly the "other noise" these models are weak against.
- Transcription models mostly do not give laughter tags for free: Whisper does not (it suppresses non-speech annotations); ElevenLabs Scribe does (`tag_audio_events`), but only as a paid cloud call.
- An audio-capable LLM (Gemini) can read the mixed track directly for about 1,920 tokens per minute of audio, which is cheap in money; it is the best-supported "judge" option but has no published laughter-accuracy evidence either.

## 1. Loudness and energy (ffmpeg, librosa)

- ffmpeg's `ebur128` filter logs Momentary (400 ms window), Short-term (3 s) and Integrated loudness by default at 10 Hz; with `metadata=1` it emits 100 ms frames with loudness info in metadata keys prefixed `lavfi.r128.`; a `peak` option adds peak measurement. [primary: https://ffmpeg.org/ffmpeg-filters.html#ebur128-1]
- Cost: I ran `ebur128=metadata=1:peak=true` over 10 minutes of synthetic noise at 48 kHz with ffmpeg n9.1: 0.87 s wall, about 734x realtime. [measured; synthetic input, but the filter cost is signal-independent; real clip decode adds a bit]
- What it detects: loud moments. What it cannot do: tell speech from game audio. A shout, a grenade and a music sting all spike M/S loudness. A useful derived feature is a *relative* rise (momentary minus a rolling median over e.g. 10 s), which flags sudden jumps rather than uniformly loud games. [inferred]
- Excitement via pitch and volume of commentators is an established approach in esports/sports-highlight work, but those cases have clean commentary audio. A web search surfaced an eSports paper using caster pitch and volume, and Ringer's York PhD thesis on multimodal livestream highlights (audio arousal features). I could not read their full text, so treat as pointers, not verified evidence. [thin: https://etheses.whiterose.ac.uk/32406/]
- librosa RMS/pitch would be similarly cheap; I found no primary source quantifying it for this case, and pitch tracking on a mix of mic + game + Discord is unreliable in principle. [inferred]

## 2. AudioSet event taggers (YAMNet, PANNs, AST, BEATs, CLAP)

All are trained on AudioSet (or, for CLAP, audio-text pairs), whose ontology includes `Laughter` with children Baby laughter, Giggle, Snicker, Belly laugh, Chuckle/chortle. [primary: https://research.google.com/audioset/ontology/laughter_1.html]

| Model | Output / time resolution | Size and cost evidence | AudioSet mAP | Licence |
|---|---|---|---|---|
| YAMNet | 521 classes; 0.96 s frames, 50 % overlap (hop 0.48 s); 16 kHz mono | ~3.7 M weights, 69.2 M multiplies per 0.96 s frame; no timing benchmark given | 0.306 (balanced, 521 classes) | Apache 2.0 (tensorflow/models repo LICENSE; the YAMNet folder shows no separate licence text) |
| PANNs (Cnn14 etc.) | 527 classes; `DecisionLevelMax` variant gives frame-wise detection | No CPU numbers in repo; README only shows GPU use and 3-7 day V100 training | Cnn14 0.431; Cnn14_16k 0.438; DecisionLevelMax 0.385 | MIT (repo) |
| AST (MIT/ast-finetuned-audioset) | clip-level tags over a spectrogram | 86.6 M params | not on model card | BSD-3-Clause |
| BEATs | AudioSet fine-tuned checkpoints (OneDrive links) | not on repo page | numbers only in images | unilm repo root is MIT; README defers to a LICENSE file, so checkpoint terms need checking [thin] |
| LAION CLAP (clap-htsat-unfused) | zero-shot over free-text labels | params not on card | n/a | Apache 2.0 |

Sources: YAMNet README https://github.com/tensorflow/models/blob/master/research/audioset/yamnet/README.md ; class map https://github.com/tensorflow/models/blob/master/research/audioset/yamnet/yamnet_class_map.csv ; PANNs repo https://github.com/qiuqiangkong/audioset_tagging_cnn and paper https://arxiv.org/abs/1912.10211 ; AST card https://huggingface.co/MIT/ast-finetuned-audioset-10-10-0.4593 ; BEATs https://github.com/microsoft/unilm/tree/master/beats ; CLAP https://huggingface.co/laion/clap-htsat-unfused. [primary]

Useful YAMNet class indices: 13 Laughter, 14 Baby laughter, 15 Giggle, 16 Snicker, 17 Belly laugh, 18 Chuckle/chortle, 6 Shout, 8 Whoop, 9 Yell, 11 Screaming, 61 Cheering, 62 Applause, 420 Explosion, 421 Gunshot. [primary: class map CSV]

CPU cost per clip-minute:
- YAMNet: 69.2 M multiplies per frame at one frame per 0.48 s is about 144 M multiply-adds per second of audio, i.e. under 10 GMACs per clip-minute, trivially small on a modern CPU. No vendor timing is published. [inferred from primary figures]
- PANNs Cnn14 and AST (86.6 M params) are far heavier than YAMNet but I found no primary CPU benchmark; for a library under 500 clips a one-off backfill is plausible but unmeasured. [thin]

Reliability:
- AudioSet mAP is averaged over all classes and measured on weakly labelled 10 s YouTube clips, so it says little about 1 s-resolution laughter in a game mix. [inferred]
- The dedicated study in section 3 shows laughter detection degrades sharply with background noise.
- Game false positives: `Explosion`, `Gunshot` and `Screaming` classes exist, which helps *separate* them from laughter when scored jointly. No source tests whether game SFX or voice-chat artefacts trigger `Laughter`. [thin]
- Language: laughter and shouting are largely non-lexical, so German is not obviously a problem; AudioSet is mainly YouTube with English-centric content. [inferred, thin]

## 3. Dedicated laughter detector (Gillick et al.)

- `jrgillick/laughter-detection`: MIT licence, PyTorch, ResNet-based; default threshold 0.5, minimum laugh length 0.2 s; repo gives no speed figure; tested stack is old (Python 3.6, PyTorch 1.3.1, librosa 0.8.1) so expect porting work. [primary: https://github.com/jrgillick/laughter-detection]
- Paper (Interspeech 2021, "Robust Laughter Detection in Noisy Environments"): models that work in controlled conditions perform much worse with background noise. On their newly annotated AudioSet test set (in-the-wild; 1000 laughter clips plus 1000 negatives), frame-level Table 2: the older baseline trained on Switchboard has precision 0.224, recall 0.901, F1 0.359; their ResNet with augmentation has precision 0.508, recall 0.759, F1 0.608. [primary: https://www.isca-archive.org/interspeech_2021/gillick21_interspeech.pdf]
- Reading: even the best in-the-wild laughter detector there is about 50 % precise per frame, on YouTube noise that is probably milder than a game mix. Expect noticeable false positives on a mixed gaming track. [inferred]

## 4. Shouting and excitement via speech-emotion models

- emotion2vec+ (MIT badge on the repo, "model-license" on Hugging Face, so verify): base about 90 M, large about 300 M params; 9 classes (angry, disgusted, fearful, happy, neutral, other, sad, surprised, unknown); fine-tuned on pseudo-labelled data; the card does not list training languages and says data details are "to be announced". [primary: https://github.com/ddlBoJack/emotion2vec , https://huggingface.co/emotion2vec/emotion2vec_plus_large]
- Problems for this use: it assumes near-clean single-speaker speech, while our track is a mix with game audio and overlapping Speakers; its classes are dialogue emotions rather than "funny"; no German evidence on the card; it would have to run on diarized segments, not on the raw mix. [inferred; thin]
- Verdict: weaker value than the tagger's Shout/Yell/Screaming/Laughter scores for the price. Not recommended for v1.

## 5. Non-speech tags from transcription models

- **Whisper (open weights, Apache 2.0):** the tokenizer's `non_speech_tokens` list exists to *suppress* annotations such as `( SPEAKING FOREIGN LANGUAGE )` and `[DAVID]`, plus bracket and music-note symbols; there is no laughter token. [primary: https://github.com/openai/whisper/blob/main/whisper/tokenizer.py] The model card warns of hallucinated text and repetition, worse in lower-resource languages. [primary: https://huggingface.co/openai/whisper-large-v3] A community thread describes junk outputs on silence and music ("Thank you for watching" etc.), mitigated by VAD and `no_speech_prob` filtering. [informal: https://github.com/openai/whisper/discussions/928] So do not expect laughter tags from Whisper, and do not derive cues from its text on game music.
- FFmpeg now ships a `whisper` filter built on whisper.cpp, so ASR could run inside the ffmpeg pipeline Fireshare already uses; same Whisper behaviour. [primary: https://ffmpeg.org/ffmpeg-filters.html, filter "whisper"]
- **ElevenLabs Scribe:** `tag_audio_events` "tags audio events such as (laughter) and (footsteps)"; response items are typed `word` / `spacing` / `audio_event`; German is in the top accuracy tier (at most 5 % WER) on the capabilities page; `diarize` supports up to 32 speakers; billing is per hour of audio, no rate on that page. [primary: https://elevenlabs.io/docs/api-reference/speech-to-text/convert , https://elevenlabs.io/docs/capabilities/speech-to-text] The default of `tag_audio_events` is not stated on the API page. Price, event timestamp precision and laughter accuracy on game mixes are not documented. [thin]
- Upshot: if cloud transcription with diarization is chosen anyway (separate ticket), Scribe's audio events are a near-free by-product to evaluate. They are not a reason on their own to pick a vendor.

## 6. Audio-capable LLM judging (Gemini) versus explicit cues

- Gemini audio understanding: describes/summarises audio, transcribes, diarizes, detects "emotion in speech and music", understands non-speech sound (docs examples: birdsong, sirens), references segments by `MM:SS`; about 32 tokens per second (1,920 per minute); audio downsampled to 16 Kbps and multichannel merged to one; inline limit 20 MB, Files API above; `start_offset`/`end_offset` to analyse a slice. [primary: https://aistudio.google.com/docs/audio (redirect from ai.google.dev)]
- Money: audio is billed as input tokens. Input prices per 1 M tokens on the pricing page: Gemini 2.5 Flash-Lite $0.30, 3.5 Flash-Lite $0.30, 3.1 Flash-Lite $0.50, 3 Flash Preview $1.00, 3.6/3.8 Flash $0.75 until 31 Dec 2026 then $1.50. [primary: https://aistudio.google.com/docs/pricing; the page showed no separate audio rate for several models and my read was truncated before the 2.5 Flash section] At 1,920 tokens per minute that is about $0.0006 per audio minute at $0.30 and about $0.0029 at $1.50, roughly $0.035 to $0.17 per audio hour, plus output tokens. [inferred; check current rates]
- Compared with explicit cues: the LLM hears laughter, tone and game context together and can reason about the Transcript, with no hand-tuned thresholds. Costs: cloud-only (friends' voices leave the server, see the consent item in map #5), non-deterministic, no vendor accuracy figure for laughter or humour, and timestamps are model-generated so second-level precision is unverified. [thin]
- Explicit cues are deterministic, local and re-runnable for free (fits the re-enrichment lifecycle), but noisy alone. Best use: hints in the LLM prompt (time-coded cue list next to the Transcript), or a pre-filter choosing which windows to send to an audio LLM.

## Recommendation

1. **Always compute** (free, local): per-100 ms momentary loudness via `ebur128=metadata=1:peak=true`, stored as a coarse series, plus derived "loudness jump" events. About 700x realtime; no new dependency since Fireshare already uses ffmpeg.
2. **Add YAMNet** (Apache 2.0, about 3.7 M weights) as the first model: emit time-coded scores for Laughter (13-18), Shout/Yell/Screaming (6, 9, 11), Cheering/Applause (61, 62) and Explosion/Gunshot (420, 421) at a 0.48 s hop; keep peaks over a threshold, merged into events of about 1-3 s; use explosion/gunshot scores as a veto or flag. Treat cues as **hints with a confidence, never as truth.**
3. **Do not** rely on Whisper for laughter tags, and skip speech-emotion models for v1.
4. **Judge with an LLM from Transcript plus cue list**; for shortlisted candidate windows optionally send the 10-30 s audio slice to an audio-capable model (cents per audio hour). Validate on a hand-labelled set before trusting any cue.
5. If cloud transcription is picked anyway, test ElevenLabs `tag_audio_events` as a cross-check, not as the only source.
6. Defer Gillick's laughter detector unless YAMNet laughter proves inadequate: better laughter-specific design but porting risk and only about 0.5 precision in noise.

## Open questions

- No evaluation on mixed gaming audio exists in what I found. Build a small labelled set (say 20 to 30 Clips with funny moments marked by hand) and measure each cue's precision and recall. This is the decision-critical gap.
- Do game explosions, voice-chat artefacts or Discord join/leave sounds trigger YAMNet `Laughter` in practice? Needs a quick experiment.
- Real CPU timings for YAMNet, PANNs Cnn14 and AST on the production server (none published).
- BEATs checkpoint licence (README defers to a LICENSE file; checkpoints are on OneDrive).
- Does Gemini return reliable second-level timestamps for laughter? Test it, and compare against the cue list.
- ElevenLabs: price per hour, default of `tag_audio_events`, event timestamp granularity.
- Could mic and Discord be captured as separate tracks, which would make cues much cleaner? A capture-side question.
- Where cues are stored: a per-Clip time-coded list in Clip Context next to the Transcript (schema belongs to the spec stage).
