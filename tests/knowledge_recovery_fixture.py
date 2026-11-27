"""Recover a disposable Knowledge database and check the restored application role."""

from hashlib import sha256
import json
import os
import subprocess


def verify_recovery(sql, start, restart, wait_postgres, database, state, guid):
    tables = (
        "public.schema_migrations", "knowledge.documents", "knowledge.document_versions",
        "knowledge.document_reviews", "knowledge.document_approvals", "knowledge.document_publications",
        "knowledge.document_access_policies", "knowledge.document_references", "knowledge.document_sync_runs",
        "knowledge.document_sync_items", "knowledge.import_approvals", "knowledge.source_grants", "knowledge.audit_grants",
        "audit.knowledge_events", "knowledge.outbox_events",
    )
    snapshot = "\n".join(f"""SELECT count(*),encode(sha256(convert_to(
        coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text)::text,'[]'),'UTF8')),'hex')
        FROM {table} r;""" for table in tables)
    expected = sql(snapshot).stdout
    assert len(expected.splitlines()) == len(tables)
    assert restart(database) == database
    assert sql(snapshot).stdout == expected
    print("PASS PostgreSQL process restart preserves snapshots, publication, governance, ACL and audit", flush=True)

    backup = state / "knowledge.pgbackup"
    descriptor = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        subprocess.run(["docker", "exec", database, "pg_dump", "-Fc", "-U", "aip_owner", "-d", "aip_i1"],
                       stdout=output, check=True)
    assert backup.stat().st_size > 0
    with backup.open("rb") as source:
        digest = sha256(source.read()).hexdigest()

    restored = start("postgres-restored", "--tmpfs", "/var/lib/postgresql/data:rw,mode=0700",
                     "--mount", f"type=bind,source={state},target=/state,readonly", "-e", "POSTGRES_USER=aip_owner",
                     "-e", "POSTGRES_PASSWORD_FILE=/state/postgres-owner-password", "-e", "POSTGRES_DB=aip_i1", "postgres:17.11-bookworm")
    wait_postgres(restored)
    credentials = json.loads((state / "secrets.json").read_text())
    password = credentials["app_password"]
    assert password.isalnum()
    sql(f"CREATE ROLE aip_i1_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '{password}';", host="postgres-restored")
    with backup.open("rb") as source:
        subprocess.run(["docker", "exec", "-i", restored, "pg_restore", "--exit-on-error", "--single-transaction",
                        "-U", "aip_owner", "-d", "aip_i1"], stdin=source, check=True)
    assert sql(snapshot, host="postgres-restored").stdout == expected
    assert sql("SELECT (rolsuper OR rolbypassrls)::text FROM pg_roles WHERE rolname=current_user;",
               owner=False, host="postgres-restored").stdout.strip() == "false"
    for organization, count in (("a", "1"), ("b", "0")):
        result = sql(f"""BEGIN;
            SET LOCAL app.subject_id='{guid('3')}'; SET LOCAL app.organization_id='{guid(organization)}';
            SELECT count(*) FROM knowledge.document_versions WHERE id='{guid('cd1')}';
            COMMIT;""", host="postgres-restored", owner=False)
        assert result.stdout.strip() == count
    assert sql("SELECT count(*) FROM knowledge.document_versions;", host="postgres-restored", owner=False).stdout.strip() == "0"
    print(f"PASS pg_dump and pg_restore reproduced {len(tables)} table fingerprints and tenant isolation (SHA-256 {digest})", flush=True)
