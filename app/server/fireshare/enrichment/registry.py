"""Step registry: name -> prerequisites and the adapter that runs it."""
from dataclasses import dataclass

_STEPS = {}


@dataclass
class StepSpec:
    name: str
    prerequisites: tuple
    adapter: object


def register_step(name, prerequisites=(), adapter=None):
    _STEPS[name] = StepSpec(name, tuple(prerequisites), adapter)


def set_adapter(name, adapter):
    """Swap the adapter of a registered step (tests register fakes here)."""
    _STEPS[name].adapter = adapter


def get(name):
    return _STEPS[name]


def step_names():
    return list(_STEPS)
