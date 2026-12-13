"""Speaker-naming label tool: name each Scribe Speaker on each clip.

Usage: python label_server.py <data_dir> <stt_tag> [--port 8765]
Clips: <data_dir>/clips.txt (first column) plus <data_dir>/naming/picked.txt.
Video: <data_dir>/proxy/<id>.mp4 if present, else <data_dir>/clips/<id>.mp4.
Transcript: <data_dir>/out/stt/<stt_tag>/<id>.json (words with speaker_label).
Titles and tags: <data_dir>/naming/db.sqlite (a read-only snapshot).
Prefill: bake-off sheets <data_dir>/labels/<id>.md (names for Scribe v2 labels in out/stt/scribe-kt),
mapped onto this run's labels by word-time overlap. Prefills are suggestions until saved.
Writes <data_dir>/naming/labels/<id>.json. Stdlib only.
"""
import json, os, pathlib, re, sqlite3, sys, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

args = sys.argv[1:]
port = 8765
if "--port" in args:
    i = args.index("--port"); port = int(args[i + 1]); del args[i:i + 2]
data = pathlib.Path(args[0]).resolve(); tag = args[1]
naming = data / "naming"; outdir = naming / "labels"; outdir.mkdir(parents=True, exist_ok=True)

ids = [l.split()[0] for l in open(data / "clips.txt") if l.strip()]
ids += [l.strip() for l in open(naming / "picked.txt") if l.strip() and l.strip() not in ids]

db = sqlite3.connect(f"file:{naming / 'db.sqlite'}?mode=ro", uri=True, check_same_thread=False)
meta = {}
for vid in ids:
    r = db.execute("select i.title, i.duration, v.created_at from video v join video_info i on i.video_id=v.video_id "
                   "where v.video_id=? limit 1", (vid,)).fetchone()
    tags = [t for (t,) in db.execute("select distinct t.name from video_tag_link l join custom_tag t on t.id=l.tag_id "
                                     "where l.video_id=?", (vid,))]
    game = db.execute("select g.name from video_game_link l join game_metadata g on g.id=l.game_id where l.video_id=?",
                      (vid,)).fetchone()
    meta[vid] = {"title": r[0] if r else vid, "duration": r[1] if r else None, "uploaded": (r[2] or "")[:10] if r else "",
                 "tags": tags, "game": game[0] if game else None}
ROSTER = ["Nico", "Phillipp", "Mats", "Lukas", "Jasmin", "Justin", "Marc"]


def words_of(path):
    return [w for w in json.loads(path.read_text())["response"]["words"] if w.get("type", "word") == "word" and w.get("start") is not None]


def turns(words):
    out = []
    for w in words:
        s = w["speaker_label"]
        if out and out[-1]["speaker"] == s and w["start"] - out[-1]["end"] < 1.0:
            out[-1]["end"] = w["end"]; out[-1]["text"] += " " + w["word"]
        else:
            out.append({"speaker": s, "start": w["start"], "end": w["end"], "text": w["word"]})
    return out


def prefill(vid, words):
    sheet = data / "labels" / f"{vid}.md"; v2 = data / "out" / "stt" / "scribe-kt" / f"{vid}.json"
    if not sheet.exists() or not v2.exists():
        return {}
    m = re.search(r"## speakers\n(.*?)\n## ", sheet.read_text(), re.S)
    names = dict(re.findall(r"^(speaker_\d+):\s*(.+?)\s*$", m.group(1), re.M)) if m else {}
    if not names:
        return {}
    olap = {}
    for a in words:
        for b in words_of(v2):
            o = min(a["end"], b["end"]) - max(a["start"], b["start"])
            if o > 0 and b["speaker_label"] in names:
                k = (a["speaker_label"], names[b["speaker_label"]]); olap[k] = olap.get(k, 0) + o
    best = {}
    for (s, n), o in olap.items():
        if o > best.get(s, (None, 0))[1]:
            best[s] = (n, o)
    return {s: n for s, (n, _) in best.items()}


def clip(vid):
    p = data / "out" / "stt" / tag / f"{vid}.json"
    if not p.exists():
        return {"id": vid, **meta[vid], "missing": True}
    w = words_of(p); t = turns(w)
    secs = {}
    for x in t:
        secs[x["speaker"]] = secs.get(x["speaker"], 0) + x["end"] - x["start"]
    longest = {}
    for x in t:
        if x["end"] - x["start"] > longest.get(x["speaker"], {"end": 0, "start": 0})["end"] - longest.get(x["speaker"], {"end": 0, "start": 0})["start"]:
            longest[x["speaker"]] = x
    saved = outdir / f"{vid}.json"
    return {"id": vid, **meta[vid], "turns": t, "speakers": sorted(secs, key=lambda s: -secs[s]),
            "seconds": {s: round(v, 1) for s, v in secs.items()}, "longest": {s: [x["start"], x["end"]] for s, x in longest.items()},
            "prefill": prefill(vid, w), "saved": json.loads(saved.read_text()) if saved.exists() else None}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json"):
        b = body if isinstance(body, bytes) else body.encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        if self.path == "/":
            return self.send(200, (pathlib.Path(__file__).parent / "label.html").read_bytes(), "text/html; charset=utf-8")
        if self.path == "/api/clips":
            return self.send(200, json.dumps({"roster": ROSTER, "clips": [
                {"id": v, "title": meta[v]["title"], "done": (outdir / f"{v}.json").exists()} for v in ids]}))
        m = re.fullmatch(r"/api/clip/([0-9a-f]{32})", self.path)
        if m and m.group(1) in meta:
            return self.send(200, json.dumps(clip(m.group(1))))
        m = re.fullmatch(r"/video/([0-9a-f]{32})", self.path)
        if m and m.group(1) in meta:
            return self.video(m.group(1))
        self.send(404, "{}")

    def video(self, vid):
        f = data / "proxy" / f"{vid}.mp4"
        f = f if f.exists() else data / "clips" / f"{vid}.mp4"
        size = f.stat().st_size; start, end = 0, size - 1
        rng = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        if rng:
            if rng.group(1):
                start = int(rng.group(1)); end = int(rng.group(2)) if rng.group(2) else size - 1
            else:
                start = size - int(rng.group(2))
            end = min(end, size - 1)
        self.send_response(206 if rng else 200)
        self.send_header("Content-Type", "video/mp4"); self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if rng:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with open(f, "rb") as fh:
            fh.seek(start); left = end - start + 1
            try:
                while left > 0:
                    chunk = fh.read(min(1 << 20, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk); left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def do_POST(self):
        m = re.fullmatch(r"/api/clip/([0-9a-f]{32})", self.path)
        if not m or m.group(1) not in meta:
            return self.send(404, "{}")
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        rec = {"id": m.group(1), "stt": tag, "speakers": body.get("speakers", {}), "note": body.get("note", ""),
               "labelled_at": time.strftime("%Y-%m-%dT%H:%M:%S")}
        (outdir / f"{m.group(1)}.json").write_text(json.dumps(rec, ensure_ascii=False, indent=1))
        self.send(200, json.dumps({"ok": True}))


print(f"{len(ids)} clips, transcripts from out/stt/{tag}; open http://127.0.0.1:{port}/")
ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
