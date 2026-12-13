"""Bake-off: cloud transcription + diarization through OpenRouter's STT endpoint.

Usage: OPENROUTER_API_KEY=... python stt_cloud.py <data_dir> <model> [--keyterms FILE] [--provider-options JSON] [--tag NAME] [ids...]

Reads <data_dir>/opus/<id>.ogg, writes <data_dir>/out/stt/<tag or model>/<id>.json
(raw response plus wall time). Raw outputs contain private speech and stay out of git.
"""
import base64, json, os, sys, time, pathlib, requests

URL = "https://openrouter.ai/api/v1/audio/transcriptions"


def main():
    args = sys.argv[1:]
    data = pathlib.Path(args.pop(0))
    model = args.pop(0)
    keyterms, tag = None, None
    if "--keyterms" in args:
        i = args.index("--keyterms"); keyterms = [l.strip() for l in open(args[i + 1]) if l.strip()]; del args[i:i + 2]
    popts = None
    if "--provider-options" in args:
        i = args.index("--provider-options"); popts = json.loads(args[i + 1]); del args[i:i + 2]
    if "--tag" in args:
        i = args.index("--tag"); tag = args[i + 1]; del args[i:i + 2]
    ids = args or [l.split()[0] for l in open(data / "clips.txt") if "eval" in l]
    out = data / "out" / "stt" / (tag or model.replace("/", "__"))
    out.mkdir(parents=True, exist_ok=True)
    key = os.environ["OPENROUTER_API_KEY"]
    for vid in ids:
        dest = out / f"{vid}.json"
        if dest.exists():
            continue
        body = {
            "model": model,
            "input_audio": {"data": base64.b64encode((data / "opus" / f"{vid}.ogg").read_bytes()).decode(), "format": "ogg"},
            "language": "de",
            "response_format": "verbose_json",
            "timestamp_granularities": ["segment"] if "voxtral" in model else ["word", "segment"],
            "diarize": True,
            "provider": {"data_collection": "deny"},
        }
        if keyterms:
            body["keyterms"] = keyterms
        if popts is not None:  # native diarization via provider passthrough instead of the unified flag
            body.pop("diarize")
            body["provider"]["options"] = popts
        t = time.time()
        r = requests.post(URL, json=body, headers={"Authorization": f"Bearer {key}"}, timeout=600)
        wall = time.time() - t
        if r.status_code != 200:
            print(vid, r.status_code, r.text[:400]); continue
        dest.write_text(json.dumps({"model": model, "keyterms": keyterms, "wall_s": wall, "response": r.json()}, ensure_ascii=False, indent=1))
        u = r.json().get("usage", {})
        print(vid, f"{wall:.1f}s", json.dumps(u)[:200])


if __name__ == "__main__":
    main()
