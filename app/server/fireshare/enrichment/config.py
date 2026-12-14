"""Enrichment is on only when both provider keys are set."""
import os

from .. import logger

REQUIRED_ENV = ('ELEVENLABS_API_KEY', 'OPENROUTER_API_KEY')


def enabled():
    return all(os.getenv(k) for k in REQUIRED_ENV)


def log_status():
    if enabled():
        logger.info('Enrichment is on')
    else:
        missing = ', '.join(k for k in REQUIRED_ENV if not os.getenv(k))
        logger.info(f'Enrichment is off: {missing} not set')
