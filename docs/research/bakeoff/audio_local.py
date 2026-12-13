"""Bake-off: local audio cues (ebur128 loudness jumps, YAMNet events) and duplicate-POV detection.

Usage: CUDA_VISIBLE_DEVICES= python audio_local.py <data_dir> cues|dupes [--all]
cues  -> <data_dir>/out/cues/<id>.json  (eval clips)
dupes -> <data_dir>/out/dupes.json      (all clips: pairwise audio cross-correlation)
"""
import json, re, subprocess, sys, time, pathlib
import numpy as np, soundfile as sf

data = pathlib.Path(sys.argv[1]); mode = sys.argv[2]
clips = [l.split() for l in open(data / "clips.txt")]
YAM = {13: "Laughter", 15: "Giggle", 16: "Snicker", 17: "Belly laugh", 18: "Chuckle", 6: "Shout", 8: "Whoop", 9: "Yell",
       11: "Screaming", 61: "Cheering", 420: "Explosion", 421: "Gunshot", 0: "Speech", 132: "Music"}


def loudness(vid):
    """Momentary loudness at 10 Hz from ffmpeg ebur128; returns (t, M) arrays."""
    p = subprocess.run(["ffmpeg", "-nostdin", "-i", str(data / "clips" / f"{vid}.mp4"), "-vn", "-af", "ebur128=peak=true",
                        "-f", "null", "-"], capture_output=True, text=True)
    rows = re.findall(r"t:\s*([\d.]+)\s+TARGET.*?M:\s*(-?[\d.]+|-inf)", p.stderr)
    t = np.array([float(a) for a, _ in rows]); m = np.array([float(b) if b != "-inf" else -70 for _, b in rows])
    return t, m


def jumps(t, m, win=100, thresh=10):
    """Loudness jump events: momentary loudness more than `thresh` LU above the rolling 10 s median."""
    ev, last = [], -9
    for i in range(len(m)):
        med = np.median(m[max(0, i - win):i + 1])
        if m[i] - med > thresh and t[i] - last > 2:
            ev.append({"t": round(float(t[i]), 1), "rise_lu": round(float(m[i] - med), 1), "M": m[i]}); last = t[i]
    return ev


if mode == "cues":
    import tensorflow_hub as hub
    yam = hub.load("https://tfhub.dev/google/yamnet/1")
    out = data / "out" / "cues"; out.mkdir(parents=True, exist_ok=True)
    tl = ty = dur = 0
    for vid, tags in clips:
        if (out / f"{vid}.json").exists() or ("eval" not in tags and "--all" not in sys.argv):
            continue
        t0 = time.time(); t, m = loudness(vid); tl += time.time() - t0
        audio, _ = sf.read(data / "wav" / f"{vid}.wav", dtype="float32"); dur += len(audio) / 16000
        t0 = time.time(); scores = yam(audio)[0].numpy(); ty += time.time() - t0  # (frames, 521), hop 0.48 s
        events = []
        for idx, name in YAM.items():
            if name in ("Speech", "Music"):
                continue
            for f in np.where(scores[:, idx] > 0.15)[0]:
                events.append({"t": round(f * 0.48, 2), "class": name, "score": round(float(scores[f, idx]), 2)})
        top = {name: round(float(scores[:, idx].max()), 2) for idx, name in YAM.items()}
        (out / f"{vid}.json").write_text(json.dumps({"loudness_jumps": jumps(t, m), "yamnet_events": sorted(events, key=lambda e: e["t"]),
                                                     "yamnet_max": top, "integrated_lufs_proxy": round(float(np.median(m)), 1)}, indent=1))
        print(vid, "jumps", len(jumps(t, m)), "laugh-ish", sum(e["class"] in ("Laughter", "Giggle", "Snicker", "Belly laugh", "Chuckle") for e in events))
    print(json.dumps({"audio_s": round(dur), "ebur128_s": round(tl, 1), "yamnet_s": round(ty, 1)}))

elif mode == "dupes":
    # Multi-band log-spectrogram correlation at 50 Hz: each band z-normalised, Pearson computed per lag over the overlap only.
    from scipy.signal import stft
    MIN_OVERLAP = 5.0

    def feats(vid):
        a, _ = sf.read(data / "wav" / f"{vid}.wav", dtype="float32")
        f, _, Z = stft(a, fs=16000, nperseg=640, noverlap=320)  # 20 ms hop
        S = np.log1p(np.abs(Z) ** 2 * 1e6)
        edges = np.geomspace(250, 4000, 17)
        B = np.stack([S[(f >= lo) & (f < hi)].mean(0) for lo, hi in zip(edges[:-1], edges[1:])])
        B = np.diff(B, axis=1)  # onsets, not levels: robust to the two mixes' different loudness
        return (B - B.mean(1, keepdims=True)) / (B.std(1, keepdims=True) + 1e-9)

    def best_lag(A, Bm):
        la, lb = A.shape[1], Bm.shape[1]; best = (-1, 0, 0)
        for lag in range(-(lb - 1), la):  # B starts at A-time lag
            a0, a1 = max(0, lag), min(la, lag + lb)
            n = a1 - a0
            if n * 0.02 < MIN_OVERLAP:
                continue
            x = A[:, a0:a1]; y = Bm[:, a0 - lag:a1 - lag]
            x = x - x.mean(1, keepdims=True); y = y - y.mean(1, keepdims=True)
            r = ((x * y).sum(1) / (np.sqrt((x * x).sum(1) * (y * y).sum(1)) + 1e-9)).mean()
            if r > best[0]:
                best = (float(r), lag * 0.02, n * 0.02)
        return best

    t0 = time.time()
    F = {vid: feats(vid) for vid, _ in clips}
    res, ids = [], list(F)
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            r, lag, ov = best_lag(F[ids[i]], F[ids[j]])
            res.append({"a": ids[i], "b": ids[j], "score": round(r, 3), "offset_s": round(lag, 2), "overlap_s": round(ov, 1)})
    res.sort(key=lambda r: -r["score"])
    (data / "out" / "dupes.json").write_text(json.dumps(res, indent=1))
    tags = dict(clips)
    for k, r in enumerate(res[:6]):
        print(k, r["score"], r["offset_s"], r["overlap_s"], tags[r["a"]], tags[r["b"]], r["a"][:6], r["b"][:6])
    for k, r in enumerate(res):
        if {r["a"][:6], r["b"][:6]} in ({"a4929e", "674a61"}, {"022524", "cc17a7"}):
            print("TRUE PAIR rank", k, r)
    print("pairs", len(res), "time", round(time.time() - t0, 1), "s")
