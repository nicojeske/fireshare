"""Enrichment: background analysis of Clips (fork-only package).

Adding a step is one new module `steps/<name>.py`:
  1. subclass `providers.Adapter` (provider, model, prompt_version, run()),
  2. call `registry.register_step(name, prerequisites=(...), adapter=...)` at import,
  3. list the module in `steps/__init__.py`.
Ingest, the runner (prerequisites, retry/backoff) and Clip Context `steps` pick it
up from the registry. Add a branch in `context.audio_cues_section` if it yields cues.
"""
from .config import enabled, log_status  # noqa: F401
from .ingest import create_steps_for_video, drop_steps_for_compilation  # noqa: F401
from .cleanup import delete_for_video  # noqa: F401
from . import cli  # noqa: F401
