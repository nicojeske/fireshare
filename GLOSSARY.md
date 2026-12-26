# Fireshare (fork)

A self-hosted library of gaming clips shared within a friend group, extended in this fork toward LLM-assisted highlight compilations.

## Language

### Library

**Clip**:
A single recorded gameplay video in the library, with its trim, crop, game and tags.
_Avoid_: Video (except when naming the code model), recording

**Uploader**:
The account a clip was uploaded through. Often a shared account, so it says nothing about whose recording the clip is.
_Avoid_: Owner, author

**API token**:
A secret that lets a tool such as SteamReplay act as one account: upload clips, and read their Clip Context and review clips, within that account's rights.
_Avoid_: Upload token

**Library token**:
A read-only secret (`fsr_`) that lets a tool read the library API (Clip Context, video downloads). It acts as no account and cannot write; an API token is the one that can.
_Avoid_: API token (that is the account-bound `fsk_` one), read token

**Person**:
A member of the friend group, known in the library by their person tag. A person can be a Recorder, a named Speaker, and the owner of a Fireshare account.
_Avoid_: User (an account, not a human), player, member

**Recorder**:
The person whose screen and point of view a clip shows: the Uploader when the Uploader is a person's own account, unknown otherwise. Two clips of the same moment from different Recorders are duplicate POVs.
_Avoid_: Uploader (a different thing), POV owner

**Gaming night**:
One evening of the group playing together, counted from midday to 6 am the next morning by when its clips were recorded (or uploaded, when that's all that is known). Worked out when needed, never kept as a thing of its own.
_Avoid_: Session (Steam's word for a recording), event, batch

**Group Lore**:
The friend group's running gags, nicknames and who's who, written down by hand so that an LLM can understand in-jokes and names. One note for the whole group, together with its Lore Terms.
_Avoid_: Context (overloaded), prompt

**Lore Terms**:
The names and words of Group Lore listed one by one, spelled the way the group spells them, so that speech recognition and written text get them right.
_Avoid_: Keyterms (the provider's word), vocabulary

### Clip context

**Source Note**:
What the tool a clip came from said about it at upload (its highlight kind, the reason it was picked, a quote), kept as a hint for the LLM, never as fact.
_Avoid_: Seed context, highlight data

**Clip Context**:
Everything known about what happens inside a clip, gathered so an LLM can judge it without watching it.
_Avoid_: Metadata (too broad), clip info

**Key Moment**:
The span inside a clip that carries its point: from the setup, through the payoff, to the end of the reaction.
_Avoid_: Highlight (the whole clip already is one), segment

**Enrichment**:
Deriving clip context from a clip's audio and frames.
_Avoid_: Analysis, processing, tagging

**Transcript**:
The time-coded speech in a clip, split into turns by speaker.
_Avoid_: Subtitles, captions (captions are what a compilation shows on screen)

**Unsure word**:
A word of a Transcript that was probably misheard: the second speech model heard nothing there, or surely heard another word. It stops being unsure once a person touches or confirms it.
_Avoid_: Low confidence, doubtful

**Turn**:
A stretch of a Transcript one Speaker says without a long pause. Another Speaker ends it only by speaking in one of its pauses; Crosstalk over it does not. Turns follow from the words and their Speakers and are never kept on their own: a word added between two turns of the same Speaker joins them into one. Shown as a line in the editor's Transcript panel.
_Avoid_: Line (only the panel's look), utterance, segment

**Crosstalk**:
Two Speakers talking at once: words of different Speakers that overlap in time. One Speaker's own words never overlap. A Transcript has it where one Speaker talks into another's sentence; a Correction can add more.
_Avoid_: Overlap (too generic), interruption

**Speaker**:
A distinct voice in one clip's transcript, named as a person once a human confirms who it is, and anonymous otherwise. The same person in two clips is two Speakers.
_Avoid_: Player, participant

**Correction**:
A person's edited version of a clip's Transcript and its Speakers, which every reader uses in place of the machine's, kept next to the unchanged original.
_Avoid_: Override, edit, fix

**Review state**:
Whether a person has checked a clip's Transcript: awaiting review, reviewed or skipped.
_Avoid_: Status, approval

**Reviewer**:
An account that may review a clip (correct its words, name its Speakers, set its Review state, revert to the automatic Transcript): every account that may edit the clip, and every account that may upload if the clip is its own, isn't private, or it may see private clips. Reviewing gives no other right over the clip.
_Avoid_: Editor (may also change title, trim and privacy), approver

**Reviewing now**:
An account has the clip open for review, as its client last reported within two minutes. Shown to other Reviewers so they pick another clip; it is information, never a lock, and not a Review state.
_Avoid_: Lock, claim, presence

**Voice Profile**:
How a person's voice sounds, learned only from the Speakers of reviewed clips that a human named as that person. It suggests names for new Speakers and never names anyone on its own. It also answers SteamReplay's lookups (`POST /api/voices/identify`: who speaks in each excerpt of an audio file), and learns nothing from them.
_Avoid_: Voiceprint, speaker model

### Compilation

Highlight Compilations (Edit Plan, Review Round, Drafting Rules, Caption, Effect, Effect Recipe) are built by a separate project, fireshare-highlights (`~/projects/fireshare-highlights`), and its `GLOSSARY.md` defines those terms. This glossary covers only what the library and Enrichment need.

**Highlight Compilation**:
A single video cut together from moments of several clips, such as a recap of one or more gaming nights or a funny-moments reel. Built outside Fireshare from the library's Clip Context.
_Avoid_: Montage (a style, not the thing), highlight video, reel
