"""Bake-off: transcription agreement (no word-level ground truth exists) and name/term recognition.
Pairwise WER between systems over all eval clips; mean WER to the others = how far a system sits from consensus.
Term hits: occurrences of the label sheets' speaker names plus terms in <data_dir>/terms.txt.
Usage: python score_stt.py <data_dir>"""
import json, re, sys, pathlib, itertools, collections
import jiwer
data = pathlib.Path(sys.argv[1])
SYS = ["scribe3", "scribe3-kt", "scribe", "scribe-kt", "aai", "gemini-transcribe", "voxtral", "local-turbo-de-t8", "local-turbo-de-t8-prompt"]
ids = [l.split()[0] for l in open(data / "clips.txt") if "eval" in l]

def norm(t):
    t = re.sub(r"\[[^\]]*\]", " ", t.lower())
    return " ".join(re.sub(r"[^\wäöüß' ]", " ", t).split())

txt = {s: {v: norm(json.loads((data / "out" / "stt" / s / f"{v}.json").read_text())["response"].get("text", "")) for v in ids} for s in SYS}
cat = {s: " ".join(txt[s][v] for v in ids) for s in SYS}
M = {}
for a, b in itertools.permutations(SYS, 2):
    M[a, b] = jiwer.wer(cat[a], cat[b])
print("mean WER vs the other systems (lower = closer to consensus):")
for s in sorted(SYS, key=lambda s: sum(M[s, o] for o in SYS if o != s)):
    print(f"  {s:26s} {sum(M[s, o] for o in SYS if o != s) / (len(SYS) - 1):.3f}   words={len(cat[s].split())}")
names = set()
for f in (data / "labels").glob("*.md"):
    names |= {m.group(1).lower() for m in re.finditer(r"^speaker_\d+: (\w+)", f.read_text(), re.M)}
names |= {"phillip", "philipp", "lukas", "marc", "jasmin", "mats", "nico"}
terms = [l.strip().lower() for l in open(data / "terms.txt") if l.strip()]
print("\nname mentions / term hits:")
for s in SYS:
    w = cat[s].split()
    nh = sum(x in names for x in w)
    th = {t: cat[s].count(t) for t in terms}
    print(f"  {s:26s} names={nh:3d}  terms={sum(th.values()):3d}  {dict((k, v) for k, v in th.items() if v)}")
