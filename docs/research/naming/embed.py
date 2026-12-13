"""Speaker embeddings for Scribe Speakers and turns, three local CPU models.

Usage: data/naming/venv/bin/python embed.py <data_dir> [stt_tag]
Clips: first column of <data_dir>/clips.txt plus <data_dir>/naming/picked.txt.
Turns: <data_dir>/out/stt/<stt_tag>/<id>.json (default scribe3-naming); audio <data_dir>/wav/<id>.wav (16 kHz mono).
Speaker level: all of a Speaker's word spans (padded 0.1 s, overlaps merged), concatenated.
Turn level: consecutive same-Speaker words with gaps < 1 s, kept if >= 1.5 s.
Writes <data_dir>/naming/emb/<model>.npz. 8 threads, to mimic the server.
"""
import json, pathlib, sys, time, warnings
warnings.filterwarnings("ignore")
import numpy as np, soundfile as sf, torch, torchaudio, onnxruntime as ort

data = pathlib.Path(sys.argv[1]).resolve(); tag = sys.argv[2] if len(sys.argv) > 2 else "scribe3-naming"
models_dir = data / "naming" / "models"; outdir = data / "naming" / "emb"; outdir.mkdir(parents=True, exist_ok=True)
torch.set_num_threads(8)
SR = 16000

ids = [l.split()[0] for l in open(data / "clips.txt") if l.strip()]
ids += [l.strip() for l in open(data / "naming" / "picked.txt") if l.strip() and l.strip() not in ids]


def words(vid):
    j = json.loads((data / "out" / "stt" / tag / f"{vid}.json").read_text())["response"]["words"]
    return [w for w in j if w.get("type", "word") == "word" and w.get("start") is not None]


def merge(spans):
    out = []
    for s, e in sorted(spans):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return out


items_spk, items_turn = [], []  # (clip, speaker, [start,end], audio)
for vid in ids:
    wav, sr = sf.read(data / "wav" / f"{vid}.wav", dtype="float32")
    assert sr == SR
    if wav.ndim > 1:
        wav = wav.mean(1)
    dur = len(wav) / SR
    w = words(vid)
    cut = lambda s, e: wav[int(max(0, s) * SR):int(min(dur, e) * SR)]
    for spk in sorted({x["speaker_label"] for x in w}):
        spans = merge([(x["start"] - 0.1, x["end"] + 0.1) for x in w if x["speaker_label"] == spk])
        a = np.concatenate([cut(s, e) for s, e in spans])
        items_spk.append((vid, spk, len(a) / SR, a))
    cur = None
    for x in w:
        if cur and cur[0] == x["speaker_label"] and x["start"] - cur[2] < 1.0:
            cur[2] = x["end"]
        else:
            if cur:
                items_turn.append(cur)
            cur = [x["speaker_label"], x["start"], x["end"], vid]
    if cur:
        items_turn.append(cur)
items_turn = [(v, s, (a, b), cut_a) for s, a, b, v in items_turn if b - a >= 1.5
              for cut_a in [sf.read(data / "wav" / f"{v}.wav", dtype="float32",
                                    start=int(a * SR), stop=int(b * SR))[0]]]
print(f"{len(ids)} clips, {len(items_spk)} Speakers, {len(items_turn)} turns >= 1.5 s")


def wespeaker(onnx_path):
    so = ort.SessionOptions(); so.intra_op_num_threads = 8; so.inter_op_num_threads = 1
    sess = ort.InferenceSession(str(onnx_path), so, providers=["CPUExecutionProvider"])

    def emb(a):
        x = torch.from_numpy(a).unsqueeze(0) * (1 << 15)
        f = torchaudio.compliance.kaldi.fbank(x, num_mel_bins=80, frame_length=25, frame_shift=10, dither=0.0,
                                              sample_frequency=SR, window_type="hamming")
        f = f - f.mean(0, keepdim=True)
        return sess.run(None, {"feats": f.unsqueeze(0).numpy()})[0][0]
    return emb


def ecapa(src):
    from speechbrain.inference.speaker import EncoderClassifier
    m = EncoderClassifier.from_hparams(source=str(src), savedir=str(src), run_opts={"device": "cpu"})

    def emb(a):
        with torch.no_grad():
            return m.encode_batch(torch.from_numpy(a).unsqueeze(0)).squeeze().numpy()
    return emb


MODELS = {
    "wespeaker-resnet34": lambda: wespeaker(models_dir / "wespeaker-voxceleb-resnet34-LM" / "voxceleb_resnet34_LM.onnx"),
    "wespeaker-resnet293": lambda: wespeaker(models_dir / "wespeaker-voxceleb-resnet293-LM" / "voxceleb_resnet293_LM.onnx"),
    "ecapa": lambda: ecapa(models_dir / "spkrec-ecapa-voxceleb"),
}


def unit(m):
    return m / np.linalg.norm(m, axis=1, keepdims=True)


audio_s = sum(len(a) for *_, a in items_spk) / SR + sum(len(a) for *_, a in items_turn) / SR
for name, make in MODELS.items():
    emb = make()
    emb(np.zeros(SR, dtype="float32"))  # warm-up
    t = time.time()
    S = np.stack([emb(a) for *_, a in items_spk]); T = np.stack([emb(a) for *_, a in items_turn])
    wall = time.time() - t
    np.savez(outdir / f"{name}.npz",
             spk_clip=np.array([i[0] for i in items_spk]), spk_label=np.array([i[1] for i in items_spk]),
             spk_seconds=np.array([i[2] for i in items_spk]), spk_vec=S,
             turn_clip=np.array([i[0] for i in items_turn]), turn_label=np.array([i[1] for i in items_turn]),
             turn_start=np.array([i[2][0] for i in items_turn]), turn_end=np.array([i[2][1] for i in items_turn]),
             turn_vec=T, wall_s=wall, audio_s=audio_s)
    # sanity: within a clip, turns of the same Speaker vs turns of different Speakers
    U = unit(T); same, diff = [], []
    clips = np.array([i[0] for i in items_turn]); labs = np.array([i[1] for i in items_turn])
    for c in set(clips):
        idx = np.where(clips == c)[0]
        for a in range(len(idx)):
            for b in range(a + 1, len(idx)):
                (same if labs[idx[a]] == labs[idx[b]] else diff).append(float(U[idx[a]] @ U[idx[b]]))
    print(f"{name}: dim {S.shape[1]}, wall {wall:.1f}s for {audio_s:.0f}s audio, RTF {wall / audio_s:.3f}, "
          f"cos same-Speaker {np.mean(same):.3f} (n={len(same)}) vs different {np.mean(diff):.3f} (n={len(diff)})")
