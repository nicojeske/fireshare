from datetime import datetime

from .. import db

PENDING, RUNNING, DONE, FAILED = 'pending', 'running', 'done', 'failed'


class EnrichmentStep(db.Model):
    """One row per Clip per step: the job and its result. Times are naive UTC."""
    __tablename__ = 'enrichment_step'
    __table_args__ = (db.UniqueConstraint('video_id', 'step', name='uq_enrichment_step_video_step'),)

    id = db.Column(db.Integer, primary_key=True)
    video_id = db.Column(db.String(32), nullable=False, index=True)
    step = db.Column(db.String(32), nullable=False)
    status = db.Column(db.String(16), nullable=False, default=PENDING, index=True)
    attempts = db.Column(db.Integer, nullable=False, default=0)
    last_error = db.Column(db.Text, nullable=True)
    provider = db.Column(db.String(64), nullable=True)
    model = db.Column(db.String(128), nullable=True)
    prompt_version = db.Column(db.String(32), nullable=True)
    lore_hash = db.Column(db.String(64), nullable=True)
    transcript_hash = db.Column(db.String(64), nullable=True)  # gemini: fingerprint of the Transcript it read
    output = db.Column(db.JSON, nullable=True)
    not_before = db.Column(db.DateTime, nullable=True)  # retry backoff
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    started_at = db.Column(db.DateTime, nullable=True)
    finished_at = db.Column(db.DateTime, nullable=True)

    def reset(self):
        """Back to pending for a re-run: attempts, error, backoff and times cleared; the
        previous output (and provider/model/hash) stay until the new run overwrites them."""
        self.status, self.attempts, self.last_error = PENDING, 0, None
        self.not_before = self.started_at = self.finished_at = None
