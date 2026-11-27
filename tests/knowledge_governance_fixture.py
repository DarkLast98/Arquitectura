"""Prepare synthetic governance facts in the isolated Knowledge verification."""

import json


def verify_governance(sql, browser_tests, state, guid):
    org, admin, architect, reader = (guid(s) for s in ("a", "1", "2", "3"))
    editions = json.loads(sql(f"""
        SELECT jsonb_object_agg(v.path,jsonb_build_object('document',v.document_id,'version',v.id))
        FROM knowledge.document_versions v WHERE v.organization_id='{org}' AND v.path IN ('docs/guide.md','docs/newer.md');
        """).stdout)
    (state / "governance-editions.json").write_text(json.dumps(editions))
    new, guide = editions["docs/newer.md"], editions["docs/guide.md"]

    def grants(edition, actor, *permissions):
        values = ",".join(f"('{org}',gen_random_uuid(),'{edition['document']}','{edition['version']}',"
                          f"'{actor}','{permission}','internal')" for permission in permissions)
        sql("INSERT INTO knowledge.document_access_policies "
            "(organization_id,id,document_id,version_id,subject_id,permission,audience) VALUES " + values + ";")

    grants(new, admin, "read", "review", "approve")
    grants(new, architect, "read", "review", "publish", "revoke")
    grants(new, reader, "read")
    grants(guide, admin, "read", "review")
    grants(guide, architect, "read", "approve", "revoke")
    sql(f"""
        INSERT INTO knowledge.audit_grants (organization_id,subject_id,evidence_ref) VALUES ('{org}','{admin}','fixture:audit');
        INSERT INTO knowledge.governance_authorities (organization_id,id,subject_id,risk,designation,evidence_ref)
        VALUES ('{org}',gen_random_uuid(),'{architect}','D0','owner','fixture:authority');
        INSERT INTO knowledge.governance_evidence (organization_id,version_id,subject_id,purpose,evidence_ref)
        VALUES ('{org}','{new['version']}','{admin}','review','fixture:review'),
               ('{org}','{new['version']}','{architect}','review','fixture:review'),
               ('{org}','{new['version']}','{admin}','approve','fixture:approval'),
               ('{org}','{guide['version']}','{admin}','review','fixture:review'),
               ('{org}','{guide['version']}','{architect}','approve','fixture:approval');
        INSERT INTO knowledge.document_references (organization_id,id,from_version_id,relation_type,resolution,provenance)
        VALUES ('{org}',gen_random_uuid(),'{new['version']}','REFERENCES','unresolved','fixture:missing-target');
        INSERT INTO knowledge.document_references
            (organization_id,id,from_version_id,target_version_id,relation_type,resolution,provenance)
        VALUES ('{org}',gen_random_uuid(),'{new['version']}','{guide['version']}','REFERENCES','resolved','fixture:visible-target');
        """)
    foreign = sql(f"""
        INSERT INTO knowledge.document_references
            (organization_id,id,from_version_id,target_version_id,relation_type,resolution,provenance)
        VALUES ('{org}',gen_random_uuid(),'{new['version']}','{guid('2b1')}','REFERENCES','resolved','fixture:foreign');
        """, check=False)
    assert foreign.returncode
    browser_tests(script="knowledge-governance.mjs")
    actual = sql(f"""
        SELECT operation,count(*) FROM audit.knowledge_events
        WHERE organization_id='{org}' AND changed_fields=ARRAY['state','revision'] GROUP BY operation ORDER BY operation;
        SELECT count(*) FROM knowledge.outbox_events WHERE organization_id='{org}' AND aggregate_id IN
            ('{new['document']}','{guide['document']}');
        SELECT count(*) FROM knowledge.document_publications WHERE document_id='{new['document']}' AND superseded_at IS NOT NULL;
        SELECT count(*) FROM knowledge.document_references WHERE from_version_id='{new['version']}' AND relation_type='SUPERSEDES';
        """).stdout.splitlines()
    assert actual == ["approval_revoked|1", "document_approved|2", "document_published|1", "document_reviewed|4",
                      "publication_revoked|1", "9", "1", "1"], actual
    cycle = sql(f"""
        INSERT INTO knowledge.document_references
            (organization_id,id,from_version_id,target_version_id,relation_type,resolution,provenance)
        VALUES ('{org}',gen_random_uuid(),'{guid('2a1')}','{new['version']}','SUPERSEDES','resolved','fixture:cycle');
        """, check=False)
    assert cycle.returncode and "Document reference cycle" in cycle.stderr
    immutable = sql(f"UPDATE knowledge.document_publications SET revoked_at=NULL,revoked_by=NULL,revocation_reason=NULL "
                    f"WHERE version_id='{new['version']}';", check=False)
    assert immutable.returncode and "Immutable Knowledge record" in immutable.stderr
    print("PASS exact governance audit and outbox counts, predecessor graph and immutable revocations", flush=True)
