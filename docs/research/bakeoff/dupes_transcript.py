"""Bake-off: duplicate-POV detection from Transcripts instead of raw audio.

Two POVs of one moment share spoken word sequences at a constant time offset. For every clip pair, find
shared word 3-grams (lower-cased, punctuation stripped, audio events dropped) and the offset each implies;
a duplicate POV is a pair where >= 2 distinct shared 3-grams agree on the offset within 1 s.

Usage: python dupes_transcript.py <data_dir> <stt_tag>
"""
import json, re, sys, pathlib, itertools, statistics

data = pathlib.Path(sys.argv[1]); tag = sys.argv[2]
tags = dict(l.split() for l in open(data / "clips.txt"))


def words(vid):
    r = json.loads((data / "out" / "stt" / tag / f"{vid}.json").read_text())["response"]
    out = []
    for w in r["words"]:
        if w.get("type") in ("spacing", "audio_event"):
            continue
        t = re.sub(r"[^\wäöüß]", "", w["word"].lower())
        if t:
            out.append((t, w["start"]))
    return out


def grams(ws, n=3):
    g = {}
    for i in range(len(ws) - n + 1):
        g.setdefault(tuple(x[0] for x in ws[i:i + n]), []).append(ws[i][1])
    return g


G = {v: grams(words(v)) for v in tags}
res = []
for a, b in itertools.combinations(G, 2):
    offs = [tb - ta for k in G[a].keys() & G[b].keys() for ta in G[a][k] for tb in G[b][k]]
    if not offs:
        continue
    best = max(offs, key=lambda o: sum(abs(o - p) < 1 for p in offs))
    agree = [o for o in offs if abs(o - best) < 1]
    res.append({"a": a, "b": b, "shared_3grams": len(offs), "agreeing": len(agree), "offset_s": round(statistics.median(agree), 2)})
res.sort(key=lambda r: -r["agreeing"])
(data / "out" / "dupes_transcript.json").write_text(json.dumps(res, indent=1))
for r in res[:10]:
    print(r["agreeing"], r["shared_3grams"], r["offset_s"], tags[r["a"]], tags[r["b"]], r["a"][:6], r["b"][:6])
print("pairs with any shared 3-gram:", len(res), "of", len(G) * (len(G) - 1) // 2)
