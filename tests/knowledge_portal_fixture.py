"""Synthetic publications for the M04 browser checks."""

from hashlib import sha1, sha256
import json

from knowledge_import_fixture import compact, quote


def verify_portal_import(sql, browser_tests, guid):
    org, source, admin, architect = (guid(suffix) for suffix in ("a", "3fc", "1", "2"))
    browser = "knowledge-commands.mjs"
    previews = json.loads(browser_tests("--prepare", script=browser, quiet=True).stdout)
    approvals = [("e01", "new", "now()", "now()+interval '1 hour'", "NULL"),
                 ("e02", "duplicate", "now()", "now()+interval '1 hour'", "NULL"),
                 ("e03", "quarantine", "now()", "now()+interval '1 hour'", "NULL"),
                 ("e04", "conflict", "now()", "now()+interval '1 hour'", "NULL"),
                 ("e05", "new", "now()-interval '1 day'", "now()-interval '1 minute'", "NULL"),
                 ("e06", "new", "now()", "now()+interval '1 hour'", "now()")]
    for suffix, selection, approved, expires, revoked in approvals:
        preview = previews[selection]
        paths = quote(compact([item["path"] for item in preview["items"]]))
        sql(f"""
            INSERT INTO knowledge.import_approvals (organization_id,id,source_id,approver_subject_id,
                executor_subject_id,commit_sha,preview_sha256,paths,evidence_ref,approved_at,expires_at,revoked_at)
            VALUES ('{org}','{guid(suffix)}','{source}','{architect}','{admin}','{preview['commit_sha']}',
                '{preview['preview_sha256']}',{paths}::jsonb,'fixture:otdev004:{suffix}',{approved},{expires},{revoked});
            """)
    browser_tests("--import", script=browser)
    facts = sql(f"""
        SELECT approval_id,state,imported_count,duplicate_count,idempotency_key=approval_id
        FROM knowledge.document_sync_runs WHERE approval_id IN ('{guid('e01')}','{guid('e02')}','{guid('e03')}','{guid('e04')}')
        ORDER BY approval_id;
        """).stdout.splitlines()
    assert facts == [guid("e01") + "|succeeded|1|0|t", guid("e02") + "|succeeded|0|1|t", guid("e03") + "|failed|0|0|t"], facts
    print("PASS one terminal run per approved portal command and no run for conflict", flush=True)


def verify_portal_governance(sql, browser_tests, guid):
    org, admin, architect, reader = (guid(suffix) for suffix in ("a", "1", "2", "3"))
    doc, version = sql(f"""
        SELECT d.id,v.id FROM knowledge.documents d JOIN knowledge.document_versions v
            ON (v.organization_id,v.document_id)=(d.organization_id,d.id)
        WHERE d.organization_id='{org}' AND d.editorial_key='portal-import';
        """).stdout.strip().split("|")
    sql(f"""
        INSERT INTO knowledge.document_access_policies
            (organization_id,id,document_id,version_id,subject_id,permission,audience,classification)
        SELECT '{org}',gen_random_uuid(),'{doc}','{version}',p.subject,p.permission,'internal','restricted'
        FROM (VALUES ('{architect}'::uuid,'read'),('{architect}','review'),('{architect}','approve'),('{architect}','publish'),
                     ('{admin}','read'),('{admin}','approve'),('{admin}','revoke'),('{reader}','read')) p(subject,permission);
        INSERT INTO knowledge.governance_evidence (organization_id,version_id,subject_id,purpose,evidence_ref,verified_at)
        VALUES ('{org}','{version}','{architect}','review','fixture:f03-review',now()),
               ('{org}','{version}','{architect}','approve','fixture:f03-self-approval',now()),
               ('{org}','{version}','{admin}','approve','fixture:f03-approve',now());
        INSERT INTO knowledge.document_access_policies (organization_id,id,document_id,version_id,subject_id,permission,audience)
        VALUES ('{org}',gen_random_uuid(),'{guid('cc1')}','{guid('cd2')}','{admin}','revoke','internal');
        """)
    browser_tests("--governance", doc, version, script="knowledge-commands.mjs")
    facts = sql(f"""
        SELECT count(*) FROM knowledge.document_reviews WHERE version_id='{version}';
        SELECT count(*) FROM knowledge.document_approvals WHERE version_id='{version}';
        SELECT (revoked_at IS NOT NULL) FROM knowledge.document_publications WHERE version_id='{version}';
        SELECT (revoked_at IS NOT NULL) FROM knowledge.document_approvals WHERE version_id='{guid('cd2')}';
        """).stdout.splitlines()
    assert facts == ["1", "1", "t", "t"], facts
    print("PASS exact governance facts, no stale write and both revocations", flush=True)


def verify_portal(sql, browser_tests, guid):
    org, admin, architect, reader, source, run, authority = (
        guid(s) for s in ("a", "1", "2", "3", "3a2", "5a2", "8a1")
    )
    commit = "a" * 40
    diagrams = """# Muestra de arquitectura

| Criterio | Evidencia |
| --- | --- |
| Trazabilidad | Snapshot sintético |

~~~mermaid
flowchart TD
A[Portal] --> B[Catálogo]
~~~

~~~mermaid
flowchart TD
A --> B
click A "https://fixture.invalid/untrusted"
~~~
""".replace("~~~", chr(96) * 3)
    sql(f"""
        INSERT INTO knowledge.categories (organization_id,id,slug,labels) VALUES
            ('{org}','{guid('ca1')}','adr','{{"es-CO":"Decisiones","en-US":"Decisions"}}'),
            ('{org}','{guid('ca2')}','agents','{{"es-CO":"Fichas","en-US":"Profiles"}}'),
            ('{org}','{guid('ca3')}','hidden','{{"es-CO":"Categoría oculta","en-US":"Hidden category"}}');
        INSERT INTO knowledge.collections (organization_id,id,slug,labels) VALUES
            ('{org}','{guid('cb1')}','demo','{{"es-CO":"Selección sintética","en-US":"Synthetic collection"}}'),
            ('{org}','{guid('cb2')}','hidden','{{"es-CO":"Colección oculta","en-US":"Hidden collection"}}');
        INSERT INTO knowledge.sources (organization_id,id,repo,authorized_ref,allowed_prefixes,classification)
        VALUES ('{org}','{guid('3fd')}','https://github.com/aip-test/knowledge-demo','refs/heads/unavailable',ARRAY['docs'],'internal');
        INSERT INTO knowledge.source_grants (organization_id,source_id,subject_id,permission,valid_from)
        VALUES ('{org}','{guid('3fd')}','{architect}','preview',now());
        """)

    def document(suffix, category, readers):
        doc_id = guid(suffix)
        sql(f"""
            INSERT INTO knowledge.documents (organization_id,id,editorial_key,category_id,owner_subject_id,classification)
            VALUES ('{org}','{doc_id}','fixture-{suffix}','{guid(category)}','{admin}','internal');
            """)
        for subject in readers:
            sql(f"""
                INSERT INTO knowledge.document_access_policies
                    (organization_id,id,document_id,subject_id,permission,audience)
                VALUES ('{org}',gen_random_uuid(),'{doc_id}','{subject}','read','internal');
                """)
        return doc_id

    def publish(doc_id, suffix, title, language, label, markdown):
        version_id = guid(suffix)
        content = markdown.encode()
        blob = sha1(f"blob {len(content)}\0".encode() + content).hexdigest()
        digest = sha256(content).hexdigest()
        quoted = "'" + markdown.replace("'", "''") + "'"
        sql(f"""
            INSERT INTO knowledge.document_versions (organization_id,id,document_id,version_label,title,language,classification,risk,
                source_id,path,commit_sha,blob_sha,sha256,markdown_snapshot,sync_run_id)
            VALUES ('{org}','{version_id}','{doc_id}','{label}','{title}','{language}','internal','D0',
                '{source}','docs/{suffix}.md','{commit}','{blob}','{digest}',{quoted},'{run}');
            WITH review AS (
                INSERT INTO knowledge.document_reviews (organization_id,id,version_id,actor_id,verdict,evidence_ref)
                VALUES ('{org}',gen_random_uuid(),'{version_id}','{architect}','accepted','fixture:review') RETURNING id
            ), approval AS (
                INSERT INTO knowledge.document_approvals (organization_id,id,version_id,review_id,authority_id,actor_id,evidence_ref)
                SELECT '{org}',gen_random_uuid(),'{version_id}',id,'{authority}','{admin}','fixture:approval' FROM review RETURNING id
            )
            INSERT INTO knowledge.document_publications
                (organization_id,id,document_id,version_id,approval_id,language,audience,actor_id)
            SELECT '{org}',gen_random_uuid(),'{doc_id}','{version_id}',id,'{language}','internal','{architect}' FROM approval;
            """)
        return version_id

    adr = document("cc1", "ca1", [reader, admin])
    agent = document("cc2", "ca2", [reader])
    hidden = document("cc3", "ca3", [])
    origin = publish(adr, "cd1", "ADR sintético", "es-CO", "1.0", diagrams)
    publish(adr, "cd2", "Synthetic ADR", "en-US", "1.1", "# Synthetic translation\n\nSecond snapshot")
    target = publish(agent, "cd3", "Ficha de agente sintética", "es-CO", "1.0", "# Ficha sintética de consulta")
    publish(hidden, "cd4", "Documento oculto", "es-CO", "1.0", "# Visible solo con ACL")
    sql(f"""
        INSERT INTO knowledge.collection_documents (organization_id,collection_id,document_id)
        VALUES ('{org}','{guid('cb1')}','{adr}'),('{org}','{guid('cb2')}','{hidden}');
        INSERT INTO knowledge.document_references
            (organization_id,id,from_version_id,target_version_id,relation_type,resolution,provenance)
        VALUES ('{org}',gen_random_uuid(),'{origin}','{target}','REFERENCES','resolved','fixture:portal');
        """)
    browser_tests(script="knowledge-portal.mjs")
    verify_portal_import(sql, browser_tests, guid)
    verify_portal_governance(sql, browser_tests, guid)
    browser_tests("--audit", script="knowledge-commands.mjs")
