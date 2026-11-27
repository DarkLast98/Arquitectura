ALTER TABLE knowledge.sources
    ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision >= 1),
    ADD COLUMN policy_revision bigint NOT NULL DEFAULT 1 CHECK (policy_revision >= 1);

CREATE TABLE knowledge.source_grants (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    source_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    permission text NOT NULL CHECK (permission IN ('preview', 'import')),
    valid_from timestamptz NOT NULL DEFAULT now(),
    valid_until timestamptz CHECK (valid_until > valid_from),
    revoked_at timestamptz,
    PRIMARY KEY (organization_id, source_id, subject_id, permission),
    FOREIGN KEY (organization_id, source_id) REFERENCES knowledge.sources(organization_id, id),
    FOREIGN KEY (organization_id, subject_id) REFERENCES identity.memberships(organization_id, subject_id)
);
ALTER TABLE knowledge.source_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.source_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY provision_source_grants ON knowledge.source_grants TO CURRENT_USER USING (true);

CREATE FUNCTION knowledge.bump_source_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
    IF (NEW.repo, NEW.authorized_ref, NEW.allowed_prefixes, NEW.credential_alias, NEW.enabled, NEW.classification)
        IS DISTINCT FROM
       (OLD.repo, OLD.authorized_ref, OLD.allowed_prefixes, OLD.credential_alias, OLD.enabled, OLD.classification)
    THEN
        NEW.revision := OLD.revision + 1;
    ELSE
        NEW.revision := OLD.revision;
    END IF;
    RETURN NEW;
END;
$function$;
CREATE TRIGGER source_revision BEFORE UPDATE ON knowledge.sources
    FOR EACH ROW EXECUTE FUNCTION knowledge.bump_source_revision();

CREATE FUNCTION knowledge.bump_source_policy_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW.organization_id, NEW.source_id, NEW.subject_id, NEW.permission)
        IS DISTINCT FROM (OLD.organization_id, OLD.source_id, OLD.subject_id, OLD.permission)
    THEN
        RAISE EXCEPTION 'Change grants by revocation and provision';
    END IF;
    IF TG_OP = 'DELETE' THEN
        UPDATE knowledge.sources SET policy_revision = policy_revision + 1
        WHERE (organization_id, id) = (OLD.organization_id, OLD.source_id);
    ELSE
        UPDATE knowledge.sources SET policy_revision = policy_revision + 1
        WHERE (organization_id, id) = (NEW.organization_id, NEW.source_id);
    END IF;
    RETURN NULL;
END;
$function$;
CREATE TRIGGER source_policy_revision AFTER INSERT OR UPDATE OR DELETE ON knowledge.source_grants
    FOR EACH ROW EXECUTE FUNCTION knowledge.bump_source_policy_revision();
REVOKE EXECUTE ON FUNCTION knowledge.bump_source_revision() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.bump_source_policy_revision() FROM PUBLIC;

CREATE FUNCTION knowledge.preview_source(tenant uuid, source uuid)
RETURNS TABLE (id uuid, repository text, authorized_ref text, allowed_prefixes text[],
               credential_alias text, revision bigint, policy_revision bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT s.id, s.repo, s.authorized_ref, s.allowed_prefixes, s.credential_alias, s.revision, s.policy_revision
    FROM knowledge.sources s
    JOIN knowledge.source_grants g ON (g.organization_id, g.source_id) = (s.organization_id, s.id)
    JOIN identity.memberships m ON (m.organization_id, m.subject_id) = (g.organization_id, g.subject_id)
    JOIN identity.subjects a ON a.id = m.subject_id
    WHERE (s.organization_id, s.id) = (tenant, source)
      AND tenant = nullif(current_setting('app.organization_id', true), '')::uuid
      AND g.subject_id = nullif(current_setting('app.subject_id', true), '')::uuid
      AND g.permission = 'preview' AND s.enabled AND m.status = 'active' AND a.status = 'active'
      AND g.revoked_at IS NULL AND g.valid_from <= statement_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until > statement_timestamp())
$function$;

CREATE FUNCTION knowledge.preview_edition(
    tenant uuid, source uuid, ref_commit text, source_path text, content_hash text, editor_key text,
    owner_id uuid, category_slug text, label text, locale text, edition_classification text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT CASE
        WHEN EXISTS (
            SELECT FROM knowledge.document_versions v
            WHERE (v.organization_id, v.source_id, v.commit_sha, v.path, v.sha256)
                  = (tenant, source, ref_commit::char(40), source_path, content_hash::char(64))
        ) THEN 'duplicate'
        WHEN NOT EXISTS (
            SELECT FROM identity.memberships m JOIN identity.subjects s ON s.id = m.subject_id
            WHERE (m.organization_id, m.subject_id) = (tenant, owner_id) AND m.status = 'active' AND s.status = 'active'
        ) THEN 'KH_OWNER_UNRESOLVED'
        WHEN NOT EXISTS (
            SELECT FROM knowledge.categories c WHERE (c.organization_id, c.slug) = (tenant, category_slug)
        ) THEN 'KH_CATEGORY_UNRESOLVED'
        WHEN EXISTS (
            SELECT FROM knowledge.documents d JOIN knowledge.categories c
                ON (c.organization_id, c.id) = (d.organization_id, d.category_id)
            WHERE (d.organization_id, d.editorial_key) = (tenant, editor_key)
              AND (d.owner_subject_id <> owner_id OR c.slug <> category_slug OR d.classification::text <> edition_classification)
        ) THEN 'KH_DOCUMENT_METADATA_CONFLICT'
        ELSE COALESCE((
            SELECT CASE WHEN v.sha256 = content_hash::char(64) THEN 'duplicate' ELSE 'KH_VERSION_CONFLICT' END
            FROM knowledge.documents d JOIN knowledge.document_versions v
                ON (v.organization_id, v.document_id) = (d.organization_id, d.id)
            WHERE (d.organization_id, d.editorial_key, v.language, v.version_label) = (tenant, editor_key, locale, label)
        ), 'new')
    END
    WHERE EXISTS (
        SELECT FROM knowledge.preview_source(tenant, source) s
        WHERE EXISTS (SELECT FROM unnest(s.allowed_prefixes) prefix WHERE starts_with(source_path, prefix || '/'))
    )
$function$;
REVOKE EXECUTE ON FUNCTION knowledge.preview_source(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.preview_edition(uuid, uuid, text, text, text, text, uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION knowledge.preview_source(uuid, uuid) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.preview_edition(uuid, uuid, text, text, text, text, uuid, text, text, text, text) TO aip_i1_app;
