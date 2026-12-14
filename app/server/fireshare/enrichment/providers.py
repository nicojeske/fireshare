"""Provider interface: one Adapter per vendor per step."""
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class StepInput:
    video_id: str
    media_path: Path                                   # the served file; times are source seconds
    prerequisites: dict = field(default_factory=dict)  # step name -> normalised output


class Adapter:
    provider = ''
    model = ''
    prompt_version = '1'

    def run(self, inp):
        """Return (raw_response, output). raw is str/bytes/JSON-able; output is JSON-able."""
        raise NotImplementedError
