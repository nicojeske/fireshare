"""CLI: seed import of hand-labelled Speakers."""
import click


def register(cli):
    from .. import create_app

    @cli.command('import-speaker-labels')
    @click.argument('path', type=click.Path(exists=True))
    def import_speaker_labels(path):
        """Confirm Speakers from a local label file and add seed voice samples.

        PATH is a JSON file (a list of entries, or {"clips": [...]}) or a directory of
        per-clip JSON files. Each entry: {"id": "<video_id>", "speakers": {"<scribe
        label>": "<Person name>"}, "words": [{"start", "end", "speaker_label"}, ...]}.
        Names other than a Person's name ("mixed", "?", "not a person") are skipped.
        Labels are matched to enriched Speakers by >= 50% word overlap. Safe to re-run.
        """
        from . import seed
        entries = seed.load(path)
        with create_app().app_context():
            r = seed.import_labels(entries)
        for vid, label, why in r['skipped']:
            click.echo(f'skipped {vid} {label}: {why}')
        click.echo(f"Imported {r['imported']}, already imported {r['already']}, skipped {len(r['skipped'])}")
