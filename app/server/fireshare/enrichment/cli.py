"""CLI commands for the enrichment admin actions (same service functions as the admin routes)."""
import click

from . import admin


def register(cli):
    from .. import create_app

    def run(fn, *args):
        with create_app().app_context():
            try:
                return fn(*args)
            except admin.EnrichmentError as e:
                raise click.ClickException(str(e))

    @cli.command('enrichment-status')
    def enrichment_status():
        """Show key status and per-step counts."""
        s = run(admin.status)
        click.echo('Enrichment is on' if s['enabled'] else f"Enrichment is off: {s['reason']}")
        for st in s['steps']:
            click.echo(f"{st['step']}: done {st['done']} pending {st['pending']} running {st['running']} "
                       f"failed {st['failed']} stale {st['stale']}")

    @cli.command('enrichment-backfill')
    def enrichment_backfill():
        """Create missing step rows for every clip."""
        click.echo(f"Created {run(admin.backfill)} step row(s)")

    @cli.command('enrichment-retry-failed')
    @click.option('--step', required=True, help='Step name')
    def enrichment_retry_failed(step):
        """Reset the failed rows of one step."""
        click.echo(f"Reset {run(admin.retry_failed, step)} row(s)")

    @cli.command('enrichment-rerun')
    @click.option('--step', required=True, help='Step name')
    @click.option('--clip', 'clips', multiple=True, help='Clip id (repeatable); default: all stale clips')
    def enrichment_rerun(step, clips):
        """Re-run a step (and the steps depending on it) for stale or chosen clips."""
        click.echo(f"Reset {run(admin.rerun, step, list(clips) or None)} row(s)")

    @cli.command('enrichment-renormalise-scribe')
    def enrichment_renormalise_scribe():
        """Rebuild Transcripts from the stored Scribe replies (no API calls)."""
        click.echo(f"Updated {run(admin.renormalise_scribe)} Transcript(s)")
