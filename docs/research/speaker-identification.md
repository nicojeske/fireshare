# Can speakers be identified as Fireshare users?

Research for ticket #7 (parent map #5). Researched 2026-12-13. Terms follow the map's glossary list (Clip, Clip Context, Enrichment, Transcript, Speaker); `GLOSSARY.md` does not exist on `main` yet, so these terms are taken from map #5.

**Evidence labels.** Claims marked **[src]** are stated by a primary source (model card, vendor docs, law text, paper). Claims marked **[est]** are my own judgement from those sources: no source measured this exact condition. **[thin]** marks weak or unverified evidence.

## Short answer

Partly. Naming Speakers as Fireshare users is feasible as a **suggestion that a human confirms**, not as a trustworthy automatic label.

- The uploader heuristic plus a few enrolled or clustered voices should name the main voice in a Clip often enough to be useful **[est]**.
- Nobody has published accuracy for Discord-compressed German speech mixed with game audio. Every accuracy figure below is **[est]**.
- Cloud speaker-ID is a poor fit: Azure's service is retired, Deepgram has no identification, and the remaining options either guess names from transcript text or send biometric data to a third party.
- Anonymous labels ("Speaker 1") stay as the baseline. Names are an optional overlay.

## 1. What a Fireshare-side matcher would look like

Diarization (a sibling ticket's topic) splits a Clip's audio into anonymous Speakers. Identification then compares each Speaker's voice embedding with stored embeddings of known users and picks the closest one above a threshold, or "unknown".

Existing hook in this codebase: `Video.uploaded_by` and `Video.uploader` link a Clip to a `User` (`app/server/fireshare/models.py`, lines 175-205). A comment there says legacy media may have no uploader, so the field is nullable.

## 2. Local embedding models

| Model | Licence | Published accuracy | Training data | Source |
|---|---|---|---|---|
| SpeechBrain ECAPA-TDNN (`spkrec-ecapa-voxceleb`) | Apache-2.0 | EER 0.80% on cleaned VoxCeleb1 test | VoxCeleb1+2, 16 kHz mono | [model card](https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb) |
| pyannote wrapper of WeSpeaker ResNet34-LM | CC-BY-4.0 (follows VoxCeleb licence) | none on the card | VoxCeleb | [model card](https://huggingface.co/pyannote/wespeaker-voxceleb-resnet34-LM) |
| NVIDIA TitaNet-Large (NeMo) | CC-BY-4.0 | EER 0.66% on VoxCeleb1 (cleaned) | Several thousand hours, English only (VoxCeleb, Fisher, Switchboard, LibriSpeech, SRE) | [model card](https://huggingface.co/nvidia/speakerverification_en_titanet_large) |

Facts from the cards **[src]**:

- All three take 16 kHz mono input.
- SpeechBrain says it gives no performance warranty on other datasets.
- NVIDIA says that if your data differs from the training domains you should consider fine-tuning.
- The pyannote card documents embedding a whole file or a time excerpt and comparing by cosine distance, so enrolling a user and matching a Speaker's segments is a few lines of code.
- The community-1 diarization pipeline is reported to use WeSpeaker embeddings with VBx clustering **[thin]**: that comes from a search-result summary of a third-party Core ML port, not from the [community-1 card](https://huggingface.co/pyannote/speaker-diarization-community-1), which neither names the embedding model nor documents an embeddings output. Check the `pyannote.audio` API before relying on reusing the diarizer's embeddings; otherwise run the WeSpeaker model separately.

The headline EERs (0.66-0.80%) are on clean celebrity interview audio. They say little about this use case.

## 3. Why accuracy will be worse than the model cards

- **Codec compression (Discord uses Opus).** The SVeritas benchmark reports that performance drops substantially for cross-language trials, age mismatches and codec-induced compression across several state-of-the-art models. Its abstract does not name ECAPA-TDNN, so per-model numbers need the full PDF **[src, thin for ECAPA]** ([SVeritas, arXiv:2509.17091](https://arxiv.org/abs/2509.17091)).
- **Language mismatch.** Same benchmark: cross-language degradation. The three models above were trained on English or multilingual celebrity data, not German gaming chat. Enrolling and testing in the same language avoids the cross-language trial case, so seeding profiles from real German Clips helps **[est]**.
- **Short turns.** AssemblyAI says each speaker should talk for at least 30 seconds uninterrupted, and speakers who only say short phrases may not be separated reliably ([AssemblyAI diarization docs](https://www.assemblyai.com/docs/speech-to-text/speaker-diarization)). Clips are short and reactive, so many Speakers will have little speech **[est]**.
- **Crosstalk and noise.** AssemblyAI says cross-talk reduces accuracy, and background noise, echoes or playback of recorded audio can interfere (same page). Diarization error is also high with overlap: pyannote 3.1 DER ranges from 7.8% (REPERE) to 24.4% (AliMeeting) and 50.0% (AVA-AVD), measured with overlapped speech counted and no forgiveness collar ([3.1 card](https://huggingface.co/pyannote/speaker-diarization-3.1)). Community-1 reports 17.0% on AMI and 20.3% on AliMeeting ([community-1 card](https://huggingface.co/pyannote/speaker-diarization-community-1)). A wrong diarization split corrupts the embedding that identification then uses.
- **Performed voices.** A tabletop-RPG paper found both pyannote and WeSpeaker had higher confusion when players altered their voices for characters, and WeSpeaker underestimated the number of speakers ([Remme and Tang, arXiv:2502.12714](https://arxiv.org/abs/2502.12714)). Gaming banter (impressions, shouting) is similar **[est]**.
- **Game audio on the same track.** No primary source I found measures speaker verification with game sound effects mixed in **[thin]**.

**[est] Realistic expectations**, for enrolled users in a 5-15 person library, Clips with 2-4 Speakers:

- Speaker with 20+ seconds of clean speech: right identity most of the time (guess: 85-95%).
- Speaker with under 5 seconds: close to unreliable (guess: 50-70%); should return "unknown".
- Similar-sounding friends or heavy overlap: confusions between two users, so a margin check (best versus second-best score) is required.
- These are guesses, not measurements. The only way to know is to label about 30-50 of the group's own Clips and measure (see Open questions).

## 4. Cloud speaker identification

| Service | Identifies named speakers? | Notes | Source |
|---|---|---|---|
| Azure AI Speaker Recognition | Was yes (enrolled profiles) | Retirement date 2025-09-30; new Limited Access registrations paused. Not an option. | [retirement notice (third-party mirror)](https://mc.merill.net/message/AZ-azure-ai-speaker-recognition-retirement), [Limited Access page](https://learn.microsoft.com/en-us/legal/cognitive-services/speech-service/speaker-recognition/limited-access-speaker-recognition) (seen only via search snippet **[thin]**; the current Azure Speech overview no longer lists speaker recognition) |
| Deepgram | No. Anonymous numeric labels and `speaker_confidence` only | | [docs](https://developers.deepgram.com/docs/diarization) |
| AssemblyAI | Replaces labels with names from a `known_values` list (`speaker_type: "name"`). Docs do not mention voice enrollment | Appears to assign names from transcript content, not voices **[thin]** | [docs](https://www.assemblyai.com/docs/speech-to-text/speaker-diarization) |
| ElevenLabs Scribe | `infer_speaker_names` infers names from the conversation (introductions, greetings). `use_speaker_library` matches against a workspace speaker library, but the docs I could fetch do not explain how to register speakers **[thin]** | German supported; up to 32 speakers; retention not stated | [capabilities](https://elevenlabs.io/docs/capabilities/speech-to-text), [API reference](https://elevenlabs.io/docs/api-reference/speech-to-text/convert) |
| pyannoteAI voiceprints | Yes. A voiceprint is made from at most 30 s of one person alone; language-agnostic; `/identify` matches against voiceprints | Outputs are deleted 24 h after the job, so you store the voiceprints yourself. Billed per voiceprint and per audio second (20 s minimum). Warns a voiceprint may match even if the person is absent. | [docs](https://docs.pyannote.ai/tutorials/identification-with-voiceprints) |

Takeaways:

- Only pyannoteAI documents real voice-based identification with enrollment, and it hands the voiceprint back, so the biometric data lives in your database.
- Name inference from speech content works only when people say names. Discord friends sometimes address each other by name, but it will be sparse **[est]**.
- Prices were not captured; each vendor's billing page needs a check before any cost estimate.

**LLM-based approaches.** I found no primary source showing an LLM identifying a speaker from audio. An LLM can use Transcript text to guess names (what ElevenLabs and AssemblyAI appear to do) and could help break ties using context such as someone being addressed by name **[est]**. Supporting evidence only, never the primary identifier.

## 5. Heuristics that need no enrollment

1. **Uploader prior.** The uploader's own mic is the cleanest, loudest source, so the dominant Speaker in a Clip is very likely the uploader. This is reasoning from how the audio is recorded, not a published result **[est]**. It fails when someone else uploads the Clip, for compilations, and for legacy Clips with no `uploaded_by`.
2. **Cross-clip clustering.** Cluster each Speaker's embedding across the whole library (under 500 Clips) to build per-person profiles, then let a human name each cluster once. Combined with the uploader prior, the dominant Speaker in each of user X's uploads seeds X's profile: self-enrollment from real data, in the right acoustic conditions (Discord plus game audio). No source evaluates this exact pipeline **[thin]**. It needs outlier handling: sometimes the dominant voice is a friend.
3. **Explicit enrollment.** Each user records about 30 seconds of normal speech. Easy to build, but clean enrollment audio mismatches the Discord-plus-game test conditions, so seeding from real Clips (heuristic 2) probably matches better **[est]**.

## 6. CPU cost

- No first-party CPU figure exists for community-1: its card gives only GPU timing (H100, 37 s per hour of audio in a search snippet; the README gives 31 s) and says pipelines run on CPU by default ([card](https://huggingface.co/pyannote/speaker-diarization-community-1), [README](https://github.com/pyannote/pyannote-audio)).
- A search-result summary attributed an older CPU measurement to an arXiv paper: pyannote 3.1 about 2.2 s of compute per second of audio and WeSpeaker about 0.67 s per second on one Xeon Gold 6136. I could not verify this in the paper **[thin]**. A third-party `diarize` PyPI package claims RTF 0.12 versus 0.86 for pyannote, self-reported **[thin]**.
- Practical reading **[est]**: diarization alone on CPU may be near or above real time. Identification is cheap on top (one embedding per Speaker per Clip, not per second). A backfill of under 500 Clips is a one-off overnight job. Benchmark on the real server.

## 7. Licensing

- SpeechBrain ECAPA: Apache-2.0 ([card](https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb)).
- WeSpeaker wrapper and TitaNet: CC-BY-4.0, attribution required ([WeSpeaker](https://huggingface.co/pyannote/wespeaker-voxceleb-resnet34-LM), [TitaNet](https://huggingface.co/nvidia/speakerverification_en_titanet_large)).
- pyannote community-1: CC-BY-4.0, gated download (accept conditions, share Hugging Face details; offline use needs cloning the gated repo) ([card](https://huggingface.co/pyannote/speaker-diarization-community-1)). The pyannote.audio code is MIT ([README](https://github.com/pyannote/pyannote-audio)). Pipeline 3.1 is MIT and gated ([card](https://huggingface.co/pyannote/speaker-diarization-3.1)).
- The WeSpeaker card says the model follows the licence of its dataset (VoxCeleb). Whether VoxCeleb's terms constrain a self-hosted friend-group use was not checked **[thin]**.

## 8. Privacy and GDPR (Germany)

- GDPR Art. 4(14) defines biometric data as personal data from specific technical processing that allows or confirms the unique identification of a person. Art. 9(1) prohibits processing biometric data for uniquely identifying a person, and Art. 9(2)(a) lifts that with explicit consent for specified purposes ([GDPR text, EUR-Lex](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679)). The Art. 9(1) wording was read from a fetch summary, not the full article text **[thin]**.
- Recital 51 says photographs count as biometric only when processed through a specific technical means allowing unique identification (same source). By analogy, a recording is ordinary personal data, but a **speaker embedding used to identify someone is likely biometric data** **[est, my reading; not legal advice]**.
- Art. 2(2)(c) excludes processing by a natural person "in the course of a purely personal or household activity"; Recital 18 still applies the rules to those providing the means (same source). A private server for friends may fall under the exemption, but whether it does is a legal question I cannot settle **[thin]**.
- Practical posture **[est]**: per-user opt-in with explicit consent, revocable, with deletion that removes the stored embedding. Sending voiceprints or audio to a cloud service adds a third-party processor and is harder to justify than local processing.
- Feeds the map's "Consent and privacy" open item.

## 9. Effort estimate **[est]**

Assumes diarization and transcription already exist via sibling tickets.

| Slice | Work | Rough effort |
|---|---|---|
| Anonymous labels only (fallback) | Comes with diarization | 0 extra |
| Per-Speaker embedding stored with the Enrichment | New table via a `fork_NNN_` Alembic revision; one embedding per Speaker per Clip | 1-2 days |
| Uploader-prior naming + cluster review UI | Match dominant Speaker to uploader; cluster across library; one "who is this?" screen | 3-5 days |
| Explicit enrollment + consent UI + delete | Record or upload sample, store embedding, opt-in flag | 2-4 days |
| Measuring on real Clips | Hand-label 30-50 Clips, pick thresholds | 1-2 days |
| Cloud voiceprint path (pyannoteAI) | Not recommended; see privacy | 2-3 days if wanted |

## Recommendation

1. Ship **anonymous Speaker labels** with the first Enrichment slice. Do not block on naming.
2. Store a per-Speaker **embedding** with each Speaker from day one, so naming can be added later without re-processing audio. Treat it as biometric data: opt-in, deletable.
3. Add naming as a **suggestion**: uploader prior first, then cross-clip clustering where a human confirms each cluster once, then optional enrollment. Show "Probably Nico" only above a threshold with a margin to the runner-up, otherwise stay anonymous. A human corrects mistakes.
4. Use a **local** embedding model (the one bundled with the chosen diarizer, or SpeechBrain ECAPA under Apache-2.0). Do not use cloud speaker-ID: Azure is retired, Deepgram has none, and the others either guess from transcript text or move biometric data off the server.
5. Gate the naming feature on a **measurement pass** over 30-50 hand-labelled Clips; if accuracy is below what the group tolerates, remain anonymous.

## Open questions

- What is the actual identification accuracy on the group's own Clips (Discord Opus, German, game audio on one track)? Needs the labelled test set.
- Does the chosen diarizer expose usable per-Speaker embeddings, or must we run a second model?
- Is the uploader actually the dominant Speaker in the group's Clips? How often does someone other than the clipper upload?
- Does the household exemption cover this server, and what consent wording do friends need? (Feeds the map's consent item.)
- What can a user control: opt out of being named, of having an embedding stored, of cloud-processed audio?
- Should an unnamed Speaker be a persistent library-wide cluster ("Speaker 3") or reset per Clip?
- Do VoxCeleb-derived licences restrict this self-hosted use? (not checked)
- Vendor prices were not collected; needed only if the cloud path is reconsidered.
