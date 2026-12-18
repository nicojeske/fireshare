"""Step registry: name -> prerequisites and the adapter that runs it."""
from dataclasses import dataclass

_STEPS = {}


@dataclass
class StepSpec:
    name: str
    prerequisites: tuple
    adapter: object
    waits_for_review: bool = False  # the runner holds it while the Clip awaits review
    after_done: object = None  # callable(video_id): runs (staged) as the step's row turns done


def register_step(name, prerequisites=(), adapter=None, waits_for_review=False, after_done=None):
    _STEPS[name] = StepSpec(name, tuple(prerequisites), adapter, waits_for_review, after_done)


def set_adapter(name, adapter):
    """Swap the adapter of a registered step (tests register fakes here)."""
    _STEPS[name].adapter = adapter


def get(name):
    return _STEPS[name]


def step_names():
    return list(_STEPS)
