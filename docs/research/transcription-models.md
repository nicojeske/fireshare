# Is there a better transcription model than Scribe v3 for our gameplay clips?

Researched 2026-12-26. Follows [transcription-diarization](https://github.com/nicojeske/fireshare/blob/research/transcription-diarization/docs/research/transcription-diarization.md) and [enrichment-bakeoff](https://github.com/nicojeske/fireshare/blob/research/enrichment-bakeoff/docs/research/enrichment-bakeoff.md). Reading and web research only: no clip was sent anywhere, no weights downloaded.

Tags: **[independent]** third-party benchmark, **[vendor]** self-reported, **[derived]** my own inference or arithmetic, **[unverified]** seen only second-hand or not confirmed.

## Test result (2026-12-26)

**Switch to MAI-Transcribe-2.5: it was better in two blind rounds, on words and on speakers. Nemotron is out.** The first scoring below favoured Scribe because its references were Scribe text.

### Both rounds together

20 clips, 1,177 reference words rebuilt from the blind picks. Production is direct Scribe v3; MAI counts only the runs nobody judged.

| Model | WER | Wrong | Dropped | Invented |
|---|---|---|---|---|
| Scribe v3 direct (production) | 19% | 88 | 85 | 55 |
| MAI-Transcribe-2.5 | 15% | 54 | 29 | 92 |

Picks over both rounds: **MAI better 50, Scribe better 31.** Counting spots as independent, equal models would be this lopsided 4.5% of the time. Resampling whole clips gives MAI 48 to 75% of the decided spots (95%), so the evidence is good but not beyond doubt. MAI wins 11 clips, Scribe 6, three ties. In round 1 the Scribe side was the OpenRouter version.

### Round 2: new clips, production's own transcripts, speakers

10 uncorrected clips from the live library, picked by number of speakers, speaker changes and shouting or laughing, not by how a model did. Scribe's side is what production had stored.

- Words, 48 spots: MAI 20, Scribe 11, both fine 4, both wrong 8, can't tell 5.
- Speakers, one vote per clip: **MAI 7, Scribe 3.**
- WER: production 23.8%, MAI 17.8, 18.0, 18.2%.

### Crosstalk in the output

MAI never returns overlapping words. It alternates the speakers word by word, which production's turn rule would cut into many one-word lines (32 per run on the first 10 clips, against 10 for Scribe). Joining each Speaker's sentences first fixes this: 7 against 5 one-word lines in round 2. Word times inside such a stretch are approximate. Only Nemotron returns real overlap.

### Round 1

One listener judged all 68 spots where one MAI run and one Scribe run (via OpenRouter) differ, without model names: **MAI better 30, Scribe better 20**, both fine 5, both wrong 8, can't tell 5. MAI wins 6 clips, Scribe 3, one tie. A split at least this lopsided happens 20% of the time between equal models.

Every stored run rescored against a reference rebuilt from those picks (744 words, 13 unresolved spots count against everyone):

| Model | WER per run | Wrong | Dropped | Invented |
|---|---|---|---|---|
| MAI-Transcribe-2.5 | 12.8, 13.0, 12.8% | 26 | 17 | 53 |
| Scribe v3 via OpenRouter | 15.3, 16.0, 15.5% | 50 | 22 | 45 |
| Scribe v3 direct (production) | 17.2, 16.4% | 57 | 38 | 30 |
| Nemotron 3.5 Transcribe | 38.8, 39.8, 40.2% | 125 | 56 | 114 |

- MAI makes about half as many wrong and dropped words as production, and invents more.
- MAI (the two unjudged runs) against direct Scribe: -3.9 points, 95% interval over clips -9.5 to +2.0. Ten clips are too few to be sure.
- This reference leans towards the two runs it was built from, so direct Scribe is judged a little harshly. The unjudged MAI runs score like the judged one.
- Not judged: speaker labels.
- MAI returned no laughter or other audio events, and no word confidence.

### First scoring, against the Scribe-seeded references

10 clips, 753 scored reference words, 3 runs each through OpenRouter with `data_collection: deny`, German, production's keyterms. Total cost about $0.11.

| Model | WER | Range | WER ignoring word order | Dropped words | Invented words | Speaker count off by |
|---|---|---|---|---|---|---|
| Scribe v3, direct API (2 runs of 2026-12-16; the references were seeded from the first) | 10.7% | 10.2 to 11.2 | 10.2% | 25.5 | 8.5 | 0.90 |
| Scribe v3 via OpenRouter | 14.1% | 13.1 to 15.3 | 11.9% | 18.3 | 32.3 | 0.60 |
| MAI-Transcribe-2.5 | 18.3% | 17.9 to 18.6 | 14.3% | 20.3 | 46.7 | 0.40 |
| Nemotron 3.5 Transcribe (Morph) | 38.1% | 37.3 to 38.6 | 27.4% | 47.7 | 96.0 | 0.20 |

Scoring unifies spoken short forms, keeps each Speaker's sentence whole and collapses repetition loops. Word counts are per run. Speaker counts cover only 5 clips.

- **The references cannot settle MAI against Scribe.** They started as Scribe output. Where two *Scribe* runs differ (the seed and one OpenRouter run), the reference sides with the seed 34 to 10. Where MAI and the OpenRouter Scribe run differ (79 spots), it sides with Scribe 41 to 29. So the bias is at least as large as the gap being measured.
- **The references miss speech.** 33 words are absent from them although two different models hear them in every run. Some "invented" words are therefore real.
- **Nemotron's gap is too large for that bias**, even ignoring word order. It counts speakers best, but breaks crosstalk into fragments (73 segments in one 37 s clip).
- The "ha, ha" loop appeared in both direct Scribe runs, 3 of 30 Nemotron replies, and none of the 60 replies from MAI and from Scribe via OpenRouter.
- MAI details: it rejected 3 of our 10 Opus files as malformed (FLAC works), masks swearing unless `provider.options.azure.profanityFilterMode` is `None`, and returns no word confidence, so the unsure-word flags would be lost.

The blind check above covers those spots (68 after merging neighbours).

## Verdict before the test

**Test MAI-Transcribe-2.5 first.** No benchmark covers German friends shouting over game sound, so nothing is proven on audio like ours. But on the nearest proxy, German conversation with both speakers mixed into one track, Scribe v3 is far behind three models our bake-off did not include:

| [DAIS-2](https://research.withdavid.ai/blog/dais), German **[independent]** | WER, each speaker separate | cpWER, mixed into one track |
|---|---|---|
| **MAI-Transcribe-2.5** (Microsoft) | 5.22 | **6.15** |
| Voxtral Small Transcribe 3.1 (Mistral) | 5.96 | 7.85 |
| Nemotron 3.5 Transcribe (NVIDIA, open weights) | 9.99 | 11.88 |
| Scribe v3 (current) | 8.47 | 15.76 |

cpWER also counts a word as wrong when it is given to the wrong speaker. Scribe's error nearly doubles once the voices share a track; the others barely move. The mixed-track values come from the data embedded in the page (`metric: cpwer, channel: mono, language: de`), read 2026-12-26.

The data has two speakers and no game noise, so the gain on our clips may be smaller. Shouted crosstalk stays hard for everything: on English single-mic meetings, even the best API puts 17% of words under the wrong speaker.

Also check now, independent of any switch: ElevenLabs [trains on non-Enterprise data by default](https://elevenlabs.io/docs/help-center/legal/is-my-data-used-to-improve-eleven-labs-ai-models) unless "Improve the models for everyone" is switched off. The page does not say how API traffic is treated, so look at the toggle on the account that owns the production key.

## Shortlist to test

| # | Candidate | Why it might fix our failures | Main uncertainty |
|---|---|---|---|
| 1 | **MAI-Transcribe-2.5** | Best German conversational WER found, separate and mixed; better than Scribe v3 on overlap-heavy meetings; speakers, word times, keyterms, all on OpenRouter | German figures are from two-speaker audio without game noise; Azure returns speaker *segments*, so behaviour under crosstalk is open |
| 2 | **Nemotron 3.5 Transcribe** | Best speaker attribution by a wide margin (our "too few speakers"); takes context terms | On separate channels its German words are worse than Scribe's (10.0% vs 8.5%), on the mixed track better (11.9% vs 15.8% cpWER); documented speaker tags only go to 4 |
| 3 | **Scribe v3 + Gemini 3.8 Flash as corrector**, audio attached, only on flagged spans | Fixes slang and names with context; Gemini already receives every clip, so no new recipient | An LLM can write plausible German that nobody said, which is our worst failure |
| 4 | **Disagreement voting**: Scribe v3 + MAI + Nemotron | Independent errors can outvote a single wrong guess; disagreement flags errors that logprob misses | Untested **[derived]**; voting can raise plain WER |
| 5 | **Voxtral Small Transcribe 3.1** (text only) | Second-best German on the mixed track (7.9% cpWER), context biasing | Cannot return word times with speakers, so it only serves as a voter or a ceiling check |

### 1. MAI-Transcribe-2.5

- German WER on [David AI's DAIS-2 scoreboard](https://research.withdavid.ai/blog/dais) **[independent]**: MAI-2.5 **5.22%**, Voxtral Small 3.1 5.96, Scribe v2 8.21, Scribe v3 8.47, Nemotron 9.99, Gemini Transcribe 1 10.03, AssemblyAI STT-3.7 12.45, Whisper large-v3 21.04. The older v1 board ([mirror](https://benchlm.ai/voice-benchmarks/dai-asr-i18n)) agrees on the gap: MAI-2.5 4.64, Scribe v3 7.68. The data is unscripted two-person conversation recorded on separate microphones. The headline WER is measured on separated channels. Easier than ours.
- Same benchmark, German diarization error on the combined track: Nemotron 15.3%, MAI-2.5 18.6%, Scribe v3 19.7%. In conversations with at least 20% overlap: 17.8, 24.3, 26.3. So MAI's lead over Scribe is mostly in the words, Nemotron's in the speakers.
- [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming#diarization) **[independent, English]**, word diarization error on NOTSOFAR-1 (meetings on one shared mic): MAI-2.5 21.5%, Scribe v3 29.4%. Over the whole diarization index they are level (10.1 vs 10.4%). Word error index: [Scribe v3 1.87%, MAI-2.5 1.88%](https://artificialanalysis.ai/speech-to-text/non-streaming), a tie.
- [Azure docs](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe): German, diarization, word timestamps, up to 10,000 bias words, "noise robustness" including overlapping speech **[vendor]**. Diarized requests have a shorter length limit than undiarized ones (irrelevant at 3 minutes).
- [OpenRouter](https://openrouter.ai/microsoft/mai-transcribe-2.5/api) exposes `diarize`, word timestamps and `keyterms` for it, $0.10/h.
- [Microsoft's model page](https://microsoft.ai/models/mai-transcribe-2-5/) also claims first place on FLEURS and WildASR **[vendor]**; [WildASR](https://arxiv.org/abs/2603.25727) covers four languages, and German is **[unverified]** not among them.

### 2. Nemotron 3.5 Transcribe

- Artificial Analysis diarization **[independent, English]**: **3.6%** overall (next best 4.7, Scribe v3 10.4), **16.7%** on NOTSOFAR-1.
- [Model card](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B): German with multi-speaker ASR, word timestamps, a "Context terms:" prompt. German FLEURS WER 2.73% **[vendor, read speech]**. Prompts document speaker tags 0 to 3; the card states no inference limit.
- Access: OpenRouter. Only the Morph endpoint offers diarization there (about $0.06/h); Prime Intellect and DeepInfra do not.
- Local: **does not fit the RTX 4080.** The [smallest official GGUF](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF) for non-Blackwell cards is 19 GiB plus a 1.6 GiB encoder and asks for 24 GB of GPU memory, or runs on CPU. A CPU run on the desktop (30 GB RAM) looks possible but tight, and no speed figure is published **[derived]**.

### 3. Gemini as an audio-grounded corrector

- The case for attaching audio: in a [preprint on LLM correction](https://arxiv.org/abs/2610.30385), text-only Gemini 2.5 Flash broke 13 to 32% of already-correct transcripts, against 1 to 3% with the audio. It used Russian and English synthetic, audiobook and medical-dictation audio, not noisy conversation, and the prompts differed between conditions.
- The case against trusting it: models [hallucinate plausible but unspoken content on degraded input](https://arxiv.org/abs/2603.25727), and an end-to-end speech LLM [filled unintelligible overlap with backchannel words](https://arxiv.org/html/2606.13095) (Mandarin). On long multi-speaker video, [general omni LLMs do badly at who-said-what](https://arxiv.org/abs/2610.29455).
- So test it narrowly: Scribe keeps timestamps and speakers; Gemini sees the clip, game, names, slang list and only the spans with logprob below -0.5 or where systems disagree; it may answer "keep" or "unintelligible". Score broken-correct words separately from fixed words.
- Do **not** replace Scribe with a general LLM as transcriber. Timestamps are prompted, not measured, and I found no evidence that it helps on German.
- Re-transcribing only the low-logprob span with another ASR model: I found no evidence either way. Short cut-outs lose context, and logprob only catches about 58% of wrong words.

### 4. Voting

- ROVER (word-level majority vote across transcripts) is not a sure win. In [RECOVER](https://arxiv.org/html/2603.16411v2), voting over five temperature samples of *one* Whisper model cut entity errors but **raised** overall WER on three of five datasets.
- Voting over repeated Scribe runs: no direct evidence. It should remove random failures such as the "ha, ha" loop, and cannot fix errors Scribe makes consistently **[derived]**. A repetition filter is a cheaper fix for the loop.
- Three different systems are the better bet, at about $0.36/h in total **[derived]**. Even if merged text does not improve, "systems disagree here" may be a better unsure flag for the editor than logprob. Measure that.
- Speakers must come from one system (the pivot); do not vote on anonymous labels.

## Comparison

"Words + speakers" means word timestamps with a speaker per word or turn. German WER is DAIS-2 **[independent]**; WDER is Artificial Analysis NOTSOFAR-1, English, lower is better.

| Model | German WER | WDER | Words + speakers | Vocabulary | $/h | Route |
|---|---|---|---|---|---|---|
| Scribe v3 (current) | 8.47 | 29.4 | yes, 32 speakers | 1,000 keyterms | 0.20 + 0.05 | [direct](https://elevenlabs.io/pricing/api), OpenRouter |
| MAI-Transcribe-2.5 | **5.22** | 21.5 | yes | 10,000 | 0.10 | Azure, OpenRouter |
| Nemotron 3.5 Transcribe | 9.99 | **16.7** | yes | context prompt | ~0.06 | OpenRouter (Morph), self-host |
| Voxtral Small 3.1 | 5.96 | not listed | [no: speakers only per segment](https://docs.mistral.ai/studio/audio/speech-to-text/transcribe-files) | context bias | ~0.24 | Mistral, OpenRouter (no speakers there) |
| Gemini Transcribe 1 | 10.03 | not listed (3.5 Transcribe: 42.8) | [yes, up to 8, 15 min](https://aistudio.google.com/docs/transcribe.md.txt) | 1,000 terms | ~0.19 **[unverified]** | Google direct |
| AssemblyAI STT-3.7 | 12.45 | 22.2 | yes | [1,000 keyterms](https://www.assemblyai.com/llms/models.md) | 0.21 | direct |
| Qwen-Audio-3.1-ASR | German **[unverified]** | 19.0 | [Flash only](https://help.aliyun.com/en/model-studio/qwen-audio-asr-http-api) | hotwords **[unverified]** | tokens | Alibaba; no speakers on OpenRouter |
| Soniox v6 | not listed | 51.6 | yes | structured context | ~0.10 **[vendor]** | [direct](https://docs.soniox.com/stt/models) |

WDER values are read from the leaderboard's charts on 2026-12-26 (values matched to model names by rank order).

## Open weights on a 16 GB card

| Model | Speakers | German evidence | Note |
|---|---|---|---|
| [Nemotron 3.5 Transcribe](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF) | yes | DAIS-2 9.99 | does not fit; CPU or a 24 GB card |
| [MOSS-Transcribe-Diarize 0.9B](https://huggingface.co/OpenMOSS-Team/MOSS-Transcribe-Diarize) | yes | "50+ languages" **[vendor]**, no German score | fits; segment times only; hotwords |
| [VibeVoice-ASR 9B](https://huggingface.co/microsoft/VibeVoice-ASR) | yes | German listed, no German score | BF16 weights alone are about 18 GB, needs quantising **[derived]**; word times not documented; [weak on heavy overlap](https://arxiv.org/html/2606.13095) (Mandarin) |
| Cohere Transcribe 2 | no | DAIS-2 12.05 | word times; [needs external diarizer](https://www.unite.ai/cohere-releases-open-weight-transcribe-2-models-with-word-timestamps/) |
| Qwen3-ASR 1.7B, Parakeet TDT 0.6B v3, Whisper large-v3, Granite Speech 5.0 | no | DAIS-2 15.7, 18.2, 21.0, 28.8 | no reason to prefer on this audio |

Whisper German fine-tunes score well on read speech ([primeline](https://huggingface.co/primeline/whisper-large-v3-turbo-german)); our bake-off's turbo-german had low agreement with every cloud system. Nothing suggests a local model beats the cloud ones here, so the GPU desktop is not worth adding as a dependency.

## Overlap-specific approaches

- **Joint ASR + diarization** (Nemotron, VibeVoice, MOSS, Qwen) is the only kind usable for German today, and only Nemotron has independent evidence behind it.
- **Speaker separation before ASR** differs from the voice isolation that failed: isolation removes non-speech and leaves voices mixed, separation splits voices into streams. It works on research mixtures when the back end is trained for it ([example](https://arxiv.org/abs/2503.17886), English), but the same paper notes separation artifacts degrade a clean-trained ASR. With a closed API we cannot retrain the back end. I found nothing evaluated on German or game audio. Not worth building.
- **Target-speaker ASR** (enrol each friend's voice): I found no German-capable product. Voxtral's `speaker_references` only *names* speakers.
- **Challenges:** [CHiME-9](https://www.chimechallenge.org/challenges/chime9/index) has no German track that I found; NOTSOFAR-1 (CHiME-8) is English. The [Open ASR Leaderboard](https://arxiv.org/html/2510.06961v4) German scores are FLEURS and CoVoST-2 read speech (Scribe v2 2.27%), which says little about us.

## Privacy, terms and sunset risk

| Provider | Training and retention of audio | Sunset risk |
|---|---|---|
| ElevenLabs | [training on by default below Enterprise, opt-out toggle](https://elevenlabs.io/docs/help-center/legal/is-my-data-used-to-improve-eleven-labs-ai-models); [zero retention is Enterprise](https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode) | none announced |
| Azure (MAI), direct | [fast transcription stores neither audio nor text](https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/speech-service/speech-to-text/data-privacy-security) | new model; the MAI Labs page speaks of a limited preview, the Azure docs do not |
| OpenRouter (any) | per endpoint; [`zdr` and `data_collection` preferences](https://openrouter.ai/docs/guides/overview/multimodal/stt). Azure's and Morph's tiers there are **[unverified]** | endpoints can change |
| Morph (Nemotron) | [says no training](https://www.morphllm.com/privacy.md); zero retention is enterprise only **[unverified for audio]** | open weights, so no lock-in |
| Google, paid | [not used to improve products; logged for a limited period](https://aistudio.google.com/docs/terms) | Gemini 3.5 Transcribe already has a successor |
| Mistral | OpenRouter labels the endpoint `mistral/zdr`; Mistral says [zero retention excludes preview models](https://docs.mistral.ai/admin/monitor-comply/zero-data-retention) and [3.1 is in public preview](https://docs.mistral.ai/models/voxtral-small-transcribe-3-1). Conflict, unresolved | preview |
| Others | OpenAI's diarize model [shuts down 2027-02-26](https://developers.openai.com/api/docs/guides/speech-to-text); Soniox v5 [is removed 2027-02-01](https://docs.soniox.com/stt/models); AssemblyAI [deprecated Universal-3 and 3.5 Pro](https://www.assemblyai.com/llms/models.md) | |

## Rejected

- **AssemblyAI STT-3.7:** good speaker scores, but German conversation 12.45% against Scribe's 8.47.
- **Gemini Transcribe 1:** German 10.0%; its predecessor agreed least with the other systems on our clips. Not on OpenRouter.
- **Soniox, Deepgram Nova-3, Speechmatics:** high speaker error on NOTSOFAR-1; no German conversational result that favours them.
- **OpenAI:** recommended model has no speakers or word times; the diarize model is being retired (German 19.7%).
- **Qwen-Audio-3.1-ASR:** strong speaker numbers, German not confirmed, speakers not reachable on OpenRouter. Recheck later.
- **Grok STT 2.0:** German 8.9%, no better than Scribe.
- **Voice isolation, keyterm changes, audio encoding, `num_speakers`:** ruled out by the earlier A/B test.

## Test plan

The 10 references hold 299 s of audio and about 790 words. At 10% WER that is about 80 errors, so a couple of points of difference is noise **[derived]**.

1. **Adapters.** `tools/scribe_ab/scribe_ab.py` scores anything in `raw/<variant>/<clip>.json` shaped `{"words": [{"type": "word", "text", "start", "end", "speaker_id"}]}`. Add variants `mai25` and `nemotron` that call OpenRouter's `/api/v1/audio/transcriptions` with the same Opus file, `language=de`, `diarize=true`, `response_format=verbose_json`, `keyterms[]`, and map `word`/`speaker` to `text`/`speaker_id`. Pin `provider.only` for Nemotron (Morph) and set `data_collection: deny`. Test one request first: check that keyterms are accepted and that speakers come back. `voxtral` is text only.
2. **Repeat runs.** The cache holds one reply per variant and clip, so name runs `mai25_r1..r3`, and do the same for Scribe (`baseline` three times). Report the mean and the min to max per variant. Total audio is 3 runs × 5 min × 4 systems, about 1 h, well under $1.
3. **More clips.** Add 10 hard ones (crosstalk, shouting, 3 or more speakers). **Transcribe them from scratch**, listening only, before seeing any model output.
4. **Remove the Scribe bias in the old 10.** The references started as Scribe output, so uncorrected Scribe habits count as truth. After all runs, list every spot where any system differs from the reference, listen blind (system names hidden), fix the reference, then rescore everyone. Mark unintelligible spots and have the scorer skip them (needs a small change to `tokens`).
5. **Score what we care about**, not only WER:
   - hard spots: tag 40 or so shouted, overlapped or slang phrases in the references and count how many each system gets right;
   - invented words (insertions where the reference has nothing) and dropped words, separately;
   - speakers: the current count error is weak. Hand-label the speaker per word on a few clips and count wrong ones.
6. **Decision rule** **[derived]**: switch only if a candidate beats the Scribe mean by at least 2 WER points across the 20 clips, wins on more clips than it loses, and does not invent more words. Otherwise stay.
7. **Then the combinations**, offline on the cached replies: three-system voting (and how many Scribe errors disagreement flags, against the logprob's 58%), and the Gemini corrector with fixed vs broken words. The corrector needs paid Gemini calls only for flagged spans.

## Limits of this research

- No source covers German plus game sound. The German figures are two-speaker conversation, recorded on separate mics and in part mixed down; the overlap figures are English meetings.
- The DAIS mixed-track cpWER is not shown split by overlap for German, so the lead under heavy crosstalk is not measured.
- Not verified: keyterm effect in German for MAI and Nemotron; how MAI assigns speakers to overlapped words; Azure and Morph data tiers on OpenRouter; Gemini Transcribe 1 price; Qwen German support; current Deepgram, Gladia and Google Chirp 3 German diarization (dropped on benchmark results, not checked in depth).
