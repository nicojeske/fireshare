# Transcription and diarization for German speech on one mixed track: CPU-local vs cloud

Research for ticket #6 (parent map #5). Date of research: 2026-12-13. Terms follow the ticket and map (Clip, Transcript, Speaker, Enrichment). `GLOSSARY.md` does not exist on `main` yet.

**Question.** Which setup yields usable German Transcripts, split by Speaker, from a Clip's single mixed audio track (game, mic, Discord voices), with word-level timestamps, on a CPU-only server with a library under 500 clips?

**Method and honesty note.** Every claim below was read from a first-party page (vendor docs/pricing, model cards, repos) on the date above and is linked. Items marked **[derived]** are my arithmetic from cited numbers. Items marked **[thin]** have no primary evidence. Two gaps matter most and are flagged repeatedly: (1) no vendor or model card publishes accuracy on *noisy gaming audio with game terms*, and (2) no primary source gives an x86 CPU real-time factor for large-v3-turbo or for pyannote. Both need a local bake-off on real Clips (see Open questions).

## 1. Summary table

| Option | Where | German | Diarization | Word timestamps | Price per audio hour | 10 h backfill | 1 h/week (52 h/yr) |
|---|---|---|---|---|---|---|---|
| ElevenLabs Scribe v3 (batch) | cloud | yes, German in top accuracy tier for Scribe v2 | yes, up to 32 speakers | yes | $0.20 (+$0.05 keyterm prompting) | $2.00 | $10.40 |
| AssemblyAI (Universal-2 + diarization) | cloud | Universal-2 is the documented fallback for languages outside the 32 of STT-3.7; German on STT-3.7 unconfirmed [thin] | yes, add-on | not verified on the pricing page [thin] | $0.15 + $0.02 = $0.17 | $1.70 | $8.84 |
| Deepgram Nova-3 multilingual | cloud | yes (`de`) | included free, pre-recorded | not verified [thin] | $0.312 ($0.0052/min) | $3.12 | $16.22 |
| OpenAI `gpt-transcribe` | cloud | multilingual, no list or WER given [thin] | not documented | not documented | $0.27 ($0.0045/min) | $2.70 | $14.04 |
| OpenAI `gpt-4o-transcribe-diarize` | cloud | yes | yes, segment-level, up to 4 known speakers | segment only | about $0.36 (third-party figure $0.006/min) [thin] | about $3.60 | about $18.72 |
| Gemini Flash-Lite via prompt | cloud | yes | prompted labels, not a native feature | prompted `MM:SS`, accuracy unstated | audio input about $0.035 plus text output tokens **[derived]**; free tier $0 | under about $1 | under about $5 |
| pyannoteAI hosted diarization (+ own STT) | cloud | n/a (diarization only) | yes | n/a | EUR 0.112 diarization only | EUR 1.12 | EUR 5.82 |
| Azure Speech | cloud | not verified | batch includes diarization on commitment tiers | not verified | price blank on the page [thin] | unknown | unknown |
| faster-whisper large-v3-turbo(-german) + WhisperX alignment + pyannote community-1 | local CPU | yes, fine-tune beats base on German | yes, CC-BY-4.0, gated | yes (wav2vec2 alignment or `word_timestamps`) | $0 marginal; CPU time only | about 5-10 CPU-hours **[derived, thin]** | about 0.5-1 CPU-hour per week |

## 2. Cloud options

### ElevenLabs Scribe
- Batch Scribe v3/v2 price: $0.20/hour, billed per second, no minimum; keyterm prompting adds $0.05/hour. Diarization has no separate line item on the pricing page. [pricing](https://elevenlabs.io/pricing/api)
- Diarization up to 32 speakers; word-level timestamps with start/end per word; audio events (laughter, applause) returned as `audio_event`; files up to 5 GB / 15 h; multichannel up to 5 channels (not useful for us, the track is one mixed channel). [docs](https://elevenlabs.io/docs/capabilities/speech-to-text)
- German is listed in the "Excellent (at most 5% WER)" tier for Scribe v2, but the page does not name the dataset, and gives no German-specific FLEURS number. [docs](https://elevenlabs.io/docs/capabilities/speech-to-text)
- Gaming-noise robustness: **[thin]**, no source. The audio-event tagging is relevant because game sound effects may be tagged instead of hallucinated as words, but that is untested.

### AssemblyAI
- Universal-2 pre-recorded $0.15/hour; async diarization add-on +$0.02/hour on AssemblyAI-STT-3.7 and Universal-2; Universal-3.5 Pro $0.21/hour is deprecated and routes to STT-3.7; $50 free credit on signup. [pricing](https://www.assemblyai.com/pricing)
- STT-3.7 covers 32 languages; the pricing page does not confirm German is among them and names Universal-2 as the fallback for languages outside the 32. Check the language-support page before committing. [pricing](https://www.assemblyai.com/pricing) **[thin]**

### Deepgram
- Nova-3 Multilingual pre-recorded $0.0052/min pay-as-you-go ($0.0043 Growth); diarization included for pre-recorded; $200 free credit. [pricing](https://deepgram.com/pricing)
- German is supported on Nova-3 (`de`, `de-DE`, `de-AT`, `de-CH`) in monolingual and multilingual modes. The `multi` code-switching option is listed only for `nova-3-medical`, so mixed German/English handling on general Nova-3 is unconfirmed. [languages](https://developers.deepgram.com/docs/models-languages-overview) **[thin]**

### OpenAI
- `gpt-transcribe` is $0.0045/min; `gpt-4o-transcribe` and Whisper are listed at $0.006/min. [pricing](https://developers.openai.com/api/docs/pricing), [model page](https://developers.openai.com/api/docs/models/gpt-transcribe)
- The model page for `gpt-transcribe` documents no diarization, timestamps, language list or WER. It accepts multiple language hints for code-switching. [model page](https://developers.openai.com/api/docs/models/gpt-transcribe)
- `gpt-4o-transcribe-diarize` returns `diarized_json` with `speaker`, `start`, `end` per segment, maps up to four known speakers from 2-10 s reference clips, needs `chunking_strategy` for audio over 30 s, 25 MB upload limit, no prompts. It documents **segment-level** times only; word-level timestamps are documented only for `whisper-1`. The guide marks it **deprecated, shutting down 2027-02-26**, and recommends `gpt-transcribe`. [speech-to-text guide](https://developers.openai.com/api/docs/guides/speech-to-text)
- Its per-minute price is not on the official pages I could read (a third-party aggregator says $0.006/min). **[thin]**
- Verdict: do not build on the diarize model (sunset date), and `gpt-transcribe` has no documented diarization. OpenAI is the weakest fit for the "split by Speaker with word times" need.

### Google Gemini
- Audio is 32 tokens/s (1,920 tokens/min), up to 9.5 h per prompt. Diarization and timestamps are achieved by prompting with a structured-output schema (speaker, `MM:SS` timestamp, content); there is no dedicated parameter, and the page states no timestamp accuracy and says to verify. [audio docs](https://aistudio.google.com/docs/audio)
- Paid audio input per 1M tokens: Gemini 3.5 Flash-Lite $0.30, 3.1 Flash-Lite $0.50, 3 Flash Preview $1.00, 2.5 Flash-Lite $0.30; free tier is free of charge for those models. [pricing](https://aistudio.google.com/docs/pricing)
- **[derived]** 1 h = 115,200 audio tokens = about $0.035 at $0.30/M, plus output tokens (the text Transcript; the output price was not in the part of the page I read).
- Caveats: timestamps resolve to the second at best, not word level, so it cannot drive word-accurate cuts; free-tier data terms were not checked. It does, however, have the lowest cost and could also be the summary/visual LLM in later tickets.

### Azure Speech
- Batch and fast transcription list "$- per hour" (prices blank in the captured page), diarization included in batch on commitment tiers; German not confirmed on that page. [pricing](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/) **[thin]** No further evaluation: it adds an Azure account for no evident advantage.

### pyannoteAI hosted
- Developer plan EUR 19/month including EUR 19 usage credit; batch diarization about EUR 0.112/hour, STT orchestration EUR 0.168/hour; page is internally inconsistent (precision-2 vs precision-3 naming). [pricing](https://www.pyannote.ai/pricing) **[thin]** Relevant only as a diarization-only hybrid (local Whisper + hosted diarization); the plan minimum exceeds our whole usage.

## 3. CPU-local options

### ASR models
- **faster-whisper** (MIT): CTranslate2 backend; supports large-v2/v3, distil-large-v3 and turbo; `word_timestamps=True`; Silero VAD via `vad_filter`. Its only CPU benchmark is for the *small* model: 13 min audio on an i7-12700K with 8 threads takes 1m42s at int8 (RTF about 0.13), 51 s with `batch_size=8` (RTF about 0.065). There are no CPU timings for large-v3-turbo or distil models in the README. [repo](https://github.com/SYSTRAN/faster-whisper)
- **large-v3-turbo** (MIT): large-v3 with decoder layers cut from 32 to 4, 809M parameters; the card says "minor quality degradation", warns of hallucination and repetition, and gives no German WER. [model card](https://huggingface.co/openai/whisper-large-v3-turbo) The only timings I found are GPU (RTX 2080 Ti: 13 min in about 19 s for turbo vs 2m23s for openai large-v3). [HF discussion](https://huggingface.co/deepdml/faster-whisper-large-v3-turbo-ct2/discussions/3)
- **German fine-tunes**: `primeline/whisper-large-v3-turbo-german` (Apache-2.0, 809M) scores overall WER 2.63 vs 3.65 for base turbo and 3.28 for large-v3 across Tuda-De, Common Voice 19, MLS; Tuda-De 6.44 vs 8.30 base. These are clean read-speech sets, not gaming audio. [card](https://huggingface.co/primeline/whisper-large-v3-turbo-german) A distilled `primeline/distil-whisper-large-v3-german` (756M, Apache-2.0) exists but the card gives no WER or speed numbers. [card](https://huggingface.co/primeline/distil-whisper-large-v3-german) `aTrain-core/distil-whisper-large-v3-de-kd` reports 6.32 normalized WER on its own Common Voice 15 German eval, without a teacher baseline. [card](https://huggingface.co/aTrain-core/distil-whisper-large-v3-de-kd) Whether these ship as CTranslate2 or ggml files is not stated on the primeline card (third-party `cstr/...-ggml` and `-int8_float32` conversions exist).
- **whisper.cpp** (MIT): CPU-first, quantization, large-v3-turbo downloadable, experimental `-ml 1` word timestamps; `tinydiarize` is experimental, English-only (`small.en-tdrz`) and only marks speaker turns, so it is not a diarizer for us. No throughput numbers in the README. [repo](https://github.com/ggml-org/whisper.cpp)
- **NVIDIA Canary-1B-v2** (CC-BY-4.0): supports German with word timestamps, but optimized for NVIDIA GPUs, needs at least 6 GB RAM, and word timestamps need NeMo main branch; no CPU numbers. Skip for a CPU box. [card](https://huggingface.co/nvidia/canary-1b-v2) **[thin]**

### Diarizers
- **WhisperX** (BSD-2-Clause): wraps faster-whisper plus wav2vec2 forced alignment plus pyannote; runs on CPU (`--device cpu --compute_type int8`); default alignment models cover en/fr/de/es/it; it states "Overlapping speech is not handled particularly well" and "Diarization is far from perfect". [repo](https://github.com/m-bain/whisperX)
- **pyannote `speaker-diarization-community-1`** (CC-BY-4.0, "will always remain freely accessible"): the repo is public but you must accept the conditions and share your HF info, then use an HF token. Returns `exclusive_speaker_diarization`, designed for aligning with ASR timestamps; supports `num_speakers`/`min_speakers`/`max_speakers`. DER (no collar, overlap included): AMI-IHM 17.0, AMI-SDM 19.9, DIHARD3 20.2, VoxConverse 11.2, Ego4D 46.8, AVA-AVD 44.6 (the last two are the closest to noisy, far-field, real-world audio and are poor). [card](https://huggingface.co/pyannote/speaker-diarization-community-1) Speed: only H100 numbers are published (31-37 s per audio hour for community-1); no CPU RTF. [repo](https://github.com/pyannote/pyannote-audio) **[thin]**
- **NVIDIA Sortformer (streaming 4spk v2)** (CC-BY-4.0): max 4 speakers, mainly English-trained, may degrade on noisy or out-of-domain audio, no CPU figures, streaming checkpoint only. Not a fit. [card](https://huggingface.co/nvidia/diar_streaming_sortformer_4spk-v2) **[thin]**

### CPU real-time factor (the evidence is thin, read carefully)
- Measured, primary: faster-whisper *small* int8, 8 threads: RTF 0.13 unbatched, 0.065 batched (source above).
- Not measured anywhere I could find: turbo or distil on x86 CPU, wav2vec2 alignment, pyannote on CPU.
- **[derived, unverified]** large-v3-turbo keeps the full large-v3 encoder, so CPU cost is dominated by the encoder and is several times that of small. A planning range of RTF 0.5-1.0 on 8 cores for ASR alone, plus pyannote and alignment, is my extrapolation, not a source. At that range, 10 h of Clips is roughly 5-10 CPU-hours (plus diarization), and 1 h/week is under an hour of CPU per week, fine as a queued background job following the `TranscodeJob` pattern. For 30 s to 3 min Clips, per-job model load time (several seconds, a few GB RAM) matters more than the audio length, so keep a resident worker.
- Local cost is thus electricity plus RAM, not dollars.

## 4. Quality on this specific input

- **Noisy game audio, German with English terms:** no primary benchmark exists for either. Vendors and model cards report clean-speech sets (FLEURS, Common Voice, Tuda-De, MLS). Whisper-family models can emit text that was not spoken (stated in the turbo card), the main risk with game audio; VAD filtering in faster-whisper mitigates it. Scribe's audio-event tagging and keyterm prompting ($0.05/h, for game names) are the only vendor features aimed at this. **[thin]**
- **Diarization on a mixed track:** the hard parts are (a) overlapping talk, flagged as weak in WhisperX and in pyannote's own far-field numbers (Ego4D 46.8, AVA-AVD 44.6 DER), and (b) Discord voices reaching the mix through the uploader's speakers vs the mic. Cloud vendors publish no equivalent DER numbers on comparable audio. Short Clips (30 s to 3 min) with 2-4 speakers who each talk for few seconds make clustering unstable. **[thin]**
- **Naming Speakers as users:** OpenAI's known-speaker references (max 4, 2-10 s samples) are the only vendor-native mechanism found, but that model is being retired. With pyannote, speaker embeddings could be matched against per-user voice samples; pyannoteAI advertises voiceprint identification in its trial FAQ. Not evaluated here (candidate for another ticket).

## 5. Licensing and privacy
- Open weights are permissive: faster-whisper MIT, whisper.cpp MIT, turbo MIT, primeline fine-tunes Apache-2.0, WhisperX BSD-2-Clause, pyannote community-1 CC-BY-4.0 (attribution required).
- pyannote community-1 is gated: every deployment needs a Hugging Face account, accepted conditions, and a read token; the weights can then be cached in the image or volume so runtime does not need HF.
- Cloud: friends' voices leave the server. Retention terms were not verified for any vendor in this pass. This ties to the open consent question on the map. **[thin]**

## 6. Is cloud worth it?

Cost is not the deciding factor: at 10 h backfill the whole range is about $1.70-$3.60 and the ongoing 1 h/week is about $9-$19 per year **[derived]**. The real trade-offs are:

| Axis | Local CPU (WhisperX stack) | Cloud (Scribe / AssemblyAI) |
|---|---|---|
| Money | $0 | about $2-4 backfill, about $10-16/yr |
| Setup/ops | heavy: three models, HF token, RAM, CPU contention with transcoding | one HTTPS call |
| Diarization quality | pyannote community-1, middling on noisy audio, weak on overlap | unpublished for our audio [thin] |
| Word timestamps | yes (alignment) | Scribe yes; others [thin] |
| Privacy | stays on box | friends' voices leave the box |
| Latency per Clip | minutes on CPU | seconds |
| Lock-in/sunset risk | none | real: OpenAI deprecating its diarize model; AssemblyAI deprecating Universal-3.5 Pro |

There is no primary evidence that cloud beats local on *quality for this audio*; the case for cloud rests on ops simplicity and cheap diarization, not on proven accuracy. A small bake-off settles it.

## 7. Recommendation

1. **Design the Enrichment step behind a provider interface** (audio in, `[{speaker, start, end, words[{text,start,end}]}]` out), because vendors churn (OpenAI diarize sunset 2027-02-26, AssemblyAI model deprecations).
2. **Default to cloud: ElevenLabs Scribe v3 batch** for speaker-labelled German Transcripts with word timestamps: it is the only option here where German, diarization (up to 32 speakers) and word-level times are all documented on first-party pages, at $0.20/h (about $2 for a 10 h backfill, about $10/yr ongoing). Add keyterm prompting ($0.05/h) if game terms are mis-heard. Runner-up: AssemblyAI Universal-2 + diarization ($0.17/h) once German word timestamps are confirmed.
3. **Keep a local fallback: faster-whisper large-v3-turbo-german (int8) + wav2vec2 German alignment + pyannote community-1**, for Clips or users that opt out of cloud, run as a queued background job. Expect it to be the slower path with noisier diarization.
4. **Do not use** OpenAI `gpt-4o-transcribe-diarize` (sunset, segment-level only), whisper.cpp tinydiarize (English-only, turn markers only), Sortformer (4 speakers, streaming, English-trained), Canary (GPU) or Azure (no usable price info).
5. **Before building, run a one-evening bake-off** on about 10 real Clips (noisy ones, 2+ speakers, German with English terms): Scribe v3 vs AssemblyAI vs local stack. Score word errors on a 1-minute sample, speaker-turn correctness, and word-boundary timing against a manual cut. Also record the real CPU RTF of the local stack on the production server.

## 8. Open questions (candidate tickets)
- Consent and retention: which friends agree to cloud processing, per-user or per-Clip opt-out, and each vendor's retention/training terms (not verified here).
- Real CPU RTF and RAM of the local stack on the target server (no primary data for turbo, alignment, or pyannote on CPU).
- Bake-off results on real noisy Clips: WER with English game terms, hallucinations on game audio, diarization quality with Discord leakage.
- Naming Speakers as users: voice-sample enrolment and matching (pyannote embeddings vs vendor features); does cloud diarization expose embeddings or only anonymous labels?
- AssemblyAI: German on STT-3.7, diarization plus word timestamps; Deepgram: German word timestamps and code-switching on general Nova-3.
- Gemini as an all-in-one (transcript plus visual plus summary in one call): worth a separate ticket once the Enrichment summary design is known, since timestamp precision is only per-second.
- Pre-processing: would vocal isolation or noise suppression on the mixed track measurably help either path, at what CPU cost? (No source consulted.)
