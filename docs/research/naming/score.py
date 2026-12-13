"""Score speaker naming against the hand labels.

Usage: python score.py <data_dir>
Reads data/naming/labels/*.json (truth), data/naming/emb/<model>.npz, data/out/stt/scribe3-naming (infer names),
data/naming/db.sqlite (tags, titles). Prints aggregate numbers only (no names per clip).
"""
import collections, glob, json, pathlib, random, re, sqlite3, sys
import numpy as np

data = pathlib.Path(sys.argv[1])
NORM = {"phillip": "Phillipp", "philipp": "Phillipp", "phillipp": "Phillipp", "pmo": "Phillipp", "mørck": "Marc",
        "marc": "Marc", "nico": "Nico", "mats": "Mats", "lukas": "Lukas", "jasmin": "Jasmin", "justin": "Justin"}
norm = lambda n: NORM.get(n.strip().lower())

truth = {}  # (clip, label) -> person or None
for f in glob.glob(str(data / "naming/labels/*.json")):
    j = json.load(open(f))
    for s, n in j["speakers"].items():
        truth[(j["id"], s)] = norm(n)
clips = sorted({c for c, _ in truth})
people = collections.Counter(p for p in truth.values() if p)
print(f"truth: {len(clips)} clips, {len(truth)} Speakers, {sum(people.values())} named persons, "
      f"{sum(1 for p in truth.values() if not p)} mixed/not a person; per person {dict(people)}")

db = sqlite3.connect(f"file:{data / 'naming/db.sqlite'}?mode=ro", uri=True)
tags = {c: {norm(t) for (t,) in db.execute("select t.name from video_tag_link l join custom_tag t on t.id=l.tag_id "
                                           "where l.video_id=?", (c,))} - {None} for c in clips}
title = {c: (db.execute("select title from video_info where video_id=?", (c,)).fetchone() or [""])[0] for c in clips}
NAME_RX = re.compile(r"(phil+ip+|pmo|marc|m[øo]rck|nico|mats|lukas|jasmin|justin)", re.I)
title_names = {c: {norm(m.lower().replace("o", "ø") if m.lower() == "morck" else m) for m in NAME_RX.findall(title[c])} - {None}
               for c in clips}
present = {c: {p for (cc, _), p in truth.items() if cc == c and p} for c in clips}

print("\n## Priors (clip level: are the hinted people actually speaking?)")
for nm, prior in [("tags", tags), ("title names", title_names)]:
    hinted = [c for c in clips if prior[c]]
    hits = sum(len(prior[c] & present[c]) for c in hinted); total = sum(len(prior[c]) for c in hinted)
    cov = sum(len(prior[c] & present[c]) for c in clips) / sum(len(present[c]) for c in clips)
    print(f"- {nm}: on {len(hinted)}/{len(clips)} clips; precision {hits}/{total} = {hits / max(total, 1):.0%}"
          f" (hinted person speaks); recall {cov:.0%} of speaking persons are hinted")

print("\n## Scribe infer_speaker_names (Speaker level)")
ok = n = 0
for c in clips:
    j = json.load(open(data / "out/stt/scribe3-naming" / f"{c}.json"))
    for s, name in (j["response"].get("speaker_names") or {}).items():
        n += 1; ok += norm(name) == truth.get((c, s)) and truth.get((c, s)) is not None
print(f"- named {n} Speakers on {sum(1 for c in clips if json.load(open(data / 'out/stt/scribe3-naming' / f'{c}.json'))['response'].get('speaker_names'))} clips;"
      f" {ok}/{n} right = {ok / max(n, 1):.0%}; coverage {ok}/{sum(people.values())} named Speakers")


def load(model):
    z = np.load(data / f"naming/emb/{model}.npz")
    rows = [(str(c), str(l), float(s), v) for c, l, s, v in zip(z["spk_clip"], z["spk_label"], z["spk_seconds"], z["spk_vec"])]
    rows = [r for r in rows if truth.get((r[0], r[1]))]
    X = np.stack([r[3] for r in rows]); X = X / np.linalg.norm(X, axis=1, keepdims=True)
    return rows, X


def eer(pos, neg):
    ts = np.sort(np.concatenate([pos, neg])); best = (1, 0)
    for t in ts:
        frr = np.mean(pos < t); far = np.mean(neg >= t)
        if abs(frr - far) < best[0]:
            best = (abs(frr - far), (frr + far) / 2)
    return best[1]


def classify(rows, X, idx, enroll_idx, cand=None):
    """Nearest person centroid among enroll_idx; returns (person, score, margin)."""
    by = collections.defaultdict(list)
    for j in enroll_idx:
        by[truth[(rows[j][0], rows[j][1])]].append(X[j])
    sc = {}
    for p, vs in by.items():
        if cand and p not in cand:
            continue
        m = np.mean(vs, axis=0); sc[p] = float(X[idx] @ (m / np.linalg.norm(m)))
    if not sc:
        return None, -1, 0
    r = sorted(sc.items(), key=lambda kv: -kv[1])
    return r[0][0], r[0][1], r[0][1] - (r[1][1] if len(r) > 1 else -1)


MODELS = ["wespeaker-resnet34", "wespeaker-resnet293", "ecapa"]
print("\n## Embedders")
results = {}
for model in MODELS:
    rows, X = load(model); S = X @ X.T; n = len(rows)
    pos, neg = [], []
    for i in range(n):
        for j in range(i + 1, n):
            if rows[i][0] == rows[j][0]:
                continue
            (pos if truth[(rows[i][0], rows[i][1])] == truth[(rows[j][0], rows[j][1])] else neg).append(S[i, j])
    pos, neg = np.array(pos), np.array(neg)
    print(f"\n### {model}: {n} named Speakers; cross-clip pairs same={len(pos)} diff={len(neg)}; EER {eer(pos, neg):.1%};"
          f" mean cos same {pos.mean():.2f} diff {neg.mean():.2f}")
    # leave-one-clip-out against all other labelled Speakers (state after one-time naming)
    out = []
    for i, r in enumerate(rows):
        enroll = [j for j in range(n) if rows[j][0] != r[0]]
        for prior_name, cand in [("none", None), ("tags", tags[r[0]] or None)]:
            p, s, mg = classify(rows, X, i, enroll, cand)
            out.append((prior_name, r[2], p == truth[(r[0], r[1])], s, mg))
    results[model] = out
    for prior_name in ["none", "tags"]:
        o = [x for x in out if x[0] == prior_name]
        for lo in [0, 5, 10, 20]:
            oo = [x for x in o if x[1] >= lo]
            print(f"- LOCO nearest person, prior={prior_name}, Speakers with >= {lo:2d} s: {sum(x[2] for x in oo)}/{len(oo)}"
                  f" = {sum(x[2] for x in oo) / max(len(oo), 1):.0%}")
    # small enrollment: k labelled Speakers per person from other clips
    for k in [1, 3]:
        acc = []
        rnd = random.Random(0)
        for _ in range(20):
            hit = tot = 0
            for i, r in enumerate(rows):
                pool = collections.defaultdict(list)
                for j in range(n):
                    if rows[j][0] != r[0]:
                        pool[truth[(rows[j][0], rows[j][1])]].append(j)
                enroll = [j for p, js in pool.items() for j in rnd.sample(js, min(k, len(js)))]
                p, _, _ = classify(rows, X, i, enroll, tags[r[0]] or None)
                hit += p == truth[(r[0], r[1])]; tot += 1
            acc.append(hit / tot)
        print(f"- enrollment k={k} Speaker(s)/person, tag prior: {np.mean(acc):.0%} (20 draws)")
    # threshold: score on 'none' prior, coverage vs precision
    o = sorted([x for x in out if x[0] == "tags"], key=lambda x: -x[3])
    print("- cutoff on cosine to centroid (tag prior): coverage / precision")
    for t in [0.2, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6]:
        oo = [x for x in o if x[3] >= t]
        if oo:
            print(f"    >= {t:.2f}: named {len(oo)}/{len(o)} ({len(oo) / len(o):.0%}), right {sum(x[2] for x in oo) / len(oo):.0%}")
    # unsupervised clustering effort: agglomerative, average linkage
    from scipy.cluster.hierarchy import linkage, fcluster
    from scipy.spatial.distance import pdist
    L = linkage(pdist(X, "cosine"), "average")
    for t in [0.5, 0.6, 0.7, 0.8]:
        lab = fcluster(L, t, "distance"); cl = collections.defaultdict(list)
        for i, c in enumerate(lab):
            cl[c].append(truth[(rows[i][0], rows[i][1])])
        pure = sum(collections.Counter(v).most_common(1)[0][1] for v in cl.values())
        big = [v for v in cl.values() if len(v) >= 3]
        print(f"- clustering cut {t}: {len(cl)} clusters ({len(big)} with >= 3 Speakers), purity {pure / n:.0%}")

print("\n## Baselines and per-person (LOCO, tag prior)")
maj = people.most_common(1)[0]
print(f"- always '{maj[0]}': {maj[1]}/{sum(people.values())} = {maj[1] / sum(people.values()):.0%}")
rnd_ok = sum(1 / len(tags[c]) for (c, s), p in truth.items() if p and tags[c] and p in tags[c])
print(f"- random pick among the clip's tagged people: {rnd_ok / sum(people.values()):.0%} expected")
for model in MODELS:
    rows, X = load(model); n = len(rows); per = collections.defaultdict(lambda: [0, 0]); conf = collections.Counter()
    for i, r in enumerate(rows):
        p, s, _ = classify(rows, X, i, [j for j in range(n) if rows[j][0] != r[0]], tags[r[0]] or None)
        t = truth[(r[0], r[1])]; per[t][0] += p == t; per[t][1] += 1
        if p != t:
            conf[(t, p)] += 1
    print(f"- {model}: " + ", ".join(f"{k} {a}/{b}" for k, (a, b) in sorted(per.items(), key=lambda kv: -kv[1][1])))
    print(f"    confusions (truth→guess): {dict(conf.most_common(6))}")
