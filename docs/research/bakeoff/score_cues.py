"""Bake-off: compare laughter cues (YAMNet, Scribe audio events, Gemini Flash audio cues) per eval clip,
and check whether each lies inside the human-kept Key Moment (setup_start..reaction_end) of the label sheet.
Usage: python score_cues.py <data_dir>"""
import json, re, sys, pathlib
data = pathlib.Path(sys.argv[1])
LAUGH = ("Laughter", "Giggle", "Snicker", "Belly laugh", "Chuckle")

def cluster(ts, gap=1.5):
    out = []
    for t in sorted(ts):
        if not out or t - out[-1] > gap: out.append(t)
    return out

def near(a, bs, tol=1.5): return any(abs(a - b) <= tol for b in bs)

tot = {"yam": 0, "scribe": 0, "gem": 0, "yam_hit": 0, "gem_hit": 0, "moment_has_laugh": 0, "n": 0}
for f in sorted((data / "labels").glob("*.md")):
    vid = f.stem; lab = f.read_text()
    km = [tuple(map(float, m.groups())) for m in re.finditer(r"^- moment ([\d.]+)-([\d.]+)-([\d.]+)", lab, re.M)]
    km = km[0] if km else None  # first kept moment (the human's top pick)
    cues = json.loads((data / "out" / "cues" / f"{vid}.json").read_text())
    yam = cluster([e["t"] + 0.48 for e in cues["yamnet_events"] if e["class"] in LAUGH])
    sw = json.loads((data / "out" / "stt" / "scribe-kt" / f"{vid}.json").read_text())["response"]["words"]
    scr = cluster([w["start"] for w in sw if w.get("type") == "audio_event" and "lach" in w["word"].lower()])
    gp = json.loads((data / "out" / "visual" / "google__gemini-3.8-flash" / f"{vid}.json").read_text())["parsed"]
    gem = cluster([float(c["t"]) for c in gp.get("audio_cues", []) if c.get("kind") == "laughter"])
    yh = sum(near(t, scr) for t in yam); gh = sum(near(t, scr) for t in gem)
    inm = km and any(km[0] - 1 <= t <= km[2] + 1 for t in scr + yam + gem)
    print(f"{vid[:6]} scribe_laughs={len(scr):2d} yamnet={len(yam):2d} (agree {yh}) gemini={len(gem):2d} (agree {gh}) "
          f"jumps={len(cues['loudness_jumps']):2d} laugh_in_kept_moment={bool(inm)}")
    tot["yam"] += len(yam); tot["scribe"] += len(scr); tot["gem"] += len(gem); tot["yam_hit"] += yh; tot["gem_hit"] += gh
    tot["moment_has_laugh"] += bool(inm); tot["n"] += 1
print(json.dumps(tot))
