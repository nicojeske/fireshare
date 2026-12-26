"""Local web UI for the Scribe A/B test: listen, correct references, rate variants blind.

Writes only inside the out folder: refs/<clip>.txt, ratings.json, blind.json and the clip fields
(people, num_speakers) in manifest.json. Binds to localhost.
"""
import hashlib
import json
import mimetypes
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import blind
from scribe_ab import clip_keyterms, load, scores, words

UI = Path(__file__).with_name('ui.html')
BLIND_UI = Path(__file__).with_name('blind.html')
_blind_lock = threading.Lock()
_ID = re.compile(r'^[\w.-]+$')


def blind_order(clip_id, variants):
    """Variants in a fixed per-clip shuffle, so the letters do not give a variant away."""
    return sorted(variants, key=lambda v: hashlib.sha256(f'{clip_id}/{v}'.encode()).hexdigest())


def state(out):
    manifest = load(out / 'manifest.json')
    ratings = load(out / 'ratings.json') if (out / 'ratings.json').exists() else {}
    variants = sorted(p.name for p in (out / 'raw').iterdir()) if (out / 'raw').exists() else []
    clips = []
    for c in manifest['clips']:
        ref = out / 'refs' / f"{c['id']}.txt"
        vs = {}
        for v in variants:
            raw_path = out / 'raw' / v / f"{c['id']}.json"
            if raw_path.exists():
                raw = json.loads(raw_path.read_text())
                vs[v] = {'words': [{'text': w['text'], 'start': w.get('start'), 'end': w.get('end'),
                                    'speaker': w.get('speaker_id') or '?'} for w in words(raw)],
                         'keyterms': raw.get('_ab', {}).get('keyterms', []),
                         'extra': raw.get('_ab', {}).get('extra', {})}
        clips.append({**{k: c.get(k) for k in ('id', 'title', 'game', 'people', 'num_speakers', 'duration')},
                      'ref': ref.read_text() if ref.exists() else '',
                      'order': blind_order(c['id'], list(vs)), 'variants': vs,
                      'ratings': ratings.get(c['id'], {}),
                      'keyterms_all': clip_keyterms(manifest, c, 'all')})
    return {'clips': clips, 'all_people': manifest.get('all_people', [])}


def serve(out, port):
    out = out.resolve()

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send(self, code, body=b'', ctype='application/json', headers=None):
            self.send_response(code)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(body)))
            for k, v in (headers or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def json(self, obj, code=200):
            self.send(code, json.dumps(obj, ensure_ascii=False).encode())

        def body(self):
            return self.rfile.read(int(self.headers.get('Content-Length', 0)))

        def clip_file(self, cid):
            for c in load(out / 'manifest.json')['clips']:
                if c['id'] == cid:
                    return Path(c['file'])
            return None

        def do_GET(self):
            path = self.path.split('?')[0]
            if path == '/':
                return self.send(200, UI.read_bytes(), 'text/html; charset=utf-8')
            if path == '/api/state':
                return self.json(state(out))
            if path == '/api/score':
                return self.json(scores(out))
            if path == '/blind':
                return self.send(200, BLIND_UI.read_bytes(), 'text/html; charset=utf-8')
            if path in ('/api/blind', '/api/blind-result'):
                if not (out / 'blind.json').exists():
                    return self.send(404, b'run `blind` first', 'text/plain')
                return self.json(blind.state(out) if path == '/api/blind' else blind.result(out))
            m = re.match(r'^/audio/([\w.-]+)$', path)
            if m and (f := self.clip_file(m[1])) and f.exists():
                return self.audio(f)
            self.send(404, b'not found', 'text/plain')

        def audio(self, f):
            """Serve with Range support, so the browser can seek."""
            data = f.read_bytes()
            ctype = mimetypes.guess_type(f.name)[0] or 'application/octet-stream'
            rng = re.match(r'bytes=(\d*)-(\d*)', self.headers.get('Range', ''))
            if not rng:
                return self.send(200, data, ctype, {'Accept-Ranges': 'bytes'})
            start = int(rng[1]) if rng[1] else max(len(data) - int(rng[2] or 0), 0)
            end = min(int(rng[2]), len(data) - 1) if rng[1] and rng[2] else len(data) - 1
            self.send(206, data[start:end + 1], ctype,
                      {'Accept-Ranges': 'bytes', 'Content-Range': f'bytes {start}-{end}/{len(data)}'})

        def do_PUT(self):
            parts = self.path.strip('/').split('/')
            if len(parts) < 3 or parts[0] != 'api' or not all(_ID.match(p) for p in parts[2:]):
                return self.send(400, b'bad path', 'text/plain')
            kind, cid = parts[1], parts[2]
            if kind == 'blind':
                try:
                    with _blind_lock:
                        blind.pick(out, cid, json.loads(self.body()))
                except (ValueError, AttributeError, FileNotFoundError):
                    return self.send(400, b'bad pick', 'text/plain')
                return self.json({'ok': True})
            if kind == 'ref':
                (out / 'refs').mkdir(exist_ok=True)
                (out / 'refs' / f'{cid}.txt').write_text(self.body().decode('utf-8'))
                return self.json({'ok': True})
            if kind == 'clip':
                data = json.loads(self.body())
                manifest = load(out / 'manifest.json')
                for c in manifest['clips']:
                    if c['id'] == cid:
                        if 'num_speakers' in data:
                            c['num_speakers'] = int(data['num_speakers']) if data['num_speakers'] else None
                        if 'people' in data:
                            c['people'] = [p for p in data['people'] if isinstance(p, str)]
                (out / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False))
                return self.json({'ok': True})
            if kind == 'rating' and len(parts) == 4:
                path = out / 'ratings.json'
                ratings = load(path) if path.exists() else {}
                ratings.setdefault(cid, {})[parts[3]] = json.loads(self.body())
                path.write_text(json.dumps(ratings, indent=2, ensure_ascii=False))
                return self.json({'ok': True})
            self.send(400, b'bad request', 'text/plain')

    srv = ThreadingHTTPServer(('127.0.0.1', port), H)
    print(f'Scribe A/B: http://localhost:{port}  (Ctrl+C to stop)')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
