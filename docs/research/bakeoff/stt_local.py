"""Bake-off: local CPU transcription with faster-whisper (primeline large-v3-turbo-german, int8).

Usage: CUDA_VISIBLE_DEVICES= python stt_local.py <data_dir> <threads> [--prompt FILE] [--tag NAME]
Writes <data_dir>/out/stt/<tag>/<id>.json in the same word shape as the cloud runs, plus timing.
"""
import json, sys, time, pathlib, resource
import soundfile as sf
from faster_whisper import WhisperModel

args = sys.argv[1:]
data = pathlib.Path(args.pop(0)); threads = int(args.pop(0))
prompt, tag = None, f"local-turbo-de-t{threads}"
if "--prompt" in args:
    i = args.index("--prompt"); prompt = ", ".join(l.strip() for l in open(args[i + 1]) if l.strip()); del args[i:i + 2]
if "--tag" in args:
    i = args.index("--tag"); tag = args[i + 1]; del args[i:i + 2]
out = data / "out" / "stt" / tag; out.mkdir(parents=True, exist_ok=True)

t0 = time.time()
model = WhisperModel(str(data / "models" / "turbo-german-ct2"), device="cpu", compute_type="int8", cpu_threads=threads)
load_s = time.time() - t0
total_audio = total_wall = 0.0
for line in open(data / "clips.txt"):
    vid, tags = line.split()
    if "eval" not in tags:
        continue
    audio, _ = sf.read(data / "wav" / f"{vid}.wav", dtype="float32")
    t = time.time()
    segs, info = model.transcribe(audio, language="de", vad_filter=True, word_timestamps=True, initial_prompt=prompt)
    words, segments = [], []
    for s in segs:
        segments.append({"start": s.start, "end": s.end, "text": s.text})
        words += [{"word": w.word.strip(), "start": w.start, "end": w.end, "confidence": w.probability} for w in (s.words or [])]
    wall = time.time() - t
    total_audio += info.duration; total_wall += wall
    (out / f"{vid}.json").write_text(json.dumps({"model": "turbo-german-int8", "threads": threads, "wall_s": wall,
        "response": {"text": " ".join(x["text"].strip() for x in segments), "segments": segments, "words": words, "duration": info.duration}},
        ensure_ascii=False, indent=1))
    print(vid, f"{info.duration:.0f}s audio, {wall:.1f}s wall")
rss_gb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e6
print(json.dumps({"tag": tag, "load_s": round(load_s, 1), "audio_s": round(total_audio), "wall_s": round(total_wall, 1),
                  "rtf": round(total_wall / total_audio, 3), "peak_rss_gb": round(rss_gb, 2)}))
