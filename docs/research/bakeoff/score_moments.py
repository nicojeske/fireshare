"""Bake-off: score each vision model's Key Moment against the human-kept moment of each label sheet.
The kept moment the human confirmed is the reference; every sheet kept Gemini 3.8 Flash's, so that model agrees
by construction and is reported only for completeness. Metrics: payoff within +-2 s, span IoU, cost per hour.
Usage: python score_moments.py <data_dir>"""
import json, re, sys, pathlib, glob
data = pathlib.Path(sys.argv[1])
ref = {}
for f in (data / "labels").glob("*.md"):
    if f.name.startswith("ab_"):
        continue
    m = re.search(r"^- moment ([\d.]+)-([\d.]+)-([\d.]+) .*<!-- gemini-3.8-flash -->", f.read_text(), re.M)
    if m:
        ref[f.stem] = tuple(map(float, m.groups()))
dur = json.loads((data / "meta.json").read_text())
for d in sorted(glob.glob(str(data / "out" / "visual" / "*"))):
    name = d.split("/")[-1].split("__")[1]; hits = ious = n = 0; cost = secs = 0.0; missing = 0
    for vid, (s0, p0, e0) in ref.items():
        f = pathlib.Path(d) / f"{vid}.json"
        if not f.exists():
            missing += 1; continue
        j = json.loads(f.read_text()); k = (j.get("parsed") or {}).get("key_moment") or {}
        cost += (j.get("usage") or {}).get("cost", 0) or 0; secs += dur[vid]["duration"]
        try:
            s, p, e = float(k["setup_start"]), float(k["payoff"]), float(k["reaction_end"])
        except (KeyError, TypeError, ValueError):
            n += 1; continue
        n += 1; hits += abs(p - p0) <= 2
        inter = max(0, min(e, e0) - max(s, s0)); union = max(e, e0) - min(s, s0)
        ious += inter / union if union > 0 else 0
    if n:
        print(f"{name:24s} payoff±2s {hits}/{n}  mean IoU {ious / n:.2f}  ${cost / secs * 3600:.2f}/h" + (f"  missing {missing}" if missing else ""))
