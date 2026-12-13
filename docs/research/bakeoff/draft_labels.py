"""Bake-off: draft hand-label sheets for the evaluation clips, for a human to correct.

Usage: python draft_labels.py <data_dir>
Writes <data_dir>/labels/<id>.md. The draft transcript comes from Scribe v2 (keyterms), the moments from the
union of the three vision models, so scores computed against corrected labels are biased toward Scribe.
Line formats (parsed by score.py):
  speaker_N: <name or ?>
  [start-end] speaker_N: text
  - moment <setup>-<payoff>-<reaction_end> funny|recap|both: description
  - event <t> <type>: description
  funny: <0-10>   recap_worthy: yes|no
"""
import json, sys, pathlib

data = pathlib.Path(sys.argv[1])
meta = json.loads((data / "meta.json").read_text())
tags = dict(l.split() for l in open(data / "clips.txt"))
(data / "labels").mkdir(exist_ok=True)
MODELS = ["google__gemini-3.8-flash", "google__gemini-3.5-flash-lite", "anthropic__claude-haiku-5.5"]

for vid, t in tags.items():
    if "eval" not in t:
        continue
    dest = data / "labels" / f"{vid}.md"
    if dest.exists():
        continue  # never overwrite human corrections
    r = json.loads((data / "out" / "stt" / "scribe-kt" / f"{vid}.json").read_text())["response"]
    turns, cur, speakers = [], None, []
    for w in r["words"]:
        if w.get("type") == "spacing":
            continue
        spk = w.get("speaker_label", "speaker_?")
        if spk not in speakers:
            speakers.append(spk)
        gap = cur and w["start"] - cur["end"] > 1.5
        if cur is None or cur["spk"] != spk or gap:
            cur = {"spk": spk, "start": w["start"], "end": w["end"], "words": []}; turns.append(cur)
        cur["words"].append(w["word"]); cur["end"] = w["end"]
    m = meta[vid]
    L = [f"# {m['title']} ({m['game'] or 'no game'}, {m['duration']:.0f} s)", "",
         f"Play: `mpv {(data / 'clips' / (vid + '.mp4')).resolve()}`", "",
         "Fix words, speaker labels and times; delete wrong moments/events, add missing ones. Keep the line formats.", "",
         "## speakers", ""] + [f"{s}: ?" for s in speakers] + ["", "## transcript", ""]
    L += [f"[{x['start']:.1f}-{x['end']:.1f}] {x['spk']}: {' '.join(x['words'])}" for x in turns]
    L += ["", "## moments", "", "<!-- drafts from the vision models; keep one or more true ones, fix times -->"]
    events = []
    for mod in MODELS:
        f = data / "out" / "visual" / mod / f"{vid}.json"
        p = json.loads(f.read_text())["parsed"] if f.exists() else None
        if not p:
            continue
        k = p.get("key_moment") or {}
        kind = "both" if p.get("recap_worthy") and p.get("funny_score", 0) >= 6 else ("funny" if p.get("funny_score", 0) >= 6 else "recap")
        L.append(f"- moment {k.get('setup_start')}-{k.get('payoff')}-{k.get('reaction_end')} {kind}: {p.get('summary', '')[:160]}  <!-- {mod.split('__')[1]} -->")
        events += [(e.get("t", 0), e.get("type"), e.get("desc"), mod.split("__")[1]) for e in p.get("visual_events", [])]
    L += ["", "## events", ""] + [f"- event {t} {ty}: {d}  <!-- {mo} -->" for t, ty, d, mo in sorted(events, key=lambda e: float(e[0] or 0))]
    L += ["", "## verdict", "", "funny: ?   recap_worthy: ?", ""]
    dest.write_text("\n".join(L))
    print(dest.name, len(turns), "turns", len(speakers), "speakers", len(events), "events")
