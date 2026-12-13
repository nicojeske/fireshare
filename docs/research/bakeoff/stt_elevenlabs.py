"""Bake-off: Scribe v3 straight from the ElevenLabs API (not on OpenRouter).

Usage: ELEVENLABS_API_KEY=... python stt_elevenlabs.py <data_dir> <tag> [--keyterms FILE] [--infer-names] [ids...]
German primary, English secondary (game terms), diarization, audio events, word timestamps.
Tries zero-retention (enable_logging=false, enterprise only) first and falls back to a normal request.
Writes <data_dir>/out/stt/<tag>/<id>.json in the same shape as stt_cloud.py (words: word/type/start/end/speaker_label).
"""
import json, os, sys, time, pathlib, requests

args = sys.argv[1:]
data = pathlib.Path(args.pop(0)); tag = args.pop(0)
keyterms = None; infer = "--infer-names" in args
if infer:
    args.remove("--infer-names")
if "--keyterms" in args:
    i = args.index("--keyterms"); keyterms = [l.strip() for l in open(args[i + 1]) if l.strip()]; del args[i:i + 2]
ids = args or [l.split()[0] for l in open(data / "clips.txt") if "eval" in l]
out = data / "out" / "stt" / tag; out.mkdir(parents=True, exist_ok=True)
H = {"xi-api-key": os.environ["ELEVENLABS_API_KEY"]}
form = [("model_id", "scribe_v3"), ("language_code", "de"), ("secondary_language_codes", "en"), ("diarize", "true"),
        ("tag_audio_events", "true"), ("timestamps_granularity", "word")]
form += [("keyterms", k) for k in keyterms or []]
if infer:
    form.append(("infer_speaker_names", "true"))

for vid in ids:
    dest = out / f"{vid}.json"
    if dest.exists():
        continue
    audio = (data / "opus" / f"{vid}.ogg").read_bytes()
    t = time.time(); zero = True
    r = requests.post("https://api.elevenlabs.io/v1/speech-to-text?enable_logging=false", headers=H, data=form,
                      files={"file": (f"{vid}.ogg", audio, "audio/ogg")}, timeout=600)
    if r.status_code in (400, 403) and any(k in r.text.lower() for k in ("zrm", "logging", "retention")):
        zero = False
        r = requests.post("https://api.elevenlabs.io/v1/speech-to-text", headers=H, data=form,
                          files={"file": (f"{vid}.ogg", audio, "audio/ogg")}, timeout=600)
    wall = time.time() - t
    if r.status_code != 200:
        print(vid, r.status_code, r.text[:300]); continue
    j = r.json()
    words = [{"word": w["text"], "type": w.get("type", "word"), "start": w.get("start"), "end": w.get("end"),
              "speaker_label": w.get("speaker_id")} for w in j.get("words", [])]
    dest.write_text(json.dumps({"model": "elevenlabs/scribe_v3", "keyterms": keyterms, "zero_retention": zero, "wall_s": wall,
                                "response": {"text": j.get("text", ""), "words": words, "language": j.get("language_code"),
                                             "speaker_names": j.get("speaker_names")}, "raw": j}, ensure_ascii=False, indent=1))
    print(vid, f"{wall:.1f}s", "zero_retention" if zero else "normal", "names:", j.get("speaker_names"))
