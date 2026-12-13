# Speaker-naming accuracy on hand-labelled clips (2026-12-13)

Resolves *Measure speaker-naming accuracy on hand-labelled clips* (nicojeske/fireshare#17).
Scripts: [`naming/`](naming/) (`label_server.py` + `label.html` label tool, `embed.py`, `score.py`). Clips, labels and
embeddings stay local (the repo is public); only aggregate numbers live here.

## Setup

- **Clips: 54.** The 29 bake-off clips (11-clip evaluation set plus the Gaming night of 2026-11-20) and 25 new clips
  picked for spread: all 7 tagged people, 13 games, March to December 2026. 27 min of audio.
- **Diarizer: Scribe v3** direct (German + English, keyterms, `infer_speaker_names`), as chosen in
  *Choose the enrichment stack and its cost budget*. ≈ $0.10 for all 54.
- **Truth:** the human named every Scribe Speaker in a small local label tool: 128 Speakers, 124 named, 2 `mixed`,
  2 not a person. 7 people; the two most frequent hold 64% of named Speakers, the rarest has 3.
- **Embedders (local CPU, 8 threads):** WeSpeaker ResNet34-LM (the model inside pyannote community-1, no Hugging Face
  token needed), WeSpeaker ResNet293-LM, SpeechBrain ECAPA-TDNN (VoxCeleb). One embedding per Speaker over all its word spans.
- **Naming method:** cosine to each person's centroid of labelled Speakers. Leave-one-clip-out (LOCO): every Speaker is
  named from all labelled Speakers in *other* clips, which is the state after a one-time naming pass. Also simulated with
  only 1 or 3 labelled Speakers per person.

## Diarization

- Scribe v3 **rarely merges people**: 2 of 128 Speakers hold more than one person.
- It **sometimes splits one person** over two labels: 7 of 54 clips (one extra label each). Harmless for naming: both
  halves get the same name.
- Most Speakers talk little: 57 of 124 have ≥ 5 s of speech, 23 have ≥ 10 s.

## Priors

| Prior | Available on | Precision | Recall of speaking people |
|---|---|---|---|
| Person tags (`pmo` = Phillipp, `mørck` = Marc) | 46 / 54 clips | 81% | 79% |
| Names in titles | 13 / 54 clips | 92% | 10% |
| Scribe `infer_speaker_names` | 23 Speakers on 19 clips | **52%** | 10% |
| Uploader | already ruled out (shared `admin` account) | – | – |

Tags are the useful prior: they restrict the candidate set per clip. Titles are precise but rare. Scribe's inferred names
are a coin flip (game characters, people addressed rather than speaking) and should not be used.

## Embedders

Naive baselines: always the most frequent person 36%; a random tagged person 34%.

| Model | Cross-clip pair EER | LOCO, no prior | LOCO, tag prior | ≥ 10 s, tag prior | 3 per person, tag prior | 1 per person | RTF (8 threads) |
|---|---|---|---|---|---|---|---|
| WeSpeaker ResNet34-LM | 21.6% | 90% | 88% | 87% | 84% | 74% | 0.004 |
| WeSpeaker ResNet293-LM | 20.8% | 90% | 87% | 87% | 86% | 77% | 0.028 |
| **SpeechBrain ECAPA** | 24.3% | **94%** | **91%** | **100%** (23/23) | 86% | 75% | 0.007 |

- Pair-level EER is high for all three (the mixed track: game audio, compression, short turns), but **centroids
  average that out**: naming against a person's centroid works far better than any single pair comparison.
- **ECAPA wins where it matters:** best LOCO accuracy, every Speaker with ≥ 10 s right, and the only model that names the
  rarest person (2 of 3; both ResNets 0 of 3). ResNet293 adds nothing over ResNet34 at 7x the cost.
- Errors are mostly between the two or three most frequent people.
- Speed is irrelevant: the whole set embeds in seconds.
- Effort matters more than the model: with 1 labelled Speaker per person accuracy is ~75%, with 3 it is ~86%, with the
  full labelled pool ~91%.

## Confidence cutoff (ECAPA, tag prior, LOCO)

| Cosine to centroid ≥ | Speakers named | Right |
|---|---|---|
| 0.20 | 97% | 92% |
| 0.30 | 92% | 94% |
| **0.35** | **90%** | **95%** |
| 0.45 | 74% | 93% |
| 0.55 | 58% | 96% |

Precision plateaus at about 95%; above 0.35 the cutoff mostly costs coverage. **0.35** is the knee. Below it the Speaker
stays anonymous.

## Caveats

- 54 clips, 7 people, heavy imbalance; rare people (3–8 Speakers) carry wide error bars.
- The 11 evaluation clips' labels were prefilled from the bake-off sheets (human-confirmed then, re-checked now).
- LOCO assumes the labelled pool exists. The labels made for this measurement can seed it directly.
- Thresholds are for ECAPA on Scribe v3 turns of mixed-track audio. Re-check them if the diarizer or the recording setup changes.
