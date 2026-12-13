"""Bake-off: visual + overall clip understanding through OpenRouter chat completions.

Usage: OPENROUTER_API_KEY=... python visual.py <data_dir> <model> <video|frames> [ids...]
video  : sends <data_dir>/proxy/<id>.mp4 (1280w, 10 fps, mono AAC) as a video_url data URI (Gemini).
frames : sends one JPEG per 2 s (max 40) plus the Scribe Transcript with word times (Claude Haiku).
Writes <data_dir>/out/visual/<model>/<id>.json. Outputs hold private content and stay out of git.
"""
import base64, json, os, sys, time, pathlib, subprocess, tempfile, requests

data = pathlib.Path(sys.argv[1]); model = sys.argv[2]; mode = sys.argv[3]
tags = dict(l.split() for l in open(data / "clips.txt"))
ids = sys.argv[4:] or [v for v, t in tags.items() if "eval" in t]
meta = json.loads((data / "meta.json").read_text())  # {id: {title, game, duration}}
out = data / "out" / "visual" / model.replace("/", "__"); out.mkdir(parents=True, exist_ok=True)

SCHEMA = """Return only JSON:
{"summary": "<2-3 sentences, German is fine: what happens and why it is funny or notable>",
 "visual_events": [{"t": <seconds>, "type": "death|fail|glitch|win|kill|reaction|other", "desc": "<short>"}],
 "key_moment": {"setup_start": <s>, "payoff": <s>, "reaction_end": <s>},
 "hud": "<what the HUD/UI shows that matters: health, objective, score, cards, kill feed; say 'unreadable' if so>",
 "audio_cues": [{"t": <s>, "kind": "laughter|scream|shout|cheer|game_sfx_loud", "desc": "<short>"}],
 "funny_score": <0-10>, "recap_worthy": <true|false>}
Times are seconds from clip start. Only report what you can actually see or hear."""


def prompt(vid):
    m = meta[vid]
    return (f"This is a gameplay clip from a German-speaking friend group (voice chat mixed with game audio).\n"
            f"Title: {m['title']}\nGame: {m['game'] or 'unknown'}\nDuration: {m['duration']:.0f} s\n\n{SCHEMA}")


def transcript(vid):
    r = json.loads((data / "out" / "stt" / "scribe-kt" / f"{vid}.json").read_text())["response"]
    lines, cur = [], None
    for w in r["words"]:
        if w.get("type") == "spacing":
            continue
        spk = w.get("speaker_label", "?")
        if cur is None or cur[0] != spk:
            cur = [spk, w["start"], []]; lines.append(cur)
        cur[2].append(w["word"])
    return "\n".join(f"[{s:.1f}s] {spk}: {' '.join(ws)}" for spk, s, ws in lines)


for vid in ids:
    dest = out / f"{vid}.json"
    if dest.exists():
        continue
    if mode == "video":
        b64 = base64.b64encode((data / "proxy" / f"{vid}.mp4").read_bytes()).decode()
        content = [{"type": "text", "text": prompt(vid)}, {"type": "video_url", "video_url": {"url": f"data:video/mp4;base64,{b64}"}}]
    else:
        dur = meta[vid]["duration"]; step = max(2.0, dur / 40)
        content = [{"type": "text", "text": prompt(vid) + "\n\nTranscript (diarized, from audio):\n" + transcript(vid) +
                    f"\n\nFrames follow, one every {step:.1f} s, labelled with their time."}]
        with tempfile.TemporaryDirectory() as td:
            subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(data / "proxy" / f"{vid}.mp4"), "-vf",
                            f"fps=1/{step},scale=1024:-2", "-q:v", "5", f"{td}/f%03d.jpg"], check=True)
            for i, f in enumerate(sorted(pathlib.Path(td).glob("*.jpg"))):
                content.append({"type": "text", "text": f"t={i * step:.1f}s"})
                content.append({"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(f.read_bytes()).decode()}})
    body = {"model": model, "messages": [{"role": "user", "content": content}], "response_format": {"type": "json_object"},
            "temperature": 0.2, "provider": {"data_collection": "deny"}, "usage": {"include": True}}
    t = time.time()
    r = requests.post("https://openrouter.ai/api/v1/chat/completions", json=body,
                      headers={"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}"}, timeout=600)
    wall = time.time() - t
    j = r.json()
    if r.status_code != 200 or "choices" not in j:
        print(vid, r.status_code, str(j)[:300]); continue
    txt = j["choices"][0]["message"]["content"] or ""
    if not txt.strip():
        print(vid, "EMPTY reply", j["choices"][0].get("finish_reason")); continue
    try:
        parsed = json.loads(txt[txt.index("{"):txt.rindex("}") + 1])
    except (ValueError, json.JSONDecodeError):
        parsed = None
    dest.write_text(json.dumps({"model": model, "mode": mode, "wall_s": wall, "usage": j.get("usage"), "parsed": parsed, "raw": txt}, ensure_ascii=False, indent=1))
    print(vid, f"{wall:.1f}s", "cost", (j.get("usage") or {}).get("cost"), "ok" if parsed else "PARSE FAIL")
