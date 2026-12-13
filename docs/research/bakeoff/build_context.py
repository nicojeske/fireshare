"""Bake-off: assemble a Clip Context per clip from the winning candidates, for the Edit Plan prototype.
Transcript: Scribe v2 + keyterms (word times, Speakers, audio events). Visual: Gemini 3.8 Flash on the proxy.
Cues: ebur128 loudness jumps + Scribe laughter events (YAMNet kept for reference). No stored scores (decision #12).
Speaker names come from the human label sheets where present; otherwise anonymous labels.
Usage: python build_context.py <data_dir>   -> <data_dir>/clip_context/<id>.json (private, never committed)"""
import json, re, sys, pathlib
data = pathlib.Path(sys.argv[1]); out = data / "clip_context"; out.mkdir(exist_ok=True)
meta = json.loads((data / "meta.json").read_text())
for line in open(data / "clips.txt"):
    vid, tags = line.split()
    lab = data / "labels" / f"{vid}.md"
    names = dict(re.findall(r"^(speaker_\d+): (\w+)", lab.read_text(), re.M)) if lab.exists() else {}
    names = {k: v for k, v in names.items() if v != "?"}
    r = json.loads((data / "out" / "stt" / "scribe-kt" / f"{vid}.json").read_text())["response"]
    words = [{"w": w["word"], "start": w["start"], "end": w["end"], "speaker": names.get(w.get("speaker_label"), w.get("speaker_label")),
              **({"event": True} if w.get("type") == "audio_event" else {})} for w in r["words"] if w.get("type") != "spacing"]
    v = json.loads((data / "out" / "visual" / "google__gemini-3.8-flash" / f"{vid}.json").read_text())["parsed"]
    c = json.loads((data / "out" / "cues" / f"{vid}.json").read_text())
    ctx = {
        "video_id": vid, "title": meta[vid]["title"], "game": meta[vid]["game"], "duration_s": meta[vid]["duration"],
        "uploaded_at": json.loads((data / "uploaded.json").read_text())[vid], "sets": tags.split(","),
        "speakers": sorted({w["speaker"] for w in words if w.get("speaker")}), "speaker_names_confirmed": bool(names),
        "transcript": {"text": r["text"], "words": words, "source": "elevenlabs/scribe-v2+keyterms"},
        "summary": v.get("summary"), "hud": v.get("hud"),
        "visual_events": v.get("visual_events", []), "key_moment": v.get("key_moment"),
        "audio_cues": {"loudness_jumps": c["loudness_jumps"],
                       "laughter": [w["start"] for w in words if w.get("event") and "lach" in w["w"].lower()],
                       "llm": v.get("audio_cues", [])},
        "source": {"visual": "google/gemini-3.8-flash (video, 1280w proxy)", "cues": "ffmpeg ebur128 + Scribe audio events"},
    }
    (out / f"{vid}.json").write_text(json.dumps(ctx, ensure_ascii=False, indent=1))
print(len(list(out.glob("*.json"))), "clip contexts")
