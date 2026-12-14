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
The friend group's running gags, nicknames and who's who, written down by hand so that an LLM can understand in-jokes and names.
_Avoid_: Context (overloaded), prompt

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

**Speaker**:
A distinct voice in one clip's transcript, named as a person once a human confirms who it is, and anonymous otherwise. The same person in two clips is two Speakers.
_Avoid_: Player, participant

**Voice Profile**:
How a person's voice sounds, learned only from Speakers a human confirmed as that person. It suggests names for new Speakers and never names anyone on its own.
_Avoid_: Voiceprint, speaker model

### Compilation

**Highlight Compilation**:
A single video cut together from moments of several clips, such as a recap of one or more gaming nights or a funny-moments reel.
_Avoid_: Montage (a style, not the thing), highlight video, reel

**Edit Plan**:
The LLM's proposal for a highlight compilation (which clip moments, in what order, with which transitions and captions) that a human reviews before it is rendered.
_Avoid_: EDL, script, timeline

**Review Round**:
One pass over an Edit Plan in which a human accepts, revises or vetoes its segments and may leave a note on the whole plan, followed by the LLM's redraft of everything not accepted or hand-edited.
_Avoid_: Iteration, revision (a Revise is one segment's verdict)

**Drafting Rules**:
The group's standing rules for how an Edit Plan is drafted (where a segment starts and ends, what to avoid), written down by hand from what Review Rounds taught.
_Avoid_: Few-shot examples, prompt, Group Lore (that's about the people, not the cutting)

**Caption**:
Text burned into a highlight compilation for viewers.
_Avoid_: Subtitle, transcript

**Effect**:
One light edit on a segment of an Edit Plan, such as a punch-in zoom or a sound stinger: the LLM picks its Effect Recipe and the cue it hangs on, and code sets the time.
_Avoid_: Filter, transition (a transition joins two segments), FX

**Effect Recipe**:
The reusable definition of one kind of Effect that the drafting LLM may choose from. A coding agent writes it, and it reaches the LLM only after passing a test render.
_Avoid_: Preset, template, plugin
