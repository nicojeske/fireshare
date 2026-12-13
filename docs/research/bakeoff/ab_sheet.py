"""Bake-off: blind A/B sheet of the spots where two STT systems disagree, for a human tiebreak.
Usage: python ab_sheet.py <data_dir> <tagX> <tagY>  -> <data_dir>/labels/ab_<tagX>_vs_<tagY>.md + hidden key .json
Answer each line with A, B, = (both fine) or - (both wrong)."""
import json, sys, random, difflib, pathlib, re
data = pathlib.Path(sys.argv[1]); X, Y = sys.argv[2], sys.argv[3]
random.seed(7)
meta = json.loads((data / "meta.json").read_text())

def words(tag, vid):
    ws = json.loads((data / "out" / "stt" / tag / f"{vid}.json").read_text())["response"]["words"]
    return [(w["word"], w["start"]) for w in ws if w.get("type") in (None, "word")]

EQ = {"gerade": "grade", "nen": "n", "ne": "n", "ein": "n", "eine": "n", "einen": "n", "habe": "hab", "nicht": "nich",
      "ist": "is", "weißt": "weißte", "kriege": "krieg", "drücke": "drück", "mal": "ma", "jetzt": "jetz", "so": "so", "dann": "dann",
      "irgendwie": "irgendwie", "es": "s", "was": "was", "okay": "ok", "äh": "", "ähm": "", "hm": "", "uh": "", "oh": ""}
norm = lambda w: EQ.get(re.sub(r"[^\wäöüß]", "", w.lower()), re.sub(r"[^\wäöüß]", "", w.lower()))
lines, key = [], []
for vid in [l.split()[0] for l in open(data / "clips.txt") if "eval" in l]:
    a, b = words(X, vid), words(Y, vid)
    sm = difflib.SequenceMatcher(a=[norm(w) for w, _ in a], b=[norm(w) for w, _ in b], autojunk=False)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            continue
        ta = " ".join(w for w, _ in a[i1:i2]); tb = " ".join(w for w, _ in b[j1:j2])
        if "".join(norm(w) for w in ta.split()) == "".join(norm(w) for w in tb.split()):
            continue  # punctuation/case only
        t = a[i1][1] if i1 < len(a) else (b[j1][1] if j1 < len(b) else 0)
        ctx_l = " ".join(w for w, _ in a[max(0, i1 - 4):i1]); ctx_r = " ".join(w for w, _ in a[i2:i2 + 4])
        swap = random.random() < 0.5
        A, B = (tb, ta) if swap else (ta, tb)
        n = len(key) + 1
        key.append({"n": n, "vid": vid, "t": t, "A": Y if swap else X, "B": X if swap else Y})
        lines.append(f"{n:3d}. [{meta[vid]['title'][:28]} @ {t:.1f}s] …{ctx_l} ⟨A: {A or '∅'} | B: {B or '∅'}⟩ {ctx_r}…\n     answer: ")
CAP = 40
if len(key) > CAP:  # random subset, renumbered
    keep = sorted(random.sample(range(len(key)), CAP))
    key = [dict(key[i], n=k + 1) for k, i in enumerate(keep)]
    lines = [re.sub(r"^\s*\d+\.", f"{k + 1:3d}.", lines[i]) for k, i in enumerate(keep)]
(data / "labels" / f"ab_{X}_vs_{Y}.md").write_text(
    f"# Blind A/B: which transcript is right at each spot?\n\nAnswer A, B, = (both fine) or - (both wrong). ∅ = nothing transcribed.\n"
    f"Clips play with mpv data/clips/<id>.mp4; times are seconds.\n\n" + "\n".join(lines) + "\n")
(data / "out" / f"ab_{X}_vs_{Y}.key.json").write_text(json.dumps(key, indent=1))
print(len(key), "disagreements")
