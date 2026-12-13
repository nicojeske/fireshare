#!/usr/bin/env python3
"""Measure a Fireshare video library from its db.sqlite (read-only, stdlib only).

Usage:  python3 -I measure_library.py /path/to/data/db.sqlite > library-report.md

Opens the database read-only (mode=ro); writes nothing. Reports clip count and
durations, clips per week, uploaders, audio tracks / resolution / codecs (from
the ffprobe streams Fireshare stores in video_info.info), time overlap between
clips of different uploaders, and candidate clips for an evaluation set.
Titles are printed so a human can pick; the report stays local unless shared.
"""
import json
import sqlite3
import statistics
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta

SESSION_GAP = timedelta(hours=1)  # clips closer than this belong to one session


def parse_ts(s):
    if not s:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            pass
    return None


def pct(values, p):
    if not values:
        return 0
    s = sorted(values)
    return s[min(len(s) - 1, int(round(p / 100 * (len(s) - 1))))]


def fmt_dur(sec):
    sec = int(sec or 0)
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}h{m:02d}m{s:02d}s" if h else f"{m}m{s:02d}s"


def main(db_path):
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        """
        SELECT v.video_id, v.path, v.available, v.created_at, v.recorded_at,
               v.uploaded_by, v.source_folder, u.username,
               i.title, i.duration, i.width, i.height, i.info,
               (SELECT g.name FROM video_game_link l JOIN game_metadata g ON g.id = l.game_id
                 WHERE l.video_id = v.video_id LIMIT 1) AS game
          FROM video v
          LEFT JOIN video_info i ON i.video_id = v.video_id
          LEFT JOIN user u ON u.id = v.uploaded_by
         GROUP BY v.video_id
        """
    ).fetchall()

    clips = []
    for r in rows:
        streams = []
        try:
            streams = json.loads(r["info"]) if r["info"] else []
        except ValueError:
            pass
        if isinstance(streams, dict):
            streams = streams.get("streams", [])
        audio = [s for s in streams if s.get("codec_type") == "audio"]
        video = [s for s in streams if s.get("codec_type") == "video"]
        recorded = parse_ts(r["recorded_at"])
        created = parse_ts(r["created_at"])
        dur = r["duration"] or 0.0
        # recorded_at comes from the filename/mtime, i.e. when the clip was saved: treat it as the end.
        end = recorded or created
        clips.append(dict(
            id=r["video_id"], available=bool(r["available"]), title=r["title"] or "",
            path=r["path"], dur=dur, w=r["width"], h=r["height"], game=r["game"] or r["source_folder"] or "?",
            uploader=r["username"] or (f"folder:{r['source_folder']}" if r["source_folder"] else "unknown"),
            uploader_known=r["uploaded_by"] is not None,
            created=created, recorded=recorded, end=end,
            start=(end - timedelta(seconds=dur)) if end else None,
            n_audio=len(audio), audio=audio, video=video[0] if video else None,
            ts_source="recorded_at" if recorded else ("created_at" if created else "none"),
        ))

    live = [c for c in clips if c["available"]]
    out = []
    p = out.append
    p(f"# Fireshare library report ({datetime.now():%Y-%m-%d})\n")

    # --- counts and durations
    durs = [c["dur"] for c in live]
    p("## Clips and durations\n")
    nrows = con.execute("SELECT count(*), count(DISTINCT video_id) FROM video").fetchone()
    p(f"- Clips: {len(clips)} unique video_ids ({nrows[0]} video rows), {len(live)} available")
    p(f"- Total duration (available): {fmt_dur(sum(durs))} ({sum(durs)/3600:.2f} h)")
    if durs:
        p(f"- Duration min / p10 / median / p90 / max: {fmt_dur(min(durs))} / {fmt_dur(pct(durs,10))} / "
          f"{fmt_dur(statistics.median(durs))} / {fmt_dur(pct(durs,90))} / {fmt_dur(max(durs))}")
        p(f"- Mean: {fmt_dur(statistics.mean(durs))}")
    buckets = [(0, 15), (15, 30), (30, 60), (60, 120), (120, 300), (300, 900), (900, 10**9)]
    p("\n| Duration | Clips | Share of total time |\n|---|---|---|")
    for lo, hi in buckets:
        sel = [d for d in durs if lo <= d < hi]
        label = f"{lo}s–{hi}s" if hi < 10**9 else f"≥{lo}s"
        p(f"| {label} | {len(sel)} | {100*sum(sel)/max(sum(durs),1):.0f}% |")

    # --- timestamps, weeks, uploaders
    p("\n## Timeline and uploaders\n")
    p(f"- Timestamp source: {dict(Counter(c['ts_source'] for c in live))}")
    dated = sorted([c for c in live if c["end"]], key=lambda c: c["end"])
    if dated:
        first, last = dated[0]["end"], dated[-1]["end"]
        weeks = max((last - first).days / 7, 1)
        p(f"- Span: {first:%Y-%m-%d} → {last:%Y-%m-%d} ({weeks:.1f} weeks), mean {len(dated)/weeks:.1f} clips/week")
        per_week = Counter(c["end"].strftime("%G-W%V") for c in dated)
        recent = sorted(per_week.items())[-12:]
        p("- Last 12 active ISO weeks: " + ", ".join(f"{w}: {n}" for w, n in recent))
        # ingest rate by created_at (when Fireshare saw it) over the last 8 weeks
        cutoff = datetime.now() - timedelta(weeks=8)
        new = [c for c in live if c["created"] and c["created"] >= cutoff]
        p(f"- Ingested in the last 8 weeks (created_at): {len(new)} ({len(new)/8:.1f}/week)")
    up = Counter(c["uploader"] for c in live)
    p(f"- Uploaders: {len(up)} ({sum(1 for c in live if c['uploader_known'])} clips with a user, rest by folder/unknown)")
    p("\n| Uploader | Clips | Duration |\n|---|---|---|")
    for u, n in up.most_common():
        p(f"| {u} | {n} | {fmt_dur(sum(c['dur'] for c in live if c['uploader']==u))} |")
    games = Counter(c["game"] for c in live)
    p("\n- Top games/folders: " + ", ".join(f"{g} ({n})" for g, n in games.most_common(10)))

    # --- streams
    p("\n## Streams\n")
    p(f"- Audio tracks per clip: {dict(sorted(Counter(c['n_audio'] for c in live).items()))}")
    p(f"- Audio codecs (all tracks): {dict(Counter(a.get('codec_name') for c in live for a in c['audio']))}")
    p(f"- Audio layouts/channels: {dict(Counter((a.get('channel_layout') or a.get('channels')) for c in live for a in c['audio']))}")
    p(f"- Audio sample rates: {dict(Counter(a.get('sample_rate') for c in live for a in c['audio']))}")
    titled = Counter((a.get('tags') or {}).get('title') for c in live for a in c['audio'] if (a.get('tags') or {}).get('title'))
    if titled:
        p(f"- Audio track titles: {dict(titled)}")
    p(f"- Video codecs: {dict(Counter((c['video'] or {}).get('codec_name') for c in live))}")
    p(f"- Resolutions: {dict(Counter(f'{c['w']}x{c['h']}' for c in live).most_common(8))}")
    fps = Counter((c['video'] or {}).get('avg_frame_rate') for c in live)
    p(f"- Frame rates: {dict(fps.most_common(6))}")
    missing = sum(1 for c in live if not c["video"])
    if missing:
        p(f"- Clips without stored ffprobe info: {missing}")

    # --- overlap between uploaders
    p("\n## Overlap between uploaders\n")
    p("Interval per clip = [recorded_at − duration, recorded_at]; recorded_at is assumed to be the save time.\n")
    overlaps, same_up = [], []
    for i, a in enumerate(dated):
        for b in dated[i + 1:]:
            if b["start"] > a["end"] + timedelta(minutes=2):
                if b["start"] - a["end"] > timedelta(hours=6):
                    break
                continue
            if a["start"] < b["end"] and b["start"] < a["end"]:
                ov = (min(a["end"], b["end"]) - max(a["start"], b["start"])).total_seconds()
                if ov >= 1:
                    (overlaps if a["uploader"] != b["uploader"] else same_up).append((a, b, ov))
    any_ov = {c["id"] for a, b, _ in overlaps + same_up for c in (a, b)}
    p(f"- Overlapping pairs, any uploader: {len(overlaps) + len(same_up)}; clips in at least one: {len(any_ov)} "
      f"({100*len(any_ov)/max(len(dated),1):.0f}%)")
    in_overlap = {c["id"] for a, b, _ in overlaps for c in (a, b)}
    p(f"- Cross-uploader overlapping pairs: {len(overlaps)}; clips in at least one: {len(in_overlap)} "
      f"({100*len(in_overlap)/max(len(dated),1):.0f}% of dated clips)")

    # sessions: chain clips (any uploader) with gaps < SESSION_GAP
    sessions, cur = [], []
    for c in dated:
        if cur and c["start"] - max(x["end"] for x in cur) > SESSION_GAP:
            sessions.append(cur)
            cur = []
        cur.append(c)
    if cur:
        sessions.append(cur)
    multi = [s for s in sessions if len({c["uploader"] for c in s}) > 1]
    p(f"- Sessions (gap > {SESSION_GAP}): {len(sessions)}; with more than one uploader: {len(multi)}; "
      f"median clips/session: {statistics.median([len(s) for s in sessions]) if sessions else 0}")
    p("\nLargest overlaps:\n\n| Clip A | Uploader A | Clip B | Uploader B | Overlap |\n|---|---|---|---|---|")
    for a, b, ov in sorted(overlaps + same_up, key=lambda t: -t[2])[:15]:
        p(f"| `{a['id']}` {a['title'][:40]} | {a['uploader']} | `{b['id']}` {b['title'][:40]} | {b['uploader']} | {ov:.0f}s |")

    # --- evaluation-set candidates
    p("\n## Evaluation-set candidates\n")
    p("Pick about 10 by watching them: German banter, a quiet clip, loud action, overlapping POVs, "
      "plus spread over uploaders, games and durations.\n")

    def table(title, cs, n=8):
        p(f"\n### {title}\n\n| id | Title | Uploader | Game | Duration | Audio tracks | Res |\n|---|---|---|---|---|---|---|")
        for c in cs[:n]:
            p(f"| `{c['id']}` | {c['title'][:50]} | {c['uploader']} | {c['game']} | {fmt_dur(c['dur'])} | {c['n_audio']} | {c['w']}x{c['h']} |")

    ov_clips = [c for c in dated if c["id"] in any_ov]
    table("In a time overlap, any uploader (possible duplicate POVs)", sorted(ov_clips, key=lambda c: c["end"], reverse=True), 10)
    med = statistics.median(durs) if durs else 0
    table("Around the median duration, one per uploader", list({c["uploader"]: c for c in sorted(live, key=lambda c: abs(c["dur"] - med), reverse=True)}.values()))
    table("Longest", sorted(live, key=lambda c: -c["dur"]), 5)
    table("Shortest", sorted(live, key=lambda c: c["dur"]), 5)
    multi_audio = [c for c in live if c["n_audio"] > 1]
    if multi_audio:
        table("More than one audio track", multi_audio, 8)
    table("Most recent", sorted(dated, key=lambda c: c["end"], reverse=True), 8)

    print("\n".join(out))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
