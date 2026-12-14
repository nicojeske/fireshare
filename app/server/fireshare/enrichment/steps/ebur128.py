"""ebur128: local ffmpeg loudness analysis -> time-coded loudness jumps."""
import re
import subprocess

from ..providers import Adapter
from ..registry import register_step

JUMP_LU = 8.0       # change in mean momentary loudness that counts as a jump
WINDOW_S = 1.0      # mean taken this long before and after a point
CLUSTER_GAP_S = 0.5  # hits closer than this are one jump
FLOOR_LU = -70.0    # ffmpeg reports -120 for digital silence

_LINE = re.compile(r't:\s*([\d.]+)\s.*?\bM:\s*(-?[\d.]+|-inf|nan)')


def parse_momentary(raw):
    """[(t, M)] from ffmpeg's ebur128 log; malformed lines are skipped."""
    out = []
    for line in (raw or '').splitlines():
        m = _LINE.search(line)
        if not m:
            continue
        try:
            t, loud = float(m.group(1)), float(m.group(2))
        except ValueError:
            continue
        if loud != loud:
            continue
        out.append((t, max(loud, FLOOR_LU)))
    return out


def normalise(raw):
    """Loudness jumps: points where mean loudness over the next WINDOW_S differs from the
    previous WINDOW_S by >= JUMP_LU. Neighbouring hits are one jump, placed at the peak."""
    pts = parse_momentary(raw)
    hits = []
    for t, _ in pts:
        before = [v for tt, v in pts if t - WINDOW_S <= tt < t]
        after = [v for tt, v in pts if t <= tt < t + WINDOW_S]
        if not before or not after:
            continue
        delta = sum(after) / len(after) - sum(before) / len(before)
        if abs(delta) >= JUMP_LU:
            hits.append((t, delta))
    jumps, cluster = [], []
    for hit in hits + [None]:
        if cluster and (hit is None or hit[0] - cluster[-1][0] > CLUSTER_GAP_S):
            t, delta = max(cluster, key=lambda h: abs(h[1]))
            jumps.append({'t': round(t, 2), 'direction': 'up' if delta > 0 else 'down',
                          'delta_lu': round(delta, 1)})
            cluster = []
        if hit is not None:
            cluster.append(hit)
    return {'jumps': jumps}


class FfmpegEbur128(Adapter):
    provider = 'ffmpeg'
    model = 'ebur128'
    prompt_version = '1'

    def run(self, inp):
        proc = subprocess.run(
            ['ffmpeg', '-nostats', '-hide_banner', '-i', str(inp.media_path), '-vn',
             '-af', 'ebur128', '-f', 'null', '-'],
            capture_output=True, text=True, timeout=600)
        if proc.returncode != 0:
            raise RuntimeError(f'ffmpeg ebur128 failed: {proc.stderr[-300:]}')
        return proc.stderr, normalise(proc.stderr)


register_step('ebur128', prerequisites=(), adapter=FfmpegEbur128())
