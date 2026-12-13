# Visual and overall clip understanding: models and cost per clip

Research for ticket #8 (parent map #5). Date of research: 2026-12-13.
Terms follow the map (Clip, Clip Context, Enrichment, Transcript, Speaker, Highlight Compilation, Edit Plan). `GLOSSARY.md` does not exist yet in the repo, so these are taken from the map's Notes.

## Question

Which models can describe what happens **visually** in a gaming Clip and produce an **overall summary** that combines visuals with German speech (one mixed audio track), well enough that a downstream LLM can pick moments for session-recap and funny-moment Highlight Compilations without watching? What does it cost, and is cloud worth it over a local VLM on a CPU-only server?

## Short answer

- **Video-native Gemini is the best fit.** It takes video and audio together in one call, at roughly 100 to 300 tokens per second of video, and a whole 400-Clip backfill (about 10 h) costs **about $1 to $25** depending on model and resolution.
- **Frame sampling with Claude or OpenAI vision models also works** and is similarly cheap with the small tiers (Haiku 5.5, gpt-6-luna: about $1 to $3 for the backfill). But neither takes audio, so they depend on the separate Transcript, and they see no laughter, screams or game sound.
- **Local VLMs on CPU are not realistic** for this job: the small ones that fit a CPU (SmolVLM2) are English-only and weak, and no CPU numbers for the bigger ones exist in primary sources.
- **Evidence on quality for gaming HUDs and funny moments is thin everywhere.** No primary source answers it. A cheap pilot on about 20 of the owner's own Clips is the only way to decide between model tiers.

Details, caveats and the recommendation are below.

## How the evidence was gathered

All figures come from vendor documentation and model cards fetched on 2026-12-13. The fetch tool summarises pages with a small model, so numbers were not read verbatim from the raw HTML. **Re-check prices and token rates against the live pages before building.** Where two pages of the same vendor disagree, both are given. Claims I could not source are marked **[thin]** or **[my estimate]**.

## 1. Candidate approaches

### 1a. Video-native: Gemini

- All Gemini models accept video. Default processing samples **1 frame per second**, audio at 1 Kbps single channel. [Video understanding](https://aistudio.google.com/docs/video-understanding)
- Token accounting, per the same page: 66 tokens per frame at low media resolution (258 otherwise) plus **32 tokens per second of audio**, so about **100 tokens/s at low resolution, about 300 tokens/s at high**. The separate [media resolution page](https://aistudio.google.com/docs/media-resolution) gives a different table for Gemini 3 and 4: video frames cost 70 tokens (`low`, `medium`) or 280 (`high`), audio 25 tokens/s. The two pages differ by about 20%; this report uses the first.
- Controls: `fps` in (0, 24], `start_offset`/`end_offset` clipping, `media_resolution`, and `content_layers` of `frames`, `audio`, `transcript` (default frames + audio). Videos up to 3 h at low resolution fit a 1M context, 1 h at high. [Video understanding](https://aistudio.google.com/docs/video-understanding)
- Moments are referenced as `MM:SS` in prompts. [Video understanding](https://aistudio.google.com/docs/video-understanding)
- An "agentic" video mode exists on newer models but the page itself says it "may increase time to first token and total token usage on clips under 5 minutes", so it is irrelevant for 30 s to 3 min Clips. [Video understanding](https://aistudio.google.com/docs/video-understanding)
- Documented caveat: 1 fps "may miss detail in fast action or quick scene changes". [Video understanding](https://aistudio.google.com/docs/video-understanding)
- Audio: Gemini transcribes and translates speech and lists speaker diarization as a use case, but the page does not say whether diarization works on one mixed track and lists no supported languages. [Audio understanding](https://aistudio.google.com/docs/audio) **[thin]** for German with game and Discord audio mixed.
- Structured output: JSON Schema via the structured-output feature; `minItems`/`maxItems` enforced, several other keywords stripped. The page does **not** say whether it works with video input. [Structured output](https://aistudio.google.com/docs/structured-output) **[thin]**, though it is very likely to work (verify in the pilot).
- Upload: the Files API holds a file **48 hours**, 2 GB per file, 20 GB per project, no cost. [Files API](https://aistudio.google.com/docs/files)

### 1b. Frame sampling with Claude

- **No native video or audio input.** The vision page covers images only: JPEG, PNG, GIF, WebP; animated GIFs use only the first frame. [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision)
- Token cost per image is `ceil(width/28) * ceil(height/28)`. Cap: 1,568 tokens (standard tier) or 4,784 (high-resolution tier, Claude 4.7 and later, which includes the 5.x models). A 1920x1080 frame costs 2,691 tokens on the high-resolution tier. [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision)
- Limits: up to 600 images per request on 1M-context models, 128 MB request size, and above 20 images each image must be at most 3,000 px per side. [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision)
- Documented weaknesses: counting is approximate, spatial output is approximate, small or low-quality images (under 200 px) can be hallucinated. Nothing on HUDs. [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision)
- Prices (per million tokens, input / output): Haiku 5.5 $0.10 / $0.50 (prompts up to 100K tokens; $0.50 / $2.50 above), Sonnet 5.5 $2 / $10, Opus 5.5 $4 / $20. Batch API is 50% off. [Pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- Audio must come from a separate ASR (Transcript pipeline, other ticket). Claude only sees what is written down: no laughter, screams, explosions.
- Timestamps are not native: the caller has to label each frame (for example a text block "t=12.0s" before each image). **[my design, not in the docs]**

### 1c. Frame sampling with OpenAI

- The vision guide describes image inputs only; it mentions no native video input. Patch-based models (gpt-6-astra, gpt-5.6 family, gpt-5.5, gpt-5.4 family, gpt-4.1-mini) cost `ceil(w/32) * ceil(h/32)` patches times a multiplier, usually 1.2. Tile-based models (gpt-4o, gpt-4.1, gpt-5.1) cost a base plus a fixed amount per 512 px tile. Up to 1,500 images and 512 MB per request. [OpenAI images and vision](https://developers.openai.com/api/docs/guides/images-vision)
- Prices (per million tokens, input / output): gpt-6-luna $0.10 / $0.50, gpt-5.4-nano $0.20 / $1.25, gpt-5.4-mini $0.75 / $4.50, gpt-6.2-sol $2 / $10; Batch is half. Transcription: gpt-4o-transcribe-diarize $0.006 per minute. [OpenAI pricing](https://developers.openai.com/api/docs/pricing)
- Same limits as Claude: no audio in a frames pipeline, so it depends on the Transcript.

### 1d. Other video-native APIs

I did not find another vendor in the sources fetched that I could confirm accepts video with audio and fits the budget. Not searched exhaustively **[thin]**; the question is open if a Twelve Labs or similar service is of interest.

### 1e. Local VLMs on CPU

- **SmolVLM2** (Apache 2.0) handles video, but is **English only**. Video-MME: 52.1 (2.2B), 42.2 (500M), 33.7 (256M). It needs 5.2 GB GPU RAM (2.2B) or 1.8 GB (500M) for video; no CPU guidance, and the sample code targets CUDA. [SmolVLM2-2.2B](https://huggingface.co/HuggingFaceTB/SmolVLM2-2.2B-Instruct), [SmolVLM2-500M](https://huggingface.co/HuggingFaceTB/SmolVLM2-500M-Video-Instruct)
- **Qwen3-VL** (Apache 2.0) advertises hours-long video, text-timestamp alignment, 256K native context. The 8B card gives no VRAM, CPU or video-benchmark figures. llama.cpp GGUF support for Qwen3-VL exists for images; **native video input in llama.cpp is a feature request**, not shipped, so video has to be passed as a reduced frame set. [Qwen3-VL-8B card](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct); search results on llama.cpp: [Unsloth guide](https://unsloth.ai/docs/models/tutorials/qwen3-how-to-run-and-fine-tune/qwen3-vl-how-to-run-and-fine-tune); the video feature request (llama-mtmd-cli, Qwen2.5-VL) was seen only in a web search snippet, no URL verified
- **No CPU throughput number for any VLM was found in a primary source.** **[thin]**
- **[my estimate, unverified]:** a 2 to 8B VLM needs 10,000 to 40,000 visual tokens per 1 to 3 min Clip. If a CPU server prefilled 50 to 100 tokens/s (a guess; the one CPU benchmark I found was a different, text-only model), that is minutes per Clip, so the backfill is a day or two of CPU time. Even then, the quality ceiling is below the cloud tiers, German speech would still need the Transcript pipeline, and small VLMs give weak HUD and event reading. Not worth it against a cloud backfill of a few dollars.

## 2. Output shape

What a downstream LLM needs to pick moments is a **Clip Context** record. Suggested shape, one JSON object per Clip, produced in one call per Clip:

```json
{
  "summary": "2 to 4 sentences: game, situation, outcome, mood, who talks about what",
  "events": [
    {"t_start": 12.0, "t_end": 18.5, "type": "kill|death|fail|win|banter|laugh|glitch|other",
     "visual": "what is on screen (HUD, action)", "audio": "what is said or heard",
     "funny": 0.0, "importance": 0.0}
  ],
  "game": "best guess or null",
  "language": "de"
}
```

- Time-coded **events plus one summary** is better than a summary alone: an Edit Plan needs cut points. Gemini accepts `MM:SS` references and can be asked for them; Claude and OpenAI need the caller to label frames with timestamps. See 1a to 1c.
- Whether Gemini's structured output works with video input is not documented **[thin]**; fall back to "respond in JSON" plus validation if it fails.
- Keep the downstream LLM's input small: per Clip, the summary and events are roughly 300 to 1,500 tokens, so a recap that sweeps a week of Clips (about 40 Clips) fits easily in one context.

## 3. Frame-sampling strategy

- **Gemini:** the default (1 fps, low resolution) is a good start. Raise `media_resolution` to `high` only if the pilot shows HUD text (kill feed, scoreboards) being missed; Google's own guidance says low and medium both use 70 tokens per frame and suffice for action recognition, while `high` (280 tokens) is for dense text or small details. [Media resolution](https://aistudio.google.com/docs/media-resolution) The docs do not mention game HUDs explicitly.
- **Claude and OpenAI:** downscale before sending; the vendors say so themselves. [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision) Suggested starting points **[my estimate]**:
  - Cheap: 0.5 fps at 768x432 (448 Claude tokens per frame, about 13,400 tokens per minute).
  - Detailed: 1 fps at 960x540 (700 tokens per frame, about 42,000 tokens per minute). A 3 min Clip is then about 126,000 tokens and tips Haiku 5.5 into its higher price band, so use the cheap setting on Haiku.
- **Scene-change detection** (for example ffmpeg's `select='gt(scene,N)'`): useful on top of a uniform rate to pick extra frames at cuts or kill-cam moments, within the image cap. **[my suggestion; not from the sources above]** Gaming Clips are mostly continuous footage, so uniform sampling plus a few scene-change frames is likely enough.
- **Audio carries the funny.** Laughter and shouting are often the signal for funny moments; only Gemini hears them natively. Whether Gemini reliably describes non-speech sounds is not stated in the audio docs **[thin]**; test it in the pilot.

## 4. Cost

### Assumptions

- Backfill: 10 h = 600 clip-minutes, about 400 Clips averaging 1.5 min. Ongoing: 1 h per week = 60 clip-minutes (about 40 Clips), one tenth of the backfill.
- Output per Clip: 2,000 tokens including any thinking (**[my estimate]**, so 0.8M output tokens for the backfill). Thinking tokens are billed as output and are the least predictable part of the bill.
- Input per clip-minute: Gemini low about 6,000 tokens, high about 19,000. Claude and OpenAI: about 13,400 (0.5 fps at 768x432) plus about 330 tokens of German transcript per minute (about 0.2M total; **[my estimate]**).
- Standard (non-batch) prices. The Batch API is 50% off on all three vendors, so halve every figure when speed does not matter.
- Prices from [Gemini pricing](https://aistudio.google.com/docs/pricing), [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), [OpenAI pricing](https://developers.openai.com/api/docs/pricing).

### Gemini (video-native, audio included)

| Model | Price in / out per MTok | Backfill, low res | Backfill, high res | Per clip-minute (low / high) | Weekly (low) |
|---|---|---|---|---|---|
| gemini-2.5-flash-lite | $0.10 / $0.40 | $0.68 | $1.46 | $0.0011 / $0.0024 | $0.07 |
| gemini-3.1-flash-lite | $0.25 / $1.50 | $2.10 | $4.05 | $0.0035 / $0.0068 | $0.21 |
| gemini-3.5-flash-lite | $0.30 / $2.50 | $3.08 | $5.42 | $0.0051 / $0.0090 | $0.31 |
| gemini-3.6 / 3.8-flash (price from 1 Jan 2027) | $1.50 / $7.50 | $11.40 | $23.10 | $0.019 / $0.039 | $1.14 |
| gemini-3.1-pro-preview | $2.00 / $12.00 | $16.80 | $32.40 | $0.028 / $0.054 | $1.68 |
| gemini-4-neon | $3.00 / $15.00 | $22.80 | $46.20 | $0.038 / $0.077 | $2.28 |
| gemini-4-carbon | $4.00 / $20.00 | $30.40 | $61.60 | $0.051 / $0.103 | $3.04 |

The 3.6 and 3.8 Flash models are listed at half this price ($0.75 / $3.75) only through 31 Dec 2026; today's date is 13 Dec 2026, so the 2027 price is the one to plan on. [Gemini pricing](https://aistudio.google.com/docs/pricing)

### Claude (frames + Transcript)

| Model | Price in / out per MTok | Backfill, 0.5 fps 768x432 | Backfill, 1 fps 960x540 | Per clip-minute (cheap / detailed) | Weekly (cheap) |
|---|---|---|---|---|---|
| Haiku 5.5 | $0.10 / $0.50 | $1.23 | $2.94 | $0.0021 / $0.0049 | $0.12 |
| Sonnet 5.5 | $2 / $10 | $24.5 | $58.8 | $0.041 / $0.098 | $2.45 |
| Opus 5.5 | $4 / $20 | $49 | $118 | $0.082 / $0.196 | $4.90 |

The detailed setting on Haiku 5.5 pushes a 3 min request past 100K tokens and into the higher band ($0.50 / $2.50); the figure above assumes the lower band, so it is understated for the longest Clips.

### OpenAI (frames + Transcript, 0.5 fps at 768x432, about 403 tokens per frame at 1.2x)

| Model | Price in / out per MTok | Backfill | Per clip-minute | Weekly |
|---|---|---|---|---|
| gpt-6-luna | $0.10 / $0.50 | $1.15 | $0.0019 | $0.11 |
| gpt-5.4-nano | $0.20 / $1.25 | $2.49 | $0.0042 | $0.25 |
| gpt-5.4-mini | $0.75 / $4.50 | $9.20 | $0.0153 | $0.92 |
| gpt-6.2-sol | $2 / $10 | $22.90 | $0.038 | $2.29 |

The patch multiplier is stated for the families listed in section 1c; I assumed it for gpt-6-luna and gpt-5.4-nano, which the page does not name. For OpenAI and Claude, add Transcript cost if it is bought rather than run locally (for example OpenAI's gpt-4o-transcribe-diarize at $0.006 per minute is about $3.60 for the backfill), but that belongs to the transcription ticket.

### Reading the numbers

- Every reasonable option costs **under $25 for the backfill and under $2.50 per week** ongoing. The worst case in the tables ($118 for Opus 5.5 detailed) is still a one-off.
- Quality, not price, should pick the model: the cheapest option is about 20 to 50 times cheaper than the most expensive, and none of them is expensive.
- Versus local: cloud costs a few dollars of API spend; local costs a day or two of CPU time, engineering effort, and lower quality. Cloud is clearly worth it on cost.

## 5. Rate limits

- **Gemini:** tiers are Free, Tier 1 (billing linked), Tier 2 ($100 paid + 3 days), Tier 3 ($1,000 + 30 days). Per-model RPM, TPM and RPD are **only visible in AI Studio**, not in the docs, and are not guaranteed. A backfill of about 400 requests with 6,000 to 19,000 tokens each is small, and the Batch API removes the issue. [Rate limits](https://aistudio.google.com/docs/rate-limits) **[thin]** on actual numbers.
- **Claude and OpenAI:** I did not fetch the per-tier numbers; both vendors have tiered limits, and 400 requests of 20,000 tokens over a few hours are far below typical limits **[my estimate]**. Verify at build time.
- Practically: run enrichment as a queue (like `TranscodeJob`), 1 to 4 workers, retry with backoff. Rate limits are not a design driver here.

## 6. Data retention and privacy

Friends' voices and footage go to the cloud, and the map lists consent as unresolved. What each vendor does:

- **Gemini:** free-tier ("unpaid") content is used to improve Google products and may be read by human reviewers. Paid-tier content is not used for product improvement, and is logged "for a limited period" only to detect abuse and meet legal requirements; no number of days is given. In the EEA, Switzerland and the UK the paid terms apply to all services. Files uploaded to the Files API are deleted after 48 h. [Terms](https://aistudio.google.com/docs/terms), [Files API](https://aistudio.google.com/docs/files) **The free tier must not be used for friends' footage.** Paid tier is a hard requirement.
- **Claude:** retained data is never used for training without permission; conversation content is not retained by default (only Fable and Mythos models require 30-day retention; Haiku, Sonnet, Opus 5.5 are not listed). Zero data retention is available on request via sales. The Files API and Batch API are **not** ZDR-eligible (Batch keeps data 29 days; Files until deleted). Flagged content may be kept up to 2 years. [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) Sending frames inline in ordinary Messages requests is the lowest-retention path.
- **OpenAI:** API data is not used for training by default; abuse-monitoring logs are kept up to 30 days; ZDR needs prior approval; `/v1/files` and `/v1/batches` are ZDR-ineligible. [Your data](https://developers.openai.com/api/docs/guides/your-data)
- A privacy-motivated difference: with frame-sampling the raw audio (voices) never leaves the server, only stills and a text Transcript do. Gemini needs the audio uploaded. That is a real trade-off for the consent question, and it is the strongest argument for the frames-plus-Transcript route.

## 7. How well do models understand game HUDs and game events?

**No primary source answers this for Fireshare's kind of Clips.** [thin]

- The vendors' own docs say nothing about HUDs; the nearest guidance is Gemini's advice to use `high` resolution for dense text in video. [Media resolution](https://aistudio.google.com/docs/media-resolution)
- Published benchmarks (VideoGameQA-Bench, VideoGameBench) test glitch detection, UI validation and playing games, not summarising a Clip. I could not retrieve per-model results from the pages fetched, so I cannot cite scores. [VideoGameQA-Bench abstract](https://arxiv.org/abs/2505.15952), [VideoGameBench](https://huggingface.co/papers/2505.18134)
- Claude's docs warn about approximate counting and small details. [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision)

What to expect **[my estimate]**: recognising the game, the broad situation (fight, win, fail, menu) and on-screen text at normal size works with all frontier tiers; precise kill counts, small HUD icons, and fast sequences at 0.5 to 1 fps are where cheap tiers will slip. Funny moments are often defined by what is said and heard, which makes the Transcript and audio more important than pixel detail.

## 8. Recommendation

1. **Default: Gemini on the paid tier, a Flash tier model, video with audio, one call per Clip**, returning the JSON in section 2. Start with `gemini-3.5-flash-lite` (about $3 backfill, $0.31 per week) and compare against `gemini-3.6-flash` or `3.8-flash` (about $11 and $1.14) in the pilot. Why: one call gives visuals, speech and sound together with time codes, no frame-sampling code, and the cost is trivial.
2. **Also pass the Transcript** (with Speaker labels from the transcription ticket) as text in the same prompt. This anchors German wording and names, and costs a few hundred tokens per minute. It also means the Clip Context does not depend on Gemini's own speech handling.
3. **Use default 1 fps and low media resolution first.** Raise to `high` only if the pilot shows missed HUD information. Skip agentic mode for these short Clips.
4. **Fallback for privacy: frames plus Transcript on Claude Haiku 5.5** (about $1.23 backfill, $0.12 weekly at 0.5 fps), or gpt-6-luna at a similar price. No voices leave the server. Step up to Sonnet 5.5 ($24.50 backfill) only if the pilot shows cheap tiers failing.
5. **Do not go local** for this step on a CPU-only server.
6. **Run a pilot before committing:** pick about 20 Clips (mix of lengths, games, funny, boring), have the owner write a short expected summary and event list for each, run the three or four candidates (Gemini lite, Gemini Flash, Haiku frames, optionally Sonnet frames), and score on whether the right moments are found and timestamps are within a couple of seconds. The whole pilot costs well under $2.
7. **Operational:** make enrichment idempotent per Clip with the model and prompt version stored, so a later re-run with a better model is cheap (it is: a full backfill is a few dollars). Delete uploaded Gemini files right after the call instead of waiting for the 48 h expiry. Use the Batch API for the backfill (50% off) and synchronous calls for ongoing Clips.
8. **Re-check pricing before building:** the Gemini Flash prices double on 1 Jan 2027, and the model lineup moves quickly.

## Open questions

- Does Gemini's JSON-schema output work together with video input? (not documented) Does it return reliable `MM:SS` times?
- How well does Gemini handle German speech and non-speech sounds (laughter) in a mixed Discord, game and mic track, and does it separate speakers? (not documented)
- Do the two Gemini token tables (66/258 per frame, 32 tokens/s audio, versus 70/280 and 25 tokens/s) both hold? Check `usage_metadata` on the first real call.
- Is `high` media resolution needed to read kill feeds and scoreboards in the games the owner actually plays?
- Which privacy path is acceptable to the friends: uploading audio to Google, sending only frames and a text Transcript, or an opt-out per user or per Clip? (feeds the consent item on the map)
- What is the real prefill speed of a Qwen3-VL or SmolVLM2 model on the target CPU, if the local option is to be ruled out with a measurement rather than an estimate?
- Are there other video-native APIs worth testing that this research did not cover?
- Should a first, cheap scene or audio-energy pass (laughter, volume spikes) choose where to spend `high` resolution, or is that over-engineering for under 500 Clips?
