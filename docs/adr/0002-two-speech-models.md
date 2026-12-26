# MAI writes the Transcript, Scribe listens along

In blind checks by ear MAI-Transcribe-2.5 beat Scribe v3 on the words and on who said them, so it now writes the Transcript. It returns no laughter and no word confidence, though. Scribe v3 therefore still hears every Clip: its laughter events are kept, and a word is marked unsure where Scribe heard nothing or surely heard something else. Both run through OpenRouter with zero data retention.

## Consequences

- A Clip costs two requests. If only Scribe fails, the Transcript is kept without laughter and unsure marks, and the step says so. If MAI fails, the step fails.
- MAI never overlaps words: it alternates between two Speakers word by word. Each interrupted word is held until its Speaker's next one, up to 0.8 s, so a sentence stays one Turn and the machine's Transcript can contain Crosstalk. The words carry this, so the turn rule of ADR 0001 did not change and Corrections kept their Turns.
- The Enrichment step is still called `scribe`, because stored rows, raw replies and API clients use that name. Transcripts from Scribe alone stay readable, `logprob` included.

## Considered Options

- **MAI alone**: half the requests, but no unsure words for reviewers and Gemini, and no laughter.
- **Mark every word the two models disagree on**: catches more wrong words, but marks about a fifth of all words.
- **Change the turn rule to join sentences**: would also have regrouped the Turns of every existing Correction.
