# API Tokens

API tokens let a script, a capture box, or any other tool push videos and
images into Fireshare without a password and without a browser session. They
also let such a tool, SteamReplay for one, read and correct the transcripts of
the clips its owner may review (see [Reading and correcting transcripts](#reading-and-correcting-transcripts)).

A token belongs to one user and carries nothing of its own: every request re-reads
that account, so the upload lands with the owner's name on it and obeys whatever
permissions they hold *at that moment*. Take away their `upload` permission,
disable the account, or delete it, and every token they made stops working on the
next call.

Tokens never expire. They end when you delete or regenerate them.

## Creating a token

Any account with the **Upload** permission (and every administrator) can make one:

**Settings → Security → API Tokens → Create token**

Name it after the machine or tool that will use it, so you know which one to
revoke later. The secret is shown **once**, on creation — Fireshare stores only a
sha256 of it and cannot show it again. If you lose it, regenerate the token to get
a new secret; the old one stops working immediately.

Each account may hold up to 20 tokens.

## Connecting an app instead

An app can get a token of its own without anybody copying a secret. This also
works for accounts that sign in with Discord and have no password. It is a
device-code flow, like signing in on a TV:

1. The app calls `POST /api/connect/start` with `{"client_name": "SteamReplay on DESKTOP-X"}`.
   The answer is `{device_code, user_code, verification_path, expires_in, interval}`.
   The request lives `expires_in` seconds (600). Each IP may start 20 requests per 5 minutes.
2. The app opens `<server><verification_path>` (`/connect?code=K7QM-2XPD`) in the
   browser and shows `user_code`. The page sends the user through the login if
   needed, names the app and shows the code, and asks them to **Allow** or **Deny**.
3. The app polls `POST /api/connect/token` with `{"device_code": "…"}` every
   `interval` seconds. The answer is `{"status": "pending"}`, `"denied"` or `"expired"`, or
   `{"status": "approved", "username": "…", "token": {…, "secret": "fsk_…"}}`.

The token is created on the poll that collects it, after re-checking the account.
It counts towards the 20 tokens and shows up in the list under the app's name. The
request can be collected once. Only the sha256 of the device code is stored, and
unknown device codes count towards the same per-IP throttle as bad tokens.

The session routes behind the page are `GET /api/connect/<user_code>`,
`POST /api/connect/<user_code>/approve` and `POST /api/connect/<user_code>/deny`.
They need the **Upload** permission.

An app disconnects with `DELETE /api/upload/token`, which deletes the token that
authenticates the request.

## Uploading

```
POST /api/upload/token
Authorization: Bearer <token>
Content-Type: multipart/form-data
```

One file per request. Whether it is filed as a video or an image is decided by its
extension — `mp4`, `m4v`, `mov`, `webm` for video; `jpg`, `jpeg`, `png`, `webp`,
`gif` for images. Anything else is rejected with a 400.

| Field | Required | Description |
| --- | --- | --- |
| `file` | yes | The media to upload. |
| `title` | no | Title for the item. Without it, Fireshare uses the filename. |
| `folder` | no | Destination folder under the media root. Defaults to the configured upload folder. |
| `game_id` | no | Fireshare game id to link the upload to. |
| `game` | no | Game *name*, matched case-insensitively against games already in the library. Ignored when `game_id` is given; a name that matches nothing is a 400. |
| `tag_ids` | no | Comma-separated tag ids. |
| `lastModified` | no | The file's original modified time, in milliseconds since the epoch. When the file carries no date in its metadata or its name, the item is dated by this instead of the moment the upload finished. Missing or future values are ignored. |
| `recordedAt` | no | When the clip was really recorded, as an ISO-8601 time with a UTC offset. Overrides every other date. Videos only. |
| `kind`, `reason`, `quote` | no | The Source Note: what the uploading tool says about the clip. Videos only. |
| `uses` | no | Comma-separated video ids of the clips a Highlight Compilation was cut from. Only read with `kind=highlight_compilation`; an unknown id is a 400. |

The token goes in a header, never a query string — a URL ends up in proxy access
logs and shell history. `X-Fireshare-Token: <token>` works as an alternative to
`Authorization: Bearer`.

```bash
curl -X POST https://fireshare.example.com/api/upload/token \
  -H "Authorization: Bearer fsk_your_token_here" \
  -F "file=@clip.mp4" \
  -F "title=Ace on Ascent" \
  -F "folder=uploads" \
  -F "game=VALORANT"
```

A successful upload returns `201` and describes where the file landed:

```json
{
  "status": "accepted",
  "media_type": "video",
  "filename": "clip.mp4",
  "folder": "uploads",
  "video_id": "9f2c..."
}
```

`video_id` is the id the new video will have in the library; an image upload
doesn't carry it.

`accepted` rather than `complete`: the file is on disk and Fireshare has started
scanning it in the background, exactly as it does for a browser upload. The item
appears in the library once that finishes.

### Highlight Compilations

A video uploaded with `kind=highlight_compilation` is a Highlight Compilation: it
is never enriched and the library client's clip listing (`clips --from --to`)
leaves it out. Each clip named in `uses` shows it in its Clip Context:

```json
"used_in": [{ "video_id": "9f2c...", "title": "Friday reel", "uploaded_at": "2026-12-15T20:00:00+00:00" }]
```

Deleting the compilation removes those entries.

### Responses

| Status | Meaning |
| --- | --- |
| `201` | Stored; scanning has started. |
| `400` | No file, unsupported extension, an unknown game name, or an unknown clip in `uses`. |
| `401` | Missing, unknown, or revoked token. |
| `409` | This video is already in the library; the body identifies the existing one. |
| `413` | The file is over the demo-mode upload limit (demo instances only). |
| `429` | Too many invalid tokens from this address. Retry after the `Retry-After` header. |
| `503` | An image was uploaded but `IMAGE_DIRECTORY` is not configured. |

## Uploading in chunks

Large videos can go up a piece at a time instead of in one request:

```
POST /api/upload/token/chunked
Authorization: Bearer <token>
Content-Type: multipart/form-data
```

Send each chunk as its own request, in any order, using the same `checkSum`
throughout. Every request but the last answers `202` with a count of the parts
held so far; whichever one completes the set reassembles the file and answers
`201` exactly as `/api/upload/token` does — including the `409` when the finished
video turns out to be a duplicate.

```json
{ "status": "partial", "received": 18, "total": 34 }
```

`received` is what is on the server right now, not what you have sent. If it is
lower than the number of chunks you have had accepted, the set is gone — see
*Losing a set*, below — and the upload must start again under a fresh `checkSum`.

| Field | Required | Description |
| --- | --- | --- |
| `blob` | yes | This chunk's bytes. |
| `chunkPart` | yes | 1-based index of this chunk. |
| `totalChunks` | yes | How many chunks make up the file (max 20000). |
| `checkSum` | yes | A caller-chosen id grouping the chunks. `A-Z a-z 0-9 _ -` only. |
| `fileName` | yes | The finished file's name; its extension picks video or image. |
| `fileSize` | yes | The finished file's size in bytes, verified after reassembly. |

**`folder` must be identical on every chunk.** It decides which directory the
parts are written into, so a chunk that names a different folder — or omits it,
and so lands in the default — leaves its part somewhere the completing request
will not look. The set then never completes and the upload sits at `202` forever.

`title`, `game_id`, `game`, `tag_ids`, `lastModified`, `recordedAt`, `kind`,
`reason`, `quote` and `uses` are read from whichever request completes
the set. Since you cannot know in advance which one that is, send them on every
chunk as well.

Pick a `checkSum` that is unique per upload; two files sharing one will have their
chunks mixed together. A content hash of the file is the obvious choice, and is
where the name comes from — though if the same file may be uploaded to two folders
at once, add something to tell the two apart.

Send one file's chunks one at a time. Two requests that both observe a complete
set will both try to reassemble it, and the one that loses finds the parts already
consumed and answers `500`. Uploading several *files* at once is fine.

### Losing a set

Parts live on disk until the upload completes. They survive a restart, and are
swept only once they are a day old — so an interrupted upload can usually be
resumed by sending the chunks that were never accepted.

Two things end a set early, and both look the same from outside: the daily sweep
catching an upload that took longer than that, and anything that clears the media
directory underneath Fireshare. Either way the `received` count in the `202` drops
below what you have sent, which is the signal to discard the `checkSum` and start
the file again.

A `500` reading `File size mismatch after reassembly` is also a start-over rather
than something to retry a chunk against: reassembly consumes the parts as it goes,
so there is nothing left to resume from.

```bash
# 8 MiB chunks, in order
split -b 8388608 -d -a 4 big.mp4 chunk_
total=$(ls chunk_* | wc -l | tr -d ' ')
size=$(wc -c < big.mp4 | tr -d ' ')
id=$(shasum -a 256 big.mp4 | cut -c1-32)

i=1
for c in chunk_*; do
  curl -X POST https://fireshare.example.com/api/upload/token/chunked \
    -H "Authorization: Bearer fsk_your_token_here" \
    -F "blob=@$c" \
    -F "chunkPart=$i" \
    -F "totalChunks=$total" \
    -F "checkSum=$id" \
    -F "fileName=big.mp4" \
    -F "fileSize=$size" \
    -F "title=A long clip"
  i=$((i + 1))
done
```

## Listing folders, games and tags

To offer real choices rather than making a user type a folder name from memory:

```bash
curl https://fireshare.example.com/api/upload/token/options \
  -H "Authorization: Bearer fsk_your_token_here"
```

```json
{
  "default_folder": "uploads",
  "folders": {
    "video": ["uploads", "clips"],
    "image": ["uploads", "screenshots"]
  },
  "games": [
    { "id": 3, "name": "VALORANT", "steamgriddb_id": 12345 }
  ],
  "tags": [
    { "id": 7, "name": "Clutch", "color": "#FF5733" }
  ]
}
```

Every game in the library is listed, including ones with nothing linked to them
yet — `/api/games` hides those, but they are exactly the games an upload might be
the first to use, and the `game` field already accepts them.

### Tags

`tags` lists the tags an upload may name, sorted by name. Send the ids you want
as the upload's comma-separated `tag_ids`. `color` is the tag's hex colour, or
`null` if it has none.

Which tags appear follows the rule the tag listings in the browser use:

* A token whose account can **view private media** sees every tag.
* Any other token sees the tags that are on at least one public item, plus the
  tags that are on nothing at all yet.

The only tags left out are ones that appear solely on private media, which
`/api/tags` hides from the same accounts. Unused tags are included on purpose.
`/api/tags` doesn't recognise API tokens and would leave them out, but a tag
created a moment ago is exactly the one somebody setting up an upload has come to
choose.

`tag_ids` is not checked against this list, so an id for a tag that has since
been deleted is accepted. Read the list again before relying on an id you stored
earlier.

An instance older than this field doesn't send `tags` at all, which is not the
same as having no tags. Treat a missing key as "this Fireshare can't list tags".

### Folder rules

`folder_rules` is the folder-to-game mapping Fireshare uses when scanning: media
found in a listed folder is tagged with that folder's game.

```json
{
  "folder_rules": {
    "video": [{ "folder": "valorant", "game_id": 3, "game": "VALORANT" }],
    "image": [{ "folder": "screenshots", "game_id": 3, "game": "VALORANT" }]
  }
}
```

A tool deciding where to put an upload can read it the other way round: send a
clip to the folder its game already owns and Fireshare tags it on the way in,
without the upload having to name a game at all. Rules pointing at a game that
no longer exists are left out, since there is nothing a caller could do with
them.

## Asking before you upload

A tool that can hash its own file first can skip the transfer entirely:

```
GET /api/upload/token/exists?video_id=<hex>
GET /api/upload/token/exists?image_id=<hex>
```

Pass exactly one of the two; passing both or neither is a `400`. Either id is the
identity Fireshare uses everywhere else: an **xxh3_128 hexdigest of the first
16 MB** of the file, 32 hex characters, exactly as `util.video_id` and
`util.image_id` compute it. Anything else is a `400`.

This is worth more than it looks, and for different reasons per media type:

* **Videos** are rejected on upload, but only once the file is on disk — which
  for a chunked upload means the whole thing has crossed the network before the
  `409` comes back.
* **Images** are never rejected. The upload is accepted and the scan folds it
  into the existing row, so a caller that does not ask first pays for the
  transfer and is told it succeeded. Asking is the only way to know.

```bash
curl "https://fireshare.example.com/api/upload/token/exists?video_id=$ID" \
  -H "Authorization: Bearer fsk_your_token_here"
```

```json
{
  "exists": true,
  "video_id": "9f2c...",
  "title": "Ace on Ascent",
  "url": "/w/9f2c..."
}
```

An image answers the same shape with `image_id` and an `/i/` url. Either kind
answers `{"exists": false}` when nothing matches, and also when the row exists but
its file is missing from disk: that upload is a restore, and Fireshare wants it.
Asking for an `image_id` on an instance with images turned off is a `503`.

Worth doing before every upload, not just a large one, and especially before
re-scanning a folder you may have sent already.

## Checking a token

`GET /api/upload/token` with the same header validates a token without uploading
anything, which is useful when setting a tool up:

```bash
curl https://fireshare.example.com/api/upload/token \
  -H "Authorization: Bearer fsk_your_token_here"
```

```json
{
  "ok": true,
  "username": "shane",
  "default_folder": "uploads",
  "images_enabled": true,
  "supported_video_types": ["m4v", "mov", "mp4", "webm"],
  "supported_image_types": ["gif", "jpeg", "jpg", "png", "webp"]
}
```

## Reading and correcting transcripts

Besides the upload routes, the token is accepted on this list of routes, and on no
other. Send it the same way (`Authorization: Bearer fsk_...`).

| Route | Does |
| --- | --- |
| `GET /api/clips/<id>/context` | the clip's Clip Context |
| `GET /api/clips/<id>/speakers` | `{speakers, persons}`: the speakers with Person suggestions, and the Persons to pick from |
| `PUT /api/clips/<id>/speakers/<label>` | set a speaker's Person: `{"person_id": int \| null}`; the answer's `correction` is the correction it wrote into, or `null`; `previous_saved_by` is who had saved that one last, if not the token's owner, else `null` |
| `PUT /api/clips/<id>/correction` | save a correction: `{"extends": id \| null, "revision": int \| null, "words": [...], "persons": {...}}`, see below |
| `DELETE /api/clips/<id>/correction` | revert to the automatic transcript (204), see below |
| `PUT /api/clips/<id>/reviewed` | mark reviewed |
| `DELETE /api/clips/<id>/reviewed` | unmark reviewed |
| `PUT /api/clips/<id>/reviewing` | say that you have the clip open for review, see below |
| `DELETE /api/clips/<id>/reviewing` | say that you left it (204) |
| `POST /api/clips/review-states` | review state of many clips, see below |
| `GET /api/clips/awaiting-review` | the queue of clips awaiting review, see below |
| `GET /api/clips/<id>/review-video` | the video to review a clip with, see below |
| `POST /api/voices/identify` | which Person speaks in each audio excerpt, see below |

On the clip routes the token needs its owner's right to review the clip, checked on
every call, reads included: the owner may edit the clip (`edit_own` for their own
uploads, `edit_any` for all), or holds `upload` and either uploaded the clip, the clip
isn't private, or they hold `view_private` (see [Reviewing clips](./Users.md#reviewing-clips)).
Without it the call is `403`
`{"error": "Your account may not review this clip."}`; an unknown clip is `404`
`{"error": "Clip not found."}`. A missing or wrong token is `401`
`{"error": "Invalid API token."}`, and too many wrong ones `429` with a
`Retry-After` header.

A forced re-run and Skip review stay web-only: a token is refused there. The
read-only library tokens (`fsr_`) gain no write route.

### Saving a correction

A correction has a `revision`. It starts at 1 and goes up with every save and with every
speaker naming that writes into it. The Clip Context (`transcript.correction`, `null` for
none), the answer to a save and the answer to a naming (`correction`) all carry it:

```json
{"id": "5f0c...", "revision": 4, "created_at": "2026-12-01T19:02:11+00:00",
 "saved_by": {"username": "tim", "display_name": "Tim", "name": "Tim", "avatar_url": null},
 "saved_at": "2026-12-01T19:20:45+00:00"}
```

State the version your words are based on, so that a save can't erase what somebody else
stored in the meantime:

| Based on | Send |
| --- | --- |
| a correction | `"extends": "<its id>", "revision": <its revision>` |
| the automatic transcript, no correction yet | `"extends": null, "revision": null` |

A word is `{"text", "start", "end", "speaker"}`. Send back `logprob` and `unsure` as the Clip
Context gave them, but only on words nobody has touched.

Any other pairing is a `400`. A save can be refused with `409`, and then stores nothing:

* `"code": "correction_outdated"`: somebody saved, named a speaker or started a
  correction since. The body also has the fields above for the correction as it is now, so
  `saved_by` (`null` if that account is gone) and `saved_at` say who and when. Read the Clip
  Context again and go on from there. `by_you` is `true` when the token's owner saved it
  last (from another PC, say): don't tell them that they changed it themselves.
* `"code": "correction_reset"`: the correction in `extends` no longer exists. It was
  reverted, or replaced by another one.

A save without the `revision` key is never refused as outdated; the last one wins.

The save that starts a correction (`"extends": null`) doesn't erase names by leaving them
out: a speaker with words that `persons` says nothing about keeps the Person it has by then,
also one somebody gave after you loaded the clip. Send `null` for a name your user cleared.
When the server took names over, the answer has `"kept_persons": {"speaker_0": 3}`. Add them to
what you send from then on: later saves are whole, so a label left out there is unnamed.

A revert can say what it is based on, so that it can't delete what somebody else stored in the
meantime: `DELETE /api/clips/<id>/correction?extends=<id>&revision=<n>` (`revision=null` for
"I saw no correction"; `extends` is optional). If the correction there is now is another one or
has another revision, the answer is the same `409` `correction_outdated` as for a save, and
nothing is deleted. If there is no correction any more, it is `204`. Without `revision` a
revert always deletes.

Naming a speaker sets one label and is never refused as outdated. Take over the revision
from its answer only if the `id` is yours and the `revision` is exactly one above yours.
Otherwise somebody else has saved in between: keep your old one, and the next save is
refused as it should be.

### Review states of many clips

```bash
curl -X POST https://fireshare.example.com/api/clips/review-states \
  -H "Authorization: Bearer fsk_your_token_here" \
  -H "Content-Type: application/json" \
  -d '{"video_ids": ["0a1b2c3d4e5f", "ffffffffffff"]}'
```

```json
{"token_queue": true, "clips": [
  {"video_id": "0a1b2c3d4e5f", "scribe_status": "done",
   "review_state": "awaiting_review", "has_correction": false}
]}
```

Up to 500 ids (`400` otherwise). Only clips the token's owner may review come back, in
request order; unknown ids and clips the owner may not review are left out.
`scribe_status` is `pending`, `running`, `done` or `failed`, or `null` for a clip
with no scribe step. `review_state` is `awaiting_review`, `reviewed` or `skipped`,
or `null` for a clip with no review state yet. A browser session may call it too.

`token_queue` says that this server has the queue and the review video below for API
tokens. It is there whatever the ids, also for `{"video_ids": []}`. A Fireshare without it
has neither (and answers `401` to a token on the queue), so ask before calling them.

### The queue of clips awaiting review

```bash
curl https://fireshare.example.com/api/clips/awaiting-review \
  -H "Authorization: Bearer fsk_your_token_here"
```

```json
[
  {"video_id": "0a1b2c3d4e5f", "title": "Back door ambush", "game": "Hunt: Showdown",
   "duration": 42.5, "uploader": {"username": "lukas", "display_name": null, "name": "lukas", "avatar_url": null},
   "own": false, "held_at": "2026-12-20T19:00:00+00:00", "saved_by": null, "saved_at": null,
   "reviewing": []}
]
```

The clips awaiting review that the token's owner may review, longest waiting first.
Clips without a review state are not in it. `own` says that the owner uploaded the clip.
`duration` is the length of the whole recording in seconds, also of a trimmed clip.
`saved_by` and `saved_at` are the last save of a correction, `null` without one.
`reviewing` names who else is reviewing the clip now (see below), empty when nobody is.

### The review video

Unlike the other routes here, this one takes an API token only: a browser session without
one is `401`. In the browser, the uncut original of a clip takes edit rights.

```bash
curl -OJ https://fireshare.example.com/api/clips/0a1b2c3d4e5f/review-video \
  -H "Authorization: Bearer fsk_your_token_here"
```

Fireshare chooses the file, so that its second 0 is always second 0 of the transcript:

* an untrimmed clip: the 720p copy, else the 1080p copy, else the 480p copy, else the original;
* a trimmed clip: always the uncut original, because the copies are cut from the trim.

The original comes in whatever format it was uploaded in; `Content-Type` says which. A clip
with no such file is `404` `{"error": "There is no video file for this clip."}`.

The answer has an `ETag`, which changes when the served file does: a new copy, a new trim.
An interrupted download goes on with `Range: bytes=<have>-` and `If-Range: <etag>`: `206`
with the rest, or `200` with the whole new file if the served one is another by now.
`If-None-Match: <etag>` is answered `304` while a cached file is still current.

### Who is reviewing a clip

While a tool has a clip open for review, it says so, and others see the owner's name on
the clip. It is information, not a lock: nothing is refused because of it, and the
review state doesn't change.

```bash
curl -X PUT https://fireshare.example.com/api/clips/0a1b2c3d4e5f/reviewing \
  -H "Authorization: Bearer fsk_your_token_here" \
  -H "Content-Type: application/json" \
  -d '{"only_if_free": true}'
```

```json
{"reported": false, "reviewing": [
  {"username": "tim", "display_name": "Tim", "name": "Tim", "avatar_url": null}
]}
```

`reviewing` names the others who are reviewing the clip now, never the token's own
account, also when that account has the clip open twice. The body is optional. With
`only_if_free`, the report isn't made (`reported` is `false`) if someone else is
reviewing the clip, so a tool can ask its user first and then report without it.

A report counts for 2 minutes. Repeat it every 30 seconds without `only_if_free` while
the clip is open, and send the `DELETE` when it closes. There is one report per clip and
account: leaving on one computer withdraws it for the other until that one renews.

The queue has the same `reviewing` list on every entry. A Fireshare that sends
`token_queue` has these routes too.

### Identifying voices

```bash
curl -X POST https://fireshare.example.com/api/voices/identify \
  -H "Authorization: Bearer fsk_your_token_here" \
  -F "audio=@excerpts.wav" \
  -F 'excerpts=[{"id": "l1", "startS": 0.0, "endS": 2.4}, {"id": "l2", "startS": 2.4, "endS": 5.0}]'
```

```json
{"excerpts": [
  {"id": "l1", "match": {"personId": 3, "tagId": 12, "name": "Lukas", "score": 0.61}},
  {"id": "l2", "match": null}
]}
```

`audio` is one 16 kHz mono 16-bit PCM WAV of at most 5 minutes; `excerpts` is a JSON
list of `{id, startS, endS}` in that file's timeline. The answer has one entry per
excerpt, in request order. A `match` is the Person with the most similar Voice
Profile, if the cosine similarity is at least 0.35, else `null` (also `null` for
everybody when no Person has a Voice Profile yet). It needs no clip and no `upload`
or edit permission: any valid token, or a browser session, will do. The server keeps
nothing: no audio, no Speaker, no voice sample, and Voice Profiles learn nothing from
it. `400` for malformed input or an excerpt outside the audio, `413` for audio over
5 minutes, `503` when the voice embedder is not installed (`requirements-enrichment.txt`).

## How this differs from public uploads

`allow_public_upload` opens `/api/upload/public` to anyone who can reach the
instance, drops everything into the public upload folder, and attributes nothing.
API tokens are the opposite: the caller is a known account, the upload is
attributed, folder and metadata are theirs to choose, and access is revoked by
deleting one token rather than by turning a feature off for everybody.

Leaving public uploads disabled and handing out tokens is the safer arrangement
for anything automated.

## Keeping tokens safe

* Treat a token like a password. Anyone holding it can upload as you.
* Give each tool its own token, so revoking one does not break the others.
* Fireshare never logs the secret. It logs the visible prefix (`fsk_xxxxxxxx`)
  when a token is created, regenerated, or deleted.
* Serve Fireshare over HTTPS if tokens cross a network you do not control — a
  bearer token in a plain HTTP request is readable in transit.
* Regenerate immediately if a token may have leaked; the old secret dies the
  moment the new one is issued.
