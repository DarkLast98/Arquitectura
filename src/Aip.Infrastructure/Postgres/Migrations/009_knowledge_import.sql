CREATE TABLE knowledge.import_authorities (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    source_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    evidence_ref text NOT NULL CHECK (char_length(btrim(evidence_ref)) BETWEEN 1 AND 512),
    valid_from timestamptz NOT NULL DEFAULT now(),
    valid_until timestamptz CHECK (valid_until > valid_from),
    revoked_at timestamptz,
    PRIMARY KEY (organization_id, source_id, subject_id),
    FOREIGN KEY (organization_id, source_id) REFERENCES knowledge.sources(organization_id, id),
    FOREIGN KEY (organization_id, subject_id) REFERENCES identity.memberships(organization_id, subject_id)
);

CREATE TABLE knowledge.import_approvals (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    source_id uuid NOT NULL,
    approver_subject_id uuid NOT NULL,
    executor_subject_id uuid NOT NULL,
    commit_sha char(40) NOT NULL CHECK (commit_sha ~ '^[a-f0-9]{40}$'),
    preview_sha256 char(64) NOT NULL CHECK (preview_sha256 ~ '^[a-f0-9]{64}$'),
    paths jsonb NOT NULL CHECK (jsonb_typeof(paths) = 'array' AND jsonb_array_length(paths) BETWEEN 1 AND 20),
    evidence_ref text NOT NULL CHECK (char_length(btrim(evidence_ref)) BETWEEN 1 AND 512),
    approved_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > approved_at),
    revoked_at timestamptz CHECK (revoked_at >= approved_at),
    consumed_run_id uuid,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, id, source_id, executor_subject_id, commit_sha, preview_sha256),
    CHECK (approver_subject_id <> executor_subject_id),
    FOREIGN KEY (organization_id, source_id, approver_subject_id)
        REFERENCES knowledge.import_authorities(organization_id, source_id, subject_id),
    FOREIGN KEY (organization_id, executor_subject_id) REFERENCES identity.memberships(organization_id, subject_id)
);

ALTER TABLE knowledge.document_sync_runs
    ADD COLUMN approval_id uuid,
    ADD COLUMN preview_sha256 char(64),
    ADD COLUMN source_revision bigint,
    ADD COLUMN policy_revision bigint,
    ADD COLUMN manifest jsonb,
    ADD COLUMN imported_count integer NOT NULL DEFAULT 0 CHECK (imported_count >= 0),
    ADD COLUMN duplicate_count integer NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
    ADD CONSTRAINT knowledge_one_run_per_approval UNIQUE (organization_id, approval_id),
    ADD CONSTRAINT knowledge_run_approval_identity UNIQUE (organization_id, id, approval_id),
    ADD CONSTRAINT knowledge_run_approved_binding FOREIGN KEY
        (organization_id, approval_id, source_id, actor_id, commit_sha, preview_sha256)
        REFERENCES knowledge.import_approvals
        (organization_id, id, source_id, executor_subject_id, commit_sha, preview_sha256),
    ADD CONSTRAINT knowledge_run_manifest_required CHECK (
        approval_id IS NULL OR (preview_sha256 IS NOT NULL AND source_revision IS NOT NULL
            AND policy_revision IS NOT NULL AND manifest IS NOT NULL AND jsonb_typeof(manifest) = 'array')
    );
ALTER TABLE knowledge.import_approvals
    ADD CONSTRAINT knowledge_approval_consumed_run FOREIGN KEY (organization_id, consumed_run_id, id)
        REFERENCES knowledge.document_sync_runs(organization_id, id, approval_id);

ALTER TABLE knowledge.document_versions
    ADD COLUMN source_repository text,
    ADD COLUMN source_ref text,
    ADD CONSTRAINT knowledge_version_source_snapshot CHECK ((source_repository IS NULL) = (source_ref IS NULL));

CREATE TABLE knowledge.document_sync_items (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    run_id uuid NOT NULL,
    path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 512),
    state text NOT NULL CHECK (state IN ('staged','duplicate','quarantined')),
    version_id uuid,
    error_code text CHECK (error_code ~ '^KH_[A-Z_]{1,60}$'),
    PRIMARY KEY (organization_id, run_id, path),
    CHECK ((state = 'quarantined' AND version_id IS NULL AND error_code IS NOT NULL)
        OR (state <> 'quarantined' AND version_id IS NOT NULL AND error_code IS NULL)),
    FOREIGN KEY (organization_id, run_id) REFERENCES knowledge.document_sync_runs(organization_id, id),
    FOREIGN KEY (organization_id, version_id) REFERENCES knowledge.document_versions(organization_id, id)
);

CREATE TABLE knowledge.outbox_events (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    aggregate_id uuid NOT NULL,
    aggregate_revision integer NOT NULL CHECK (aggregate_revision >= 1),
    event_type text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    correlation_id text NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, aggregate_id, aggregate_revision, event_type)
);

DO $rls$
DECLARE relation regclass;
BEGIN
    FOREACH relation IN ARRAY ARRAY['knowledge.import_authorities'::regclass, 'knowledge.import_approvals'::regclass,
        'knowledge.document_sync_items'::regclass, 'knowledge.outbox_events'::regclass]
    LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', relation);
        EXECUTE format('CREATE POLICY provision_import ON %s TO CURRENT_USER USING (true)', relation);
    END LOOP;
END;
$rls$;
CREATE TRIGGER immutable_sync_item BEFORE UPDATE OR DELETE ON knowledge.document_sync_items
    FOR EACH ROW EXECUTE FUNCTION knowledge.reject_record_change();
CREATE TRIGGER immutable_outbox_event BEFORE UPDATE OR DELETE ON knowledge.outbox_events
    FOR EACH ROW EXECUTE FUNCTION knowledge.reject_record_change();

CREATE FUNCTION knowledge.protect_import_approval() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Import approval records are retained' USING ERRCODE = '55000';
    END IF;
    IF (to_jsonb(NEW) - 'revoked_at' - 'consumed_run_id')
        IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at' - 'consumed_run_id')
        OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
        OR (OLD.consumed_run_id IS NOT NULL AND NEW.consumed_run_id IS DISTINCT FROM OLD.consumed_run_id)
    THEN
        RAISE EXCEPTION 'Import approval identity and transitions are immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;
CREATE TRIGGER immutable_import_approval BEFORE UPDATE OR DELETE ON knowledge.import_approvals
    FOR EACH ROW EXECUTE FUNCTION knowledge.protect_import_approval();

CREATE FUNCTION knowledge.synchronization_source(tenant uuid, source uuid, operation text)
RETURNS SETOF knowledge.sources
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
    SELECT s.*
    FROM knowledge.sources s
    JOIN knowledge.source_grants g ON (g.organization_id, g.source_id) = (s.organization_id, s.id)
    JOIN identity.memberships m ON (m.organization_id, m.subject_id) = (g.organization_id, g.subject_id)
    JOIN identity.subjects a ON a.id = m.subject_id
    WHERE (s.organization_id, s.id) = (tenant, source)
      AND tenant = nullif(current_setting('app.organization_id', true), '')::uuid
      AND g.subject_id = nullif(current_setting('app.subject_id', true), '')::uuid
      AND g.permission = operation AND (operation = 'preview' OR (operation = 'import' AND m.role = 'organization_admin'))
      AND s.enabled AND m.status = 'active' AND a.status = 'active'
      AND g.revoked_at IS NULL AND g.valid_from <= clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until > clock_timestamp())
$function$;

CREATE OR REPLACE FUNCTION knowledge.preview_source(tenant uuid, source uuid)
RETURNS TABLE (id uuid, repository text, authorized_ref text, allowed_prefixes text[],
               credential_alias text, revision bigint, policy_revision bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT s.id, s.repo, s.authorized_ref, s.allowed_prefixes, s.credential_alias, s.revision, s.policy_revision
    FROM knowledge.synchronization_source(tenant, source,
        coalesce(nullif(current_setting('app.knowledge_source_operation', true), ''), 'preview')) s
$function$;

CREATE FUNCTION knowledge.import_approval_valid(
    tenant uuid, approval uuid, source uuid, executor uuid, commit text, digest text, expected_paths jsonb, consumed_run uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
    SELECT EXISTS (
        SELECT FROM knowledge.import_approvals a
        JOIN knowledge.import_authorities g ON (g.organization_id, g.source_id, g.subject_id)
            = (a.organization_id, a.source_id, a.approver_subject_id)
        JOIN identity.memberships m ON (m.organization_id, m.subject_id) = (g.organization_id, g.subject_id)
        JOIN identity.subjects p ON p.id = m.subject_id
        WHERE (a.organization_id, a.id, a.source_id, a.executor_subject_id) = (tenant, approval, source, executor)
          AND a.commit_sha::text = commit AND a.preview_sha256::text = digest AND a.paths = expected_paths
          AND a.consumed_run_id IS NOT DISTINCT FROM consumed_run
          AND a.revoked_at IS NULL AND a.approved_at <= clock_timestamp() AND a.expires_at > clock_timestamp()
          AND g.revoked_at IS NULL AND g.valid_from <= a.approved_at
          AND (g.valid_until IS NULL OR g.valid_until > clock_timestamp())
          AND m.status = 'active' AND p.status = 'active'
    )
$function$;

CREATE FUNCTION knowledge.import_result(run knowledge.document_sync_runs) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $function$
    SELECT jsonb_build_object('id', run.id, 'state', run.state, 'commit_sha', run.commit_sha::text,
        'correlation_id', run.correlation_id, 'imported_count', run.imported_count,
        'duplicate_count', run.duplicate_count, 'error_code', run.error_code)
$function$;

CREATE FUNCTION knowledge.audit_import(run knowledge.document_sync_runs, action text) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $function$
    INSERT INTO audit.knowledge_events (organization_id,id,actor_id,operation,resource_kind,resource_id,correlation_id,changed_fields)
    VALUES (run.organization_id,gen_random_uuid(),run.actor_id,action,'synchronization',run.id,run.correlation_id,ARRAY['state'])
$function$;

CREATE FUNCTION knowledge.check_import(
    tenant uuid, source uuid, approval uuid, key uuid, fingerprint text, commit text, digest text, paths jsonb)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    actor uuid := nullif(current_setting('app.subject_id', true), '')::uuid;
    prior knowledge.document_sync_runs%ROWTYPE;
BEGIN
    IF NOT EXISTS (SELECT FROM knowledge.synchronization_source(tenant, source, 'import')) THEN
        RAISE EXCEPTION 'KH_IMPORT_NOT_GRANTED' USING ERRCODE = 'K0403';
    END IF;
    SELECT * INTO prior FROM knowledge.document_sync_runs r WHERE (r.organization_id, r.idempotency_key) = (tenant, key);
    IF FOUND THEN
        IF prior.actor_id <> actor THEN
            RAISE EXCEPTION 'KH_IMPORT_NOT_GRANTED' USING ERRCODE = 'K0403';
        END IF;
        IF prior.request_sha256::text <> fingerprint OR prior.approval_id IS DISTINCT FROM approval THEN
            RAISE EXCEPTION 'KH_IMPORT_IDEMPOTENCY_CONFLICT' USING ERRCODE = 'K0409';
        END IF;
        RETURN knowledge.import_result(prior);
    END IF;
    IF NOT knowledge.import_approval_valid(tenant, approval, source, actor, commit, digest, paths, NULL) THEN
        RAISE EXCEPTION 'KH_IMPORT_APPROVAL_INVALID' USING ERRCODE = 'K0403';
    END IF;
    RETURN NULL;
END;
$function$;

CREATE FUNCTION knowledge.get_import(tenant uuid, run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT knowledge.import_result(r)
    FROM knowledge.document_sync_runs r
    JOIN LATERAL knowledge.synchronization_source(tenant, r.source_id, 'import') s ON true
    WHERE (r.organization_id, r.id, r.actor_id) = (tenant, run_id, nullif(current_setting('app.subject_id', true), '')::uuid)
      AND r.approval_id IS NOT NULL
$function$;

CREATE FUNCTION knowledge.reserve_import(
    tenant uuid, source uuid, approval uuid, key uuid, fingerprint text, commit text, digest text,
    paths jsonb, expected_revision bigint, expected_policy bigint, canonical text, items jsonb, correlation text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    actor uuid := nullif(current_setting('app.subject_id', true), '')::uuid;
    current_source knowledge.sources%ROWTYPE;
    approval_record knowledge.import_approvals%ROWTYPE;
    run knowledge.document_sync_runs%ROWTYPE;
    previous jsonb;
    projected jsonb;
BEGIN
    -- Serialize retries of the same key even across different sources of this tenant.
    PERFORM pg_advisory_xact_lock(hashtextextended('knowledge.import.key/' || tenant::text || '/' || key::text, 0));
    previous := knowledge.check_import(tenant, source, approval, key, fingerprint, commit, digest, paths);
    IF previous IS NOT NULL THEN
        RETURN jsonb_build_object('result', previous, 'fence', NULL);
    END IF;

    SELECT * INTO current_source FROM knowledge.sources s WHERE (s.organization_id, s.id) = (tenant, source) FOR UPDATE;
    SELECT * INTO approval_record FROM knowledge.import_approvals a
        WHERE (a.organization_id, a.id) = (tenant, approval) FOR UPDATE;
    IF NOT EXISTS (SELECT FROM knowledge.synchronization_source(tenant, source, 'import'))
        OR NOT knowledge.import_approval_valid(tenant, approval, source, actor, commit, digest, paths, NULL)
    THEN
        RAISE EXCEPTION 'KH_IMPORT_APPROVAL_INVALID' USING ERRCODE = 'K0403';
    END IF;
    IF (current_source.revision, current_source.policy_revision) <> (expected_revision, expected_policy) THEN
        RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
    END IF;

    IF jsonb_typeof(items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
    END IF;
    IF jsonb_array_length(items) NOT BETWEEN 1 AND 20
        OR (SELECT jsonb_agg(item->'path' ORDER BY ord) FROM jsonb_array_elements(items) WITH ORDINALITY e(item,ord)) IS DISTINCT FROM paths
        OR (SELECT count(DISTINCT item->>'path') FROM jsonb_array_elements(items) e(item)) <> jsonb_array_length(items)
        OR EXISTS (
            SELECT FROM jsonb_array_elements(items) e(item)
            WHERE jsonb_typeof(item) <> 'object' OR NOT (item ?& ARRAY['path','content_sha256','disposition','error_code'])
              OR item - ARRAY['path','content_sha256','disposition','error_code'] <> '{}'::jsonb
              OR char_length(item->>'path') NOT BETWEEN 1 AND 512
              OR item->>'path' !~* '\.md$'
              OR item->>'path' ~ '(^|/)\.{1,2}(/|$)|(^/|//|/$)|[[:cntrl:]]' OR strpos(item->>'path', chr(92)) > 0
              OR NOT EXISTS (SELECT FROM unnest(current_source.allowed_prefixes) prefix WHERE starts_with(item->>'path', prefix || '/'))
              OR coalesce(item->>'disposition', '') NOT IN ('new','duplicate','quarantined')
              OR (item->>'disposition' <> 'quarantined' AND (coalesce(item->>'content_sha256','') !~ '^[a-f0-9]{64}$'
                  OR item->>'error_code' IS NOT NULL))
              OR (item->>'disposition' = 'quarantined' AND coalesce(item->>'error_code','') !~ '^KH_[A-Z_]{1,60}$')
              OR (item->>'content_sha256' IS NOT NULL AND item->>'content_sha256' !~ '^[a-f0-9]{64}$')
        )
    THEN
        RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
    END IF;
    SELECT jsonb_build_object('organization_id',tenant, 'source_id',source, 'commit_sha',commit,
        'source_revision',expected_revision, 'policy_revision',expected_policy,
        'items',jsonb_agg(item - 'error_code' ORDER BY ord))
    INTO projected FROM jsonb_array_elements(items) WITH ORDINALITY e(item,ord);
    IF encode(sha256(convert_to(canonical,'UTF8')), 'hex') IS DISTINCT FROM digest
        OR canonical::jsonb IS DISTINCT FROM projected
    THEN
        RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
    END IF;

    -- A subsequent approved command can reconcile an expired reservation. GET is read-only.
    FOR run IN
        UPDATE knowledge.document_sync_runs
        SET state = 'failed', error_code = 'KH_IMPORT_LEASE_EXPIRED', finished_at = clock_timestamp()
        WHERE (organization_id, source_id) = (tenant, source) AND state = 'running' AND lease_until <= clock_timestamp()
        RETURNING *
    LOOP
        PERFORM knowledge.audit_import(run, 'synchronization_failed');
    END LOOP;
    IF EXISTS (SELECT FROM knowledge.document_sync_runs r WHERE (r.organization_id,r.source_id) = (tenant,source) AND r.state = 'running') THEN
        RAISE EXCEPTION 'KH_IMPORT_SOURCE_BUSY' USING ERRCODE = 'K0409';
    END IF;

    INSERT INTO knowledge.document_sync_runs (organization_id,id,source_id,actor_id,commit_sha,
        idempotency_key,request_sha256,state,fencing_token,lease_until,correlation_id,
        approval_id,preview_sha256,source_revision,policy_revision,manifest)
    VALUES (tenant,gen_random_uuid(),source,actor,commit,key,fingerprint,'running',gen_random_uuid(),
        clock_timestamp() + interval '120 seconds',correlation,approval,digest,expected_revision,expected_policy,items)
    RETURNING * INTO run;
    UPDATE knowledge.import_approvals SET consumed_run_id = run.id WHERE (organization_id,id) = (tenant,approval);
    PERFORM knowledge.audit_import(run, 'synchronization_reserved');
    RETURN jsonb_build_object('result', knowledge.import_result(run), 'fence', run.fencing_token);
END;
$function$;

CREATE FUNCTION knowledge.complete_import(tenant uuid, run_id uuid, fence uuid, payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    actor uuid := nullif(current_setting('app.subject_id', true), '')::uuid;
    source uuid;
    current_source knowledge.sources%ROWTYPE;
    run knowledge.document_sync_runs%ROWTYPE;
    approval_record knowledge.import_approvals%ROWTYPE;
    item jsonb;
    edition record;
    expected text;
    observed text;
    document uuid;
    version uuid;
    category uuid;
    imports integer := 0;
    duplicates integer := 0;
    quarantined boolean;
BEGIN
    SELECT r.source_id INTO source FROM knowledge.document_sync_runs r
    WHERE (r.organization_id, r.id, r.actor_id) = (tenant, run_id, actor);
    IF NOT FOUND OR tenant IS DISTINCT FROM nullif(current_setting('app.organization_id', true), '')::uuid THEN
        RAISE EXCEPTION 'KH_IMPORT_NOT_FOUND' USING ERRCODE = 'K0404';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('knowledge.import.tenant/' || tenant::text, 0));
    SELECT * INTO current_source FROM knowledge.sources s WHERE (s.organization_id,s.id) = (tenant,source) FOR UPDATE;
    SELECT * INTO run FROM knowledge.document_sync_runs r WHERE (r.organization_id,r.id) = (tenant,run_id) FOR UPDATE;
    IF run.approval_id IS NULL OR run.state <> 'running' OR run.fencing_token IS DISTINCT FROM fence
        OR run.lease_until <= clock_timestamp()
    THEN
        RAISE EXCEPTION 'KH_IMPORT_RESERVATION_EXPIRED' USING ERRCODE = 'K0409';
    END IF;

    SELECT * INTO approval_record FROM knowledge.import_approvals a
    WHERE (a.organization_id,a.id) = (tenant,run.approval_id) FOR UPDATE;
    PERFORM 1 FROM knowledge.import_authorities a
        WHERE (a.organization_id,a.source_id,a.subject_id) = (tenant,source,approval_record.approver_subject_id) FOR SHARE;
    PERFORM 1 FROM identity.memberships m JOIN identity.subjects s ON s.id = m.subject_id
        WHERE m.organization_id = tenant AND m.subject_id IN (actor, approval_record.approver_subject_id)
        ORDER BY m.subject_id FOR SHARE OF m, s;
    IF NOT EXISTS (SELECT FROM knowledge.synchronization_source(tenant, source, 'import'))
        OR NOT knowledge.import_approval_valid(tenant, run.approval_id, source, actor, run.commit_sha::text,
            run.preview_sha256::text, approval_record.paths, run_id)
    THEN
        RAISE EXCEPTION 'KH_IMPORT_APPROVAL_INVALID' USING ERRCODE = 'K0403';
    END IF;
    IF (current_source.revision,current_source.policy_revision) <> (run.source_revision,run.policy_revision) THEN
        RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
    END IF;

    SELECT EXISTS (SELECT FROM jsonb_array_elements(run.manifest) e(m) WHERE m->>'disposition' = 'quarantined') INTO quarantined;
    IF quarantined THEN
        -- Only the authorized path and a bounded diagnostic enter quarantine.
        INSERT INTO knowledge.document_sync_items (organization_id,run_id,path,state,error_code)
        SELECT tenant,run_id,m->>'path','quarantined',m->>'error_code' FROM jsonb_array_elements(run.manifest) e(m)
        WHERE m->>'disposition' = 'quarantined';
    ELSE
        IF jsonb_typeof(payload) IS DISTINCT FROM 'array' OR jsonb_array_length(payload) <> jsonb_array_length(run.manifest)
            OR (SELECT count(DISTINCT entry->>'path') FROM jsonb_array_elements(payload) e(entry)) <> jsonb_array_length(payload)
        THEN
            RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
        END IF;
        PERFORM set_config('app.knowledge_source_operation', 'import', true);
        FOR item IN SELECT e.entry FROM jsonb_array_elements(run.manifest) e(entry)
        LOOP
            SELECT * INTO edition FROM jsonb_to_recordset(payload) f(path text, content_sha256 text, blob_sha text,
                markdown text, editor_key text, title text, owner_id uuid, category text, label text, locale text,
                classification text, risk text)
            WHERE f.path = item->>'path';
            IF NOT FOUND OR edition.content_sha256 IS DISTINCT FROM item->>'content_sha256' THEN
                RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
            END IF;
            expected := item->>'disposition';
            IF expected = 'new' THEN
                PERFORM 1 FROM identity.memberships m JOIN identity.subjects s ON s.id = m.subject_id
                    WHERE (m.organization_id,m.subject_id) = (tenant,edition.owner_id) FOR SHARE OF m, s;
                SELECT c.id INTO category FROM knowledge.categories c
                    WHERE (c.organization_id,c.slug) = (tenant,edition.category) FOR SHARE;
                SELECT d.id INTO document FROM knowledge.documents d
                    WHERE (d.organization_id,d.editorial_key) = (tenant,edition.editor_key) FOR UPDATE;
            END IF;
            observed := knowledge.preview_edition(tenant, source, run.commit_sha::text, edition.path, edition.content_sha256,
                edition.editor_key, edition.owner_id, edition.category, edition.label, edition.locale, edition.classification);
            IF observed IS DISTINCT FROM expected THEN
                RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
            END IF;

            IF expected = 'duplicate' THEN
                SELECT v.id INTO version FROM knowledge.document_versions v
                WHERE (v.organization_id,v.source_id,v.commit_sha,v.path,v.sha256)
                    = (tenant,source,run.commit_sha,edition.path,edition.content_sha256::char(64));
                IF NOT FOUND THEN
                    SELECT v.id INTO version FROM knowledge.documents d JOIN knowledge.document_versions v
                        ON (v.organization_id,v.document_id) = (d.organization_id,d.id)
                    WHERE (d.organization_id,d.editorial_key,v.language,v.version_label,v.sha256)
                        = (tenant,edition.editor_key,edition.locale,edition.label,edition.content_sha256::char(64));
                END IF;
                IF version IS NULL THEN
                    RAISE EXCEPTION 'KH_IMPORT_PREVIEW_CHANGED' USING ERRCODE = 'K0409';
                END IF;
                duplicates := duplicates + 1;
            ELSE
                IF document IS NULL THEN
                    INSERT INTO knowledge.documents (organization_id,id,editorial_key,category_id,owner_subject_id,classification)
                    VALUES (tenant,gen_random_uuid(),edition.editor_key,category,edition.owner_id,edition.classification::knowledge.classification)
                    RETURNING id INTO document;
                END IF;
                INSERT INTO knowledge.document_versions (organization_id,id,document_id,version_label,title,language,classification,
                    risk,source_id,path,commit_sha,blob_sha,sha256,markdown_snapshot,sync_run_id,source_repository,source_ref)
                VALUES (tenant,gen_random_uuid(),document,edition.label,edition.title,edition.locale,
                    edition.classification::knowledge.classification,edition.risk,source,edition.path,run.commit_sha,
                    edition.blob_sha,edition.content_sha256,edition.markdown,run_id,current_source.repo,current_source.authorized_ref)
                RETURNING id INTO version;
                INSERT INTO audit.knowledge_events (organization_id,id,actor_id,operation,resource_kind,resource_id,correlation_id,changed_fields)
                VALUES (tenant,gen_random_uuid(),actor,'snapshot_imported','document_version',version,run.correlation_id,ARRAY['snapshot']);
                INSERT INTO knowledge.outbox_events (organization_id,id,aggregate_id,aggregate_revision,event_type,correlation_id,payload)
                VALUES (tenant,gen_random_uuid(),version,1,'document_version_staged',run.correlation_id,
                    jsonb_build_object('document_id',document,'version_id',version,'run_id',run_id));
                imports := imports + 1;
            END IF;
            INSERT INTO knowledge.document_sync_items (organization_id,run_id,path,state,version_id)
            VALUES (tenant,run_id,edition.path,CASE WHEN expected = 'duplicate' THEN 'duplicate' ELSE 'staged' END,version);
        END LOOP;
    END IF;
    IF NOT EXISTS (SELECT FROM knowledge.synchronization_source(tenant, source, 'import'))
        OR NOT knowledge.import_approval_valid(tenant, run.approval_id, source, actor, run.commit_sha::text,
            run.preview_sha256::text, approval_record.paths, run_id)
    THEN
        RAISE EXCEPTION 'KH_IMPORT_APPROVAL_INVALID' USING ERRCODE = 'K0403';
    END IF;
    UPDATE knowledge.document_sync_runs r
    SET state = CASE WHEN quarantined THEN 'failed' ELSE 'succeeded' END,
        error_code = CASE WHEN quarantined THEN 'KH_IMPORT_QUARANTINED' END,
        imported_count = imports, duplicate_count = duplicates, finished_at = clock_timestamp()
    WHERE (r.organization_id,r.id,r.fencing_token) = (tenant,run_id,fence) AND r.lease_until > clock_timestamp()
    RETURNING * INTO run;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'KH_IMPORT_RESERVATION_EXPIRED' USING ERRCODE = 'K0409';
    END IF;
    PERFORM knowledge.audit_import(run, CASE WHEN quarantined THEN 'synchronization_failed' ELSE 'synchronization_succeeded' END);
    RETURN knowledge.import_result(run);
END;
$function$;

CREATE FUNCTION knowledge.fail_import(tenant uuid, run_id uuid, fence uuid, failure text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE run knowledge.document_sync_runs%ROWTYPE;
BEGIN
    IF failure NOT IN ('KH_IMPORT_PREVIEW_CHANGED','KH_IMPORT_APPROVAL_INVALID','KH_IMPORT_RESERVATION_EXPIRED',
        'KH_IMPORT_EDITION_CONFLICT','KH_IMPORT_UNAVAILABLE','KH_IMPORT_INTERRUPTED') THEN
        RETURN false;
    END IF;
    UPDATE knowledge.document_sync_runs r
    SET state = 'failed', error_code = failure, finished_at = clock_timestamp()
    WHERE (r.organization_id,r.id,r.fencing_token) = (tenant,run_id,fence)
        AND tenant = nullif(current_setting('app.organization_id', true), '')::uuid
        AND r.actor_id = nullif(current_setting('app.subject_id', true), '')::uuid
        AND r.state = 'running' AND r.approval_id IS NOT NULL
    RETURNING * INTO run;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM knowledge.audit_import(run, 'synchronization_failed');
    RETURN true;
END;
$function$;

REVOKE EXECUTE ON FUNCTION knowledge.protect_import_approval() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.synchronization_source(uuid,uuid,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.import_approval_valid(uuid,uuid,uuid,uuid,text,text,jsonb,uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.import_result(knowledge.document_sync_runs) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.audit_import(knowledge.document_sync_runs,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.check_import(uuid,uuid,uuid,uuid,text,text,text,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.get_import(uuid,uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.reserve_import(uuid,uuid,uuid,uuid,text,text,text,jsonb,bigint,bigint,text,jsonb,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.complete_import(uuid,uuid,uuid,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.fail_import(uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION knowledge.check_import(uuid,uuid,uuid,uuid,text,text,text,jsonb) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.get_import(uuid,uuid) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.reserve_import(uuid,uuid,uuid,uuid,text,text,text,jsonb,bigint,bigint,text,jsonb,text) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.complete_import(uuid,uuid,uuid,jsonb) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.fail_import(uuid,uuid,uuid,text) TO aip_i1_app;
