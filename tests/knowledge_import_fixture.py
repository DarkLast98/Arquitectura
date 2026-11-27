"""Provision synthetic approvals and verify M02 writes in the isolated Knowledge harness."""

from hashlib import sha256
import json


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def compact(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def verify_import(sql, browser_tests, state, guid):
    org, source, admin, architect = (guid(suffix) for suffix in ("a", "3fc", "1", "2"))

    def browser(*args, quiet=False):
        return browser_tests(*args, script="knowledge-import.mjs", quiet=quiet)

    def approval(suffix, preview, *, approved="now()", expires="now()+interval '1 hour'", revoked="NULL"):
        paths = quote(compact(preview["paths"]))
        sql(f"""
            INSERT INTO knowledge.import_approvals (organization_id,id,source_id,approver_subject_id,
                executor_subject_id,commit_sha,preview_sha256,paths,evidence_ref,approved_at,expires_at,revoked_at)
            VALUES ('{org}','{guid(suffix)}','{source}','{architect}','{admin}','{preview['commit_sha']}',
                '{preview['preview_sha256']}',{paths}::jsonb,'fixture:m02:{suffix}',{approved},{expires},{revoked});
            """)

    def as_admin(statement, *, check=True):
        return sql(f"""BEGIN;
            SET LOCAL app.organization_id='{org}'; SET LOCAL app.subject_id='{admin}';
            {statement}
            COMMIT;""", owner=False, check=check)

    def prepare_reservation(selection, approval_id, key, fingerprint):
        revision, policy = (int(value) for value in sql(f"""SELECT revision,policy_revision
            FROM knowledge.sources WHERE (organization_id,id)=('{org}','{source}');""").stdout.strip().split("|"))
        items = selection["items"]
        digest = selection["preview_sha256"]
        canonical = compact({
            "organization_id": org, "source_id": source, "commit_sha": selection["commit_sha"],
            "source_revision": revision, "policy_revision": policy,
            "items": [{key: item[key] for key in ("content_sha256", "disposition", "path")} for item in items],
        })
        assert sha256(canonical.encode()).hexdigest() == digest
        return f"""SELECT knowledge.reserve_import('{org}','{source}','{guid(approval_id)}','{guid(key)}',
            '{fingerprint}','{selection['commit_sha']}','{digest}',{quote(compact(selection['paths']))}::jsonb,
            {revision},{policy},{quote(canonical)},{quote(compact(items))}::jsonb,'fixture:m02:lease');"""

    sql(f"""
        INSERT INTO knowledge.import_authorities (organization_id,source_id,subject_id,evidence_ref,valid_from)
        VALUES ('{org}','{source}','{architect}','fixture:m02:authority',now()-interval '2 days');
        INSERT INTO knowledge.document_access_policies (organization_id,id,document_id,version_id,subject_id,permission,audience)
        SELECT '{org}',gen_random_uuid(),'{guid('1a1')}',v.id,'{architect}',p.permission,'internal'
        FROM (VALUES (null::uuid), ('{guid('2a1')}'::uuid)) v(id)
        CROSS JOIN (VALUES ('read'), ('review')) p(permission);
        CREATE FUNCTION knowledge.reject_synthetic_second_edition() RETURNS trigger LANGUAGE plpgsql AS $test$
        BEGIN
            IF NEW.path = 'docs/rollback-second.md' THEN
                RAISE EXCEPTION 'synthetic edition collision' USING ERRCODE = '23505';
            END IF;
            RETURN NEW;
        END;
        $test$;
        CREATE TRIGGER synthetic_edition_collision BEFORE INSERT ON knowledge.document_versions
        FOR EACH ROW EXECUTE FUNCTION knowledge.reject_synthetic_second_edition();
        """)
    previews = json.loads(browser("--prepare", quiet=True).stdout)
    (state / "import-previews.json").write_text(compact(previews))
    for suffix, selection in (("d00", "success"), ("d01", "success"), ("d02", "quarantine"),
                              ("d03", "conflict"), ("d07", "rollback")):
        approval(suffix, previews[selection])
    approval("d04", previews["success"], approved="now()-interval '1 day'", expires="now()-interval '1 minute'")
    approval("d05", previews["success"], revoked="now()")
    approval("d06", {**previews["success"], "preview_sha256": "f" * 64})

    held = json.loads(as_admin(prepare_reservation(previews["success"], "d00", "f00", "a" * 64)).stdout)
    run, fence = held["result"]["id"], held["fence"]
    assert held["result"]["state"] == "running"
    blocked = as_admin(prepare_reservation(previews["success"], "d01", "f01", "b" * 64), check=False)
    assert blocked.returncode and "KH_IMPORT_SOURCE_BUSY" in blocked.stderr
    wrong_fence = as_admin(f"SELECT knowledge.complete_import('{org}','{run}','{guid('faa')}','[]'::jsonb);", check=False)
    assert wrong_fence.returncode and "KH_IMPORT_RESERVATION_EXPIRED" in wrong_fence.stderr
    sql(f"UPDATE knowledge.import_approvals SET revoked_at=now() WHERE (organization_id,id)=('{org}','{guid('d00')}');")
    revoked = as_admin(f"SELECT knowledge.complete_import('{org}','{run}','{fence}','[]'::jsonb);", check=False)
    assert revoked.returncode and "KH_IMPORT_APPROVAL_INVALID" in revoked.stderr
    sql(f"UPDATE knowledge.document_sync_runs SET lease_until=now()-interval '1 second' WHERE (organization_id,id)=('{org}','{run}');")
    expired = as_admin(f"SELECT knowledge.complete_import('{org}','{run}','{fence}','[]'::jsonb);", check=False)
    assert expired.returncode and "KH_IMPORT_RESERVATION_EXPIRED" in expired.stderr
    assert json.loads(as_admin(f"SELECT knowledge.get_import('{org}','{run}');").stdout)["state"] == "running"

    browser()
    assert json.loads(as_admin(f"SELECT knowledge.get_import('{org}','{run}');").stdout)["error_code"] == "KH_IMPORT_LEASE_EXPIRED"
    print("PASS source lease exclusivity, fence, approval revalidation, read-only status and expiry reconciled by a new command", flush=True)

    duplicate = json.loads(browser("--prepare-duplicate", quiet=True).stdout)
    (state / "import-duplicate.json").write_text(compact(duplicate))
    approval("d08", duplicate)
    browser("--duplicate")

    audit = sql(f"""
        SELECT path,state,coalesce(error_code,'-') FROM knowledge.document_sync_items ORDER BY path,state;
        SELECT approval_id FROM knowledge.document_sync_runs WHERE source_id='{source}' ORDER BY approval_id;
        SELECT count(*) FROM knowledge.document_versions WHERE source_id='{source}' AND source_ref='refs/heads/main';
        SELECT count(*) FROM knowledge.documents WHERE editorial_key IN ('rollback-first','rollback-second','preview-other');
        SELECT count(*) FROM knowledge.document_publications;
        SELECT count(*) FROM knowledge.outbox_events WHERE event_type='document_version_staged';
        SELECT count(*) FROM audit.knowledge_events WHERE operation='snapshot_imported';
        SELECT operation,count(*) FROM audit.knowledge_events WHERE resource_kind='synchronization' GROUP BY operation ORDER BY operation;
        SELECT count(*) FROM knowledge.import_approvals WHERE consumed_run_id IS NOT NULL;
        """).stdout.splitlines()
    assert audit == [
        "docs/bad.md|quarantined|KH_METADATA_INVALID", "docs/guide.md|duplicate|-", "docs/guide.md|staged|-", "docs/newer.md|staged|-",
        *(guid(suffix) for suffix in ("d00", "d01", "d02", "d07", "d08")),
        "2", "0", "2", "2", "5", "synchronization_failed|3", "synchronization_reserved|5", "synchronization_succeeded|2", "5",
    ], audit
    for table in ("import_approvals", "import_authorities", "outbox_events", "document_sync_items"):
        assert as_admin(f"SELECT count(*) FROM knowledge.{table};", check=False).returncode
    print("PASS transactional item, audit and outbox counts, no quarantined or rolled-back snapshots, and protected governance tables", flush=True)
