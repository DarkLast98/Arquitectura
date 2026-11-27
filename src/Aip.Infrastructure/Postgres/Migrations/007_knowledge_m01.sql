CREATE SCHEMA knowledge;
REVOKE ALL ON SCHEMA knowledge FROM PUBLIC;
CREATE TYPE knowledge.classification AS ENUM ('internal', 'confidential', 'restricted');

CREATE TABLE knowledge.sources (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    repo text NOT NULL,
    authorized_ref text NOT NULL,
    allowed_prefixes text[] NOT NULL CHECK (cardinality(allowed_prefixes) > 0),
    classification knowledge.classification NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    credential_alias text,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, repo, authorized_ref)
);

CREATE TABLE knowledge.categories (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    parent_id uuid CHECK (parent_id <> id),
    slug text NOT NULL,
    labels jsonb NOT NULL,
    sort_order integer NOT NULL DEFAULT 0,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, slug),
    FOREIGN KEY (organization_id, parent_id) REFERENCES knowledge.categories(organization_id, id)
);

CREATE TABLE knowledge.documents (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    editorial_key text NOT NULL CHECK (btrim(editorial_key) <> ''),
    category_id uuid NOT NULL,
    owner_subject_id uuid NOT NULL,
    classification knowledge.classification NOT NULL,
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, editorial_key),
    FOREIGN KEY (organization_id, category_id) REFERENCES knowledge.categories(organization_id, id),
    FOREIGN KEY (organization_id, owner_subject_id) REFERENCES identity.memberships(organization_id, subject_id)
);
CREATE INDEX knowledge_documents_category ON knowledge.documents(organization_id, category_id);

CREATE TABLE knowledge.document_sync_runs (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    source_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    commit_sha char(40) NOT NULL CHECK (commit_sha ~ '^[a-f0-9]{40}$'),
    idempotency_key uuid NOT NULL,
    request_sha256 char(64) NOT NULL CHECK (request_sha256 ~ '^[a-f0-9]{64}$'),
    state text NOT NULL CHECK (state IN ('running', 'succeeded', 'failed')),
    fencing_token uuid NOT NULL,
    lease_until timestamptz NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    correlation_id text NOT NULL,
    error_code text,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, idempotency_key),
    UNIQUE (organization_id, id, source_id, commit_sha),
    FOREIGN KEY (organization_id, source_id) REFERENCES knowledge.sources(organization_id, id),
    FOREIGN KEY (organization_id, actor_id) REFERENCES identity.memberships(organization_id, subject_id)
);
CREATE UNIQUE INDEX knowledge_one_sync_per_source
    ON knowledge.document_sync_runs(organization_id, source_id) WHERE state = 'running';

CREATE TABLE knowledge.document_versions (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_label text NOT NULL CHECK (btrim(version_label) <> '' AND char_length(version_label) <= 128),
    title text NOT NULL CHECK (btrim(title) <> ''),
    language text NOT NULL CHECK (language IN ('es-CO','en-US')),
    classification knowledge.classification NOT NULL,
    risk text NOT NULL CHECK (risk IN ('D0','D1','D2','D3','D4')),
    source_id uuid NOT NULL,
    path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 512 AND path !~ '(^|/)\.{1,2}(/|$)|(^/|//|/$)|[[:cntrl:]]' AND strpos(path, chr(92)) = 0),
    commit_sha char(40) NOT NULL CHECK (commit_sha ~ '^[a-f0-9]{40}$'),
    blob_sha char(40) NOT NULL CHECK (blob_sha ~ '^[a-f0-9]{40}$'),
    sha256 char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    markdown_snapshot text NOT NULL CHECK (octet_length(convert_to(markdown_snapshot, 'UTF8')) <= 262144),
    search_text tsvector GENERATED ALWAYS AS
        (to_tsvector('pg_catalog.simple', title || ' ' || markdown_snapshot)) STORED,
    imported_at timestamptz NOT NULL DEFAULT now(),
    sync_run_id uuid NOT NULL,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, id, document_id),
    UNIQUE (organization_id, id, document_id, language),
    UNIQUE (organization_id, document_id, language, version_label),
    UNIQUE (organization_id, source_id, commit_sha, path, sha256),
    CHECK (sha256 = encode(sha256(convert_to(markdown_snapshot, 'UTF8')), 'hex')),
    FOREIGN KEY (organization_id, document_id) REFERENCES knowledge.documents(organization_id, id),
    FOREIGN KEY (organization_id, source_id) REFERENCES knowledge.sources(organization_id, id),
    FOREIGN KEY (organization_id, sync_run_id, source_id, commit_sha)
        REFERENCES knowledge.document_sync_runs(organization_id, id, source_id, commit_sha)
);
CREATE INDEX knowledge_version_lookup ON knowledge.document_versions(organization_id, document_id, imported_at DESC);
CREATE INDEX knowledge_version_search ON knowledge.document_versions USING gin(search_text);

CREATE TABLE knowledge.document_access_policies (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_id uuid,
    subject_id uuid NOT NULL,
    permission text NOT NULL CHECK (permission IN ('read','review','approve','publish','revoke')),
    audience text NOT NULL CHECK (audience = 'internal'),
    classification knowledge.classification NOT NULL DEFAULT 'internal',
    valid_from timestamptz NOT NULL DEFAULT now(),
    valid_until timestamptz CHECK (valid_until > valid_from),
    revoked_at timestamptz,
    PRIMARY KEY (organization_id, id),
    CHECK (classification <> 'restricted' OR version_id IS NOT NULL),
    FOREIGN KEY (organization_id, subject_id) REFERENCES identity.memberships(organization_id, subject_id),
    FOREIGN KEY (organization_id, document_id) REFERENCES knowledge.documents(organization_id, id),
    FOREIGN KEY (organization_id, version_id, document_id)
        REFERENCES knowledge.document_versions(organization_id, id, document_id)
);
CREATE INDEX knowledge_acl_lookup ON knowledge.document_access_policies
    (organization_id, document_id, subject_id, version_id) WHERE revoked_at IS NULL;

CREATE TABLE knowledge.governance_authorities (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    subject_id uuid NOT NULL,
    risk text NOT NULL CHECK (risk IN ('D0','D1','D2','D3','D4')),
    valid_from timestamptz NOT NULL DEFAULT now(),
    valid_until timestamptz CHECK (valid_until > valid_from),
    revoked_at timestamptz,
    evidence_ref text NOT NULL CHECK (btrim(evidence_ref) <> ''),
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, id, subject_id),
    FOREIGN KEY (organization_id, subject_id) REFERENCES identity.memberships(organization_id, subject_id)
);

CREATE TABLE knowledge.document_reviews (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    version_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    verdict text NOT NULL CHECK (verdict IN ('accepted','rejected')),
    evidence_ref text NOT NULL CHECK (btrim(evidence_ref) <> ''),
    occurred_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, id, version_id),
    FOREIGN KEY (organization_id, version_id) REFERENCES knowledge.document_versions(organization_id, id),
    FOREIGN KEY (organization_id, actor_id) REFERENCES identity.memberships(organization_id, subject_id)
);

CREATE TABLE knowledge.document_approvals (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    version_id uuid NOT NULL,
    review_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    evidence_ref text NOT NULL CHECK (btrim(evidence_ref) <> ''),
    occurred_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    revoked_by uuid,
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, id, version_id),
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
    FOREIGN KEY (organization_id, review_id, version_id) REFERENCES knowledge.document_reviews(organization_id, id, version_id),
    FOREIGN KEY (organization_id, authority_id, actor_id)
        REFERENCES knowledge.governance_authorities(organization_id, id, subject_id),
    FOREIGN KEY (organization_id, revoked_by) REFERENCES identity.memberships(organization_id, subject_id)
);
CREATE UNIQUE INDEX knowledge_current_approval ON knowledge.document_approvals(organization_id, version_id)
    WHERE revoked_at IS NULL;

CREATE TABLE knowledge.document_publications (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_id uuid NOT NULL,
    approval_id uuid NOT NULL,
    language text NOT NULL,
    audience text NOT NULL CHECK (audience = 'internal'),
    actor_id uuid NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    revoked_by uuid,
    superseded_at timestamptz,
    PRIMARY KEY (organization_id, id),
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
    FOREIGN KEY (organization_id, version_id, document_id, language)
        REFERENCES knowledge.document_versions(organization_id, id, document_id, language),
    FOREIGN KEY (organization_id, approval_id, version_id)
        REFERENCES knowledge.document_approvals(organization_id, id, version_id),
    FOREIGN KEY (organization_id, actor_id) REFERENCES identity.memberships(organization_id, subject_id),
    FOREIGN KEY (organization_id, revoked_by) REFERENCES identity.memberships(organization_id, subject_id)
);
CREATE UNIQUE INDEX knowledge_current_publication
    ON knowledge.document_publications(organization_id, document_id, language, audience)
    WHERE revoked_at IS NULL AND superseded_at IS NULL;
CREATE INDEX knowledge_version_publication ON knowledge.document_publications(organization_id, version_id);

CREATE TABLE knowledge.collections (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    slug text NOT NULL,
    labels jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, slug)
);

CREATE TABLE knowledge.collection_documents (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    collection_id uuid NOT NULL,
    document_id uuid NOT NULL,
    PRIMARY KEY (organization_id, collection_id, document_id),
    FOREIGN KEY (organization_id, collection_id) REFERENCES knowledge.collections(organization_id, id),
    FOREIGN KEY (organization_id, document_id) REFERENCES knowledge.documents(organization_id, id)
);
CREATE INDEX knowledge_document_collections ON knowledge.collection_documents(organization_id, document_id);

CREATE TABLE audit.knowledge_events (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    actor_id uuid NOT NULL,
    operation text NOT NULL,
    resource_kind text NOT NULL,
    resource_id uuid NOT NULL,
    correlation_id text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    changed_fields text[] NOT NULL,
    PRIMARY KEY (organization_id, id),
    FOREIGN KEY (organization_id, actor_id) REFERENCES identity.memberships(organization_id, subject_id)
);
CREATE INDEX knowledge_audit_time ON audit.knowledge_events(organization_id, occurred_at DESC, id DESC);

CREATE FUNCTION knowledge.reject_record_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $function$
BEGIN
    RAISE EXCEPTION 'Immutable Knowledge record' USING ERRCODE = '55000';
END;
$function$;
CREATE TRIGGER immutable_snapshot BEFORE UPDATE OR DELETE ON knowledge.document_versions
    FOR EACH ROW EXECUTE FUNCTION knowledge.reject_record_change();
CREATE TRIGGER immutable_review BEFORE UPDATE OR DELETE ON knowledge.document_reviews
    FOR EACH ROW EXECUTE FUNCTION knowledge.reject_record_change();
CREATE TRIGGER immutable_knowledge_audit BEFORE UPDATE OR DELETE ON audit.knowledge_events
    FOR EACH ROW EXECUTE FUNCTION knowledge.reject_record_change();

DO $rls$
DECLARE
    relation regclass;
BEGIN
    FOR relation IN
        SELECT oid::regclass FROM pg_class
        WHERE relkind = 'r' AND (relnamespace = 'knowledge'::regnamespace OR oid = 'audit.knowledge_events'::regclass)
    LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', relation);
        EXECUTE format('CREATE POLICY provision_knowledge ON %s TO CURRENT_USER USING (true)', relation);
    END LOOP;
END;
$rls$;

-- The owner can read the governance tables. The app can only obtain metadata
-- for a version whose actor, tenant, ACL and publication pass this predicate.
CREATE FUNCTION knowledge.authorized_version(tenant uuid, version uuid)
RETURNS TABLE (category_id uuid, repository text, revision integer, classification knowledge.classification,
               status text, collection_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    WITH context AS (
        SELECT nullif(current_setting('app.subject_id', true), '')::uuid AS actor,
               coalesce(nullif(current_setting('app.knowledge_view', true), ''), 'published') AS view
        WHERE tenant = nullif(current_setting('app.organization_id', true), '')::uuid
    ), member AS (
        SELECT context.* FROM context
        JOIN identity.memberships m ON m.organization_id = tenant AND m.subject_id = context.actor
        JOIN identity.subjects s ON s.id = m.subject_id
        WHERE m.status = 'active' AND s.status = 'active'
    ), valid_approvals AS (
        SELECT a.id, a.occurred_at, a.revoked_at
        FROM knowledge.document_approvals a
        JOIN knowledge.document_versions v ON (v.organization_id, v.id) = (tenant, version)
        JOIN knowledge.documents d ON (d.organization_id, d.id) = (tenant, v.document_id)
        JOIN knowledge.document_sync_runs run ON (run.organization_id, run.id) = (tenant, v.sync_run_id)
        JOIN knowledge.document_reviews r ON (r.organization_id, r.id) = (tenant, a.review_id)
        JOIN knowledge.governance_authorities g ON (g.organization_id, g.id) = (tenant, a.authority_id)
        WHERE (a.organization_id, a.version_id) = (tenant, version)
          AND r.verdict = 'accepted' AND r.actor_id <> a.actor_id AND r.occurred_at <= a.occurred_at
          AND g.risk = v.risk
          AND CASE WHEN g.risk IN ('D3','D4') THEN a.actor_id <> run.actor_id ELSE a.actor_id = d.owner_subject_id END
          AND g.valid_from <= a.occurred_at AND (g.valid_until IS NULL OR g.valid_until > a.occurred_at)
          AND (g.revoked_at IS NULL OR g.revoked_at > a.occurred_at)
          AND a.occurred_at <= statement_timestamp()
    )
    SELECT d.category_id, s.repo, d.revision, effective.classification,
           CASE WHEN publication.current THEN 'published'
                WHEN publication.superseded THEN 'superseded'
                WHEN approval.active THEN 'approved'
                WHEN EXISTS (
                    SELECT FROM knowledge.document_reviews r
                    WHERE (r.organization_id, r.version_id) = (tenant, v.id)
                ) THEN 'in_review'
                ELSE 'draft' END,
           ARRAY(SELECT c.collection_id FROM knowledge.collection_documents c
                 WHERE (c.organization_id, c.document_id) = (tenant, d.id))
    FROM member m
    JOIN knowledge.document_versions v ON (v.organization_id, v.id) = (tenant, version)
    JOIN knowledge.documents d ON (d.organization_id, d.id) = (tenant, v.document_id)
    JOIN knowledge.sources s ON (s.organization_id, s.id) = (tenant, v.source_id) AND s.enabled
    CROSS JOIN LATERAL (
        SELECT bool_or(a.permission = 'read') AS can_read,
               bool_or(a.permission = 'read' AND a.version_id IS NOT NULL) AS read_exact,
               bool_or(a.permission <> 'read') AS can_manage,
               bool_or(a.permission <> 'read' AND a.version_id IS NOT NULL) AS manage_exact,
               max(a.classification) AS classification
        FROM knowledge.document_access_policies a
        WHERE (a.organization_id, a.document_id, a.subject_id) = (tenant, d.id, m.actor)
          AND (a.version_id IS NULL OR a.version_id = v.id)
          AND a.audience = 'internal' AND a.revoked_at IS NULL
          AND a.valid_from <= statement_timestamp()
          AND (a.valid_until IS NULL OR a.valid_until > statement_timestamp())
    ) permissions
    CROSS JOIN LATERAL (
        SELECT greatest(s.classification, d.classification, v.classification, permissions.classification) AS classification
    ) effective
    CROSS JOIN LATERAL (
        SELECT bool_or(a.revoked_at IS NULL) AS active,
               bool_or(a.revoked_at IS NOT NULL) AS revoked
        FROM valid_approvals a
    ) approval
    CROSS JOIN LATERAL (
        SELECT bool_or(p.revoked_at IS NULL AND p.superseded_at IS NULL AND a.revoked_at IS NULL) AS current,
               bool_or(p.revoked_at IS NULL AND p.superseded_at IS NOT NULL AND a.revoked_at IS NULL) AS superseded,
               bool_or(p.revoked_at IS NOT NULL) AS revoked
        FROM knowledge.document_publications p
        JOIN valid_approvals a ON a.id = p.approval_id
        WHERE (p.organization_id, p.version_id, p.audience) = (tenant, v.id, 'internal')
          AND a.occurred_at <= p.published_at AND p.published_at <= statement_timestamp()
    ) publication
    WHERE permissions.can_read AND (effective.classification <> 'restricted' OR permissions.read_exact)
      AND (
          (m.view = 'published' AND publication.current)
          OR (m.view = 'management' AND permissions.can_manage
              AND (effective.classification <> 'restricted' OR permissions.manage_exact)
              AND (publication.current OR NOT (coalesce(publication.revoked, false) OR coalesce(approval.revoked, false))))
      )
$function$;
REVOKE EXECUTE ON FUNCTION knowledge.authorized_version(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.reject_record_change() FROM PUBLIC;
GRANT USAGE ON SCHEMA knowledge TO aip_i1_app;
GRANT SELECT ON knowledge.document_versions TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.authorized_version(uuid, uuid) TO aip_i1_app;
CREATE POLICY read_knowledge_version ON knowledge.document_versions
    FOR SELECT TO aip_i1_app
    USING (EXISTS (SELECT FROM knowledge.authorized_version(organization_id, id)));
