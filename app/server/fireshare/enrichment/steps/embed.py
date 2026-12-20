"""embed: one voice embedding per Speaker, computed locally (SpeechBrain ECAPA, CPU).

Needs `scribe` done; reads the effective Transcript (a Correction's words when there is
one). Embeddings never leave the server. The provider interface is
`embedder.embed(wav_path, spans_by_label) -> {label: [floats]}`; tests swap
`ADAPTER.embedder`. The real model (`EcapaEmbedder`) imports SpeechBrain/torch lazily on
first use, so the server and the test suite run without them (see
requirements-enrichment.txt). The step's side effect is the `speaker` rows
(`speakers.service.replace_speakers`); its stored output is only a small summary.
"""
import os
import subprocess
import tempfile
from pathlib import Path

from flask import current_app

from ...speakers.overlap import merge_spans, speaker_spans
from ...speakers.service import learn_after_embed, replace_speakers
from ..providers import Adapter
from ..registry import register_step

MODEL_SOURCE = 'speechbrain/spkrec-ecapa-voxceleb'
SAMPLE_RATE = 16000
SPAN_PAD_S = 0.1  # each word span is widened by this much on both sides before embedding


class EmbedderUnavailable(RuntimeError):
    """The embedder's dependencies (requirements-enrichment.txt) are not installed."""


def extract_wav(media_path, out_path):
    proc = subprocess.run(
        ['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', str(media_path), '-vn', '-ac', '1',
         '-ar', str(SAMPLE_RATE), '-c:a', 'pcm_s16le', str(out_path)],
        capture_output=True, text=True, timeout=600)
    if proc.returncode != 0:
        raise RuntimeError(f'ffmpeg wav extract failed: {proc.stderr[-300:]}')


class EcapaEmbedder:
    """SpeechBrain ECAPA-TDNN (192-dim). Heavy imports and the model load happen on first use."""

    def __init__(self):
        self._model = None

    def _load(self):
        models = Path(current_app.config['PATHS']['data']) / 'enrichment' / 'models'
        # The image's app user has no writable home, and Hugging Face/torch cache under ~ by
        # default: keep every model download in the data dir (an explicit setting still wins).
        for var, sub in (('HF_HOME', 'huggingface'), ('TORCH_HOME', 'torch'), ('XDG_CACHE_HOME', 'cache')):
            os.environ.setdefault(var, str(models / sub))
        try:
            import torch
            from speechbrain.inference.speaker import EncoderClassifier
        except ImportError as e:
            raise EmbedderUnavailable(
                f'Voice embedder unavailable ({e}); install requirements-enrichment.txt') from e
        torch.set_num_threads(4)
        savedir = models / 'spkrec-ecapa'
        self._model = EncoderClassifier.from_hparams(
            source=MODEL_SOURCE, savedir=str(savedir), run_opts={'device': 'cpu'})

    def embed(self, wav_path, spans_by_label):
        try:
            import numpy as np
            import soundfile as sf
            import torch
        except ImportError as e:
            raise EmbedderUnavailable(
                f'Voice embedder unavailable ({e}); install requirements-enrichment.txt') from e
        if self._model is None:
            self._load()
        audio, sr = sf.read(str(wav_path), dtype='float32')
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        out = {}
        for label, spans in spans_by_label.items():
            parts = [audio[int(s * sr):int(e * sr)] for s, e in merge_spans(spans, pad=SPAN_PAD_S)]
            samples = np.concatenate(parts) if parts else np.zeros(0, dtype='float32')
            if samples.size == 0:
                continue
            with torch.no_grad():
                emb = self._model.encode_batch(torch.from_numpy(samples).unsqueeze(0)).squeeze().numpy()
            out[label] = [float(x) for x in emb]
        return out


class EmbedAdapter(Adapter):
    provider = 'speechbrain'
    model = 'spkrec-ecapa-voxceleb'
    prompt_version = '1'

    def __init__(self, embedder=None):
        self.embedder = embedder or EcapaEmbedder()

    def run(self, inp):
        from ...corrections.service import effective_transcript
        spans = speaker_spans((effective_transcript(inp.video_id) or {}).get('words', []))
        vectors = {}
        if spans:
            with tempfile.TemporaryDirectory(prefix='embed-') as tmp:
                wav = Path(tmp) / f'{inp.video_id}.wav'
                extract_wav(inp.media_path, wav)
                vectors = self.embedder.embed(wav, spans)
        replace_speakers(inp.video_id, {
            label: {'spans': [list(s) for s in sp], 'embedding': vectors.get(label)}
            for label, sp in spans.items()})
        learn_after_embed(inp.video_id)  # committed with the step's result
        summary = {'speakers': {label: {'embedded': label in vectors, 'dim': len(vectors.get(label) or [])}
                                for label in spans}}
        return summary, summary


ADAPTER = EmbedAdapter()
register_step('embed', prerequisites=('scribe',), adapter=ADAPTER)
