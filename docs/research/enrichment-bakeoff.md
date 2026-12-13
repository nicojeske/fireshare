# Enrichment bake-off (2026-12-13)

Resolves *Bake-off: test enrichment candidates on the evaluation set* (nicojeske/fireshare#18).
Scripts: [`docs/research/bakeoff/`](bakeoff/). Raw clips, Transcripts, label sheets and Clip Contexts stay local
(the repo is public); only scores, costs and method live here.

## Setup

- **Clips:** the 11-clip evaluation set from *Measure the library and pick an evaluation set* (547 s of audio), plus the
  whole Gaming night of 2026-11-20 (22 clips, 4 overlap with the set): 29 clips, 900 s.
- **Inputs:** 16 kHz mono WAV (local), 32 kbit/s Opus (cloud STT), 1280-wide 10 fps H.264 proxy with mono audio (video models).
- **Cloud access:** everything through OpenRouter with `provider.data_collection: deny`, except Scribe v3, which is not on
  OpenRouter and ran on the ElevenLabs API directly. ElevenLabs zero-retention mode is enterprise or trial only, so v3 ran with normal retention.
- **Ground truth:** "I draft, you correct" label sheets. The human named the Speakers, kept the correct Key Moment(s)
  and judged each clip, but did **not** correct transcript words. One clip of a blind Scribe v2 vs v3 A/B sheet was answered.
  So there is **no word error rate against truth**. Transcription is compared by agreement between systems and by name/term hits.
  Drafts came from Scribe v2, which biases those comparisons toward Scribe.

## Transcription and diarization

| System (route) | Speakers + word times | Mean WER vs others | Words | Name mentions | $/h audio |
|---|---|---|---|---|---|
| Scribe v2 (OpenRouter) | yes | 0.32 | 868 | 20 | 0.22 |
| Scribe v2 + keyterms | yes | 0.33 | 872 | 22 | ~0.26 |
| Scribe v3 + keyterms (ElevenLabs, de + en secondary) | yes | 0.34 | 881 | 20 | ~0.24 |
| Scribe v3 (ElevenLabs) | yes | 0.35 | 912 | 20 | 0.20 |
| Voxtral Small Transcribe 3 (OpenRouter) | segments only, no speakers | 0.39 | 776 | 12 | 0.24 |
| local turbo-german + vocabulary prompt | words, no speakers | 0.41 | 781 | 15 | CPU only |
| AssemblyAI Universal-3.6 Pro (OpenRouter) | words, no speakers | 0.42 | 747 | 14 | 0.30 |
| local turbo-german | words, no speakers | 0.44 | 742 | 13 | CPU only |
| Gemini 3.5 Transcribe (OpenRouter) | words, no speakers | 0.55 | 635 | 9 | per token |

- **Through OpenRouter only Scribe returns Speakers.** AssemblyAI (Sync API) accepts but ignores `speaker_labels`, and
  Gemini Transcribe and Voxtral reject diarization. The unified `diarize` flag works only for Scribe.
- **Scribe v2 vs v3: a tie.** They agree with each other more than with anything else. In the blind A/B (one clip,
  9 spots) v3 won 3, v2 won 2, and 4 were ties. v3 adds German + English secondary language mode and `infer_speaker_names`;
  v2 is reachable through OpenRouter.
- **Speakers:** the human mapped Scribe's diarized labels to people on all 11 clips without moving a line
  (2 to 3 Speakers per clip). That is weak evidence, but nothing contradicts it.
- **`infer_speaker_names` (v3):** named someone in 4 of 11 clips; 3 of 5 names were right; the misses were a game
  character ("Foxy") and an unknown name. Usable only as a suggestion.
- **Keyterms** barely matter here (+2 name mentions on v2, none on v3). The vocabulary prompt helps the local model slightly.
- **Scribe tags laughter** (`[lacht]`) as audio events, free with the Transcript.
- **Local pyannote community-1 was not run:** no Hugging Face token was available. Local diarization stays unmeasured.

### Local CPU cost

- faster-whisper with `primeline/whisper-large-v3-turbo-german` converted to CTranslate2 int8, VAD on, word timestamps:
  **RTF 0.09 on 8 threads** of a Ryzen 9 9950X3D, 1.5 GB peak RSS, model load 0.2 s (cached). The vocabulary prompt adds 17 %.
- The production node is a Ryzen 9 5950X (Zen 3, no AVX-512). The same ffmpeg/x264 job ran 2.1x slower there
  (single-thread Python 2.6x; hardware SHA equal). **Plan for RTF about 0.25 on the server, 8 threads:** about 35 min
  for the 2.2 h backfill, about 3 min per week (about 9 min of new audio per week).

## Visual and overall understanding

One call per clip, shared JSON schema (summary, time-coded visual events, Key Moment, HUD, audio cues). Gemini models
get the proxy video with sound. Haiku gets one frame per 2 s plus the Scribe Transcript.

| Model | Kept by human (of 11) | Payoff within ±2 s of kept moment | Mean span IoU | $/h footage |
|---|---|---|---|---|
| Gemini 3.8 Flash | **11** | reference | reference | 0.44 |
| Gemini 3.5 Flash-Lite | 5 | 6/11 | 0.65 | 0.15 |
| Claude Haiku 5.5 (frames + Transcript) | 3 | 4/11 | 0.40 | 0.14 |
| Gemini 4 Hydrogen | not shown to human | 7/11 | 0.59 | 1.36 |
| Gemini 4 Neon | not shown to human | 6/11 | 0.61 | 3.26 |
| Qwen 3.8 Omni Flash | not shown to human | 4/10 (one clip never answered) | 0.39 | 0.46 |

- **Gemini 3.8 Flash wins.** Its moment was kept on every clip, and its summaries read the situation right (for example, who
  complains about what). Backfill about $1, about $0.07 per week.
- **Gemini 4** costs 3 to 7 times more and agrees less with the human-approved moments. That is not proof of worse output
  (the human never saw them), but there's no evidence that paying more helps.
- **Qwen 3.8 Omni Flash:** slow (about 60 s per clip), returned empty or unparseable replies on several clips, and is not
  cheaper in practice because it uses many tokens per clip.
- **Flash-Lite** sometimes answers in English and places moments loosely. **Haiku on frames** misses what happens between frames.
- All models returned usable time-coded events (kill, death, fail, reaction) and a HUD read. The Bodycam game has no HUD,
  and the models said so.

## Audio cues

- ffmpeg `ebur128` loudness jumps plus YAMNet: **2.1 s for 547 s of audio** (about 260x realtime), effectively free.
- Laughter sources mostly disagree: Scribe tagged 25 laughs; YAMNet matched 4 of its 20 detections, and Gemini 3.8 Flash matched
  5 of its 13 (within ±1.5 s). YAMNet gave **no false laughter on the loudest shooter clip**, but missed most laughs.
- A laugh (any source) falls inside the human-kept Key Moment in 9 of 11 clips.
- Takeaway: keep loudness jumps (free) and Scribe's laughter events (free with the Transcript). YAMNet adds little; Gemini's
  audio cues come free with the visual call.

## Duplicate POVs

- The plan was audio cross-correlation. **It does not work on these clips.** An energy envelope ranked the two known pairs 91st
  and 362nd of 406 pairs. Multi-band onset Pearson ranked them 7th and 212th, both with wrong offsets.
- Exact transcript 3-gram matching misses them too (one POV says "Das ist natürlich inconvenient", the other
  "Das wäre natürlich inconvenient"). Its best hit was a false positive.
- Why: the pairs share only a few seconds, the clips are trimmed differently, and each POV carries mostly its recorder's own mic.
  The shared line in pair B puts the true offset at about 5.5 s; pair A shows no consistent offset.
- Consequence: no reliable offset, so no POV cuts. Duplicate candidates come from matching titles plus the same Gaming night,
  and the LLM or human picks one POV.

## Spend

$1.17 on OpenRouter ($0.95 visual, $0.22 transcription) and 27 min of audio on ElevenLabs (Scribe v3) for the whole bake-off, including all variants and the night's
Clip Contexts. A full production backfill with the winners (Scribe plus Gemini 3.8 Flash) is about **$0.50 transcription + $1 visual**,
and then about **$0.10 per week**.
