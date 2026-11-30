"""SQL migration batches shared by local preparation and checksum fault tests."""

import argparse
import hashlib
from pathlib import Path
import sys


def build_migration_sql(directory: Path) -> str:
    statements = [
        "BEGIN; SELECT pg_advisory_xact_lock(134345134); CREATE TABLE IF NOT EXISTS public.schema_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());"
    ]
    for migration in sorted(directory.glob("*.sql")):
        contents = migration.read_bytes()
        digest = hashlib.sha256(contents).hexdigest()
        version = migration.stem
        statements.append(
            f"DO $migration$ BEGIN IF EXISTS(SELECT FROM public.schema_migrations WHERE version='{version}' AND checksum<>'{digest}') THEN RAISE EXCEPTION 'Migration checksum mismatch: {version}'; END IF; IF NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='{version}') THEN EXECUTE $body${contents.decode()}$body$; INSERT INTO public.schema_migrations(version,checksum) VALUES('{version}','{digest}'); END IF; END $migration$;"
        )
    return "\n".join(statements + ["COMMIT;"])


def check_ledger(directory: Path, rows: list[str], *, complete: bool) -> None:
    expected = [f"{file.stem}|{hashlib.sha256(file.read_bytes()).hexdigest()}"
                for file in sorted(directory.glob("*.sql"))]
    if not rows or rows != expected[:len(rows)] or (complete and rows != expected):
        raise ValueError("El registro de migraciones no coincide con el checkout")
    print(f"Migraciones verificadas: {len(rows)}/{len(expected)} ({rows[-1].split('|')[0]})")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("sql", "check-prefix", "check-all"))
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    if args.mode == "sql":
        print(build_migration_sql(args.directory))
    else:
        check_ledger(args.directory, sys.stdin.read().splitlines(), complete=args.mode == "check-all")
