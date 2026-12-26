# Corrections may contain Crosstalk

_Since [ADR 0002](0002-two-speech-models.md) the machine's Transcript can contain Crosstalk too._

Scribe never outputs overlapping words, and the timeline editor used to keep every word clear of every other. Friends talk over each other all the time, though, so a Correction may now hold Crosstalk: words of different Speakers that overlap in time. One Speaker's own words still never overlap, and every edit that would make them overlap (drawing, retiming, moving to another Speaker, merging) is refused or stops at the neighbour. The server enforces the same rule on every Correction save, since API tokens can save Corrections too. Typing extra words into a word never makes Crosstalk: it only comes from placing words on the timeline on purpose.

## Consequences

- Turn building changes on both sides together (`group_turns` on the server, `buildTurns` in the editor). Another Speaker ends a Turn only by speaking in one of its pauses; Crosstalk over it does not. Turns may then overlap in time and are ordered by start, so Clip Context readers (Gemini, fireshare-highlights) can see overlapping turns.
- A Speaker's voice spans for embedding leave out every stretch where another Speaker also talks, so a Voice Profile never learns from two voices mixed together.

## Considered Options

- **Keep words strictly non-overlapping**: simpler, and matches Scribe. Rejected because a missed interjection over someone else's sentence could not be written down at its true time.
- **Keep the old turn rule, where any Speaker change ends a turn**: Crosstalk would then cut a sentence into many tiny alternating lines.
- **Group turns per Speaker by pauses alone**: quick back-and-forth without overlap would collapse into one line per Speaker and lose the order of the conversation.
