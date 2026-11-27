ALTER TABLE knowledge.governance_authorities
    ADD COLUMN designation text CHECK (
        (risk IN ('D0','D1','D2') AND designation = 'owner')
        OR (risk = 'D3' AND designation = 'architecture') OR (risk = 'D4' AND designation = 'founder')
    );
ALTER TABLE knowledge.document_approvals ADD COLUMN revocation_reason text
    CHECK (revocation_reason IS NULL OR (revoked_at IS NOT NULL AND char_length(btrim(revocation_reason)) BETWEEN 1 AND 512));
ALTER TABLE knowledge.document_publications ADD COLUMN revocation_reason text
    CHECK (revocation_reason IS NULL OR (revoked_at IS NOT NULL AND char_length(btrim(revocation_reason)) BETWEEN 1 AND 512));

CREATE TABLE knowledge.governance_evidence (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    version_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('review','approve')),
    evidence_ref text NOT NULL CHECK (char_length(btrim(evidence_ref)) BETWEEN 1 AND 512),
    verified_at timestamptz NOT NULL DEFAULT now(),
    valid_until timestamptz CHECK (valid_until > verified_at),
    revoked_at timestamptz,
    PRIMARY KEY (organization_id,version_id,subject_id,purpose,evidence_ref),
    FOREIGN KEY (organization_id,version_id) REFERENCES knowledge.document_versions(organization_id,id),
    FOREIGN KEY (organization_id,subject_id) REFERENCES identity.memberships(organization_id,subject_id)
);
ALTER TABLE knowledge.governance_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.governance_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY provision_governance_evidence ON knowledge.governance_evidence TO CURRENT_USER USING (true);

CREATE TABLE knowledge.audit_grants (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    subject_id uuid NOT NULL,
    evidence_ref text NOT NULL CHECK (char_length(btrim(evidence_ref)) BETWEEN 1 AND 512),
    valid_from timestamptz NOT NULL DEFAULT now(),
    valid_until timestamptz CHECK (valid_until > valid_from),
    revoked_at timestamptz,
    PRIMARY KEY (organization_id,subject_id),
    FOREIGN KEY (organization_id,subject_id) REFERENCES identity.memberships(organization_id,subject_id)
);
ALTER TABLE knowledge.audit_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.audit_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY provision_audit_grants ON knowledge.audit_grants TO CURRENT_USER USING (true);

CREATE FUNCTION knowledge.protect_governance_fact() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    previous jsonb;
    current_row jsonb;
    revocation_fields text[] := ARRAY['revoked_at','revoked_by','revocation_reason'];
    mutable_fields text[] := revocation_fields || ARRAY['superseded_at'];
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Immutable Knowledge record' USING ERRCODE = '55000';
    END IF;
    previous := to_jsonb(OLD);
    current_row := to_jsonb(NEW);
    IF previous - mutable_fields IS DISTINCT FROM current_row - mutable_fields
        OR (previous->>'revoked_at' IS NOT NULL
            AND previous - 'superseded_at' IS DISTINCT FROM current_row - 'superseded_at')
        OR (previous->>'superseded_at' IS NOT NULL AND previous->>'superseded_at' IS DISTINCT FROM current_row->>'superseded_at')
    THEN
        RAISE EXCEPTION 'Immutable Knowledge record' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;
CREATE TRIGGER protect_document_approval BEFORE UPDATE OR DELETE ON knowledge.document_approvals
    FOR EACH ROW EXECUTE FUNCTION knowledge.protect_governance_fact();
CREATE TRIGGER protect_document_publication BEFORE UPDATE OR DELETE ON knowledge.document_publications
    FOR EACH ROW EXECUTE FUNCTION knowledge.protect_governance_fact();

CREATE FUNCTION knowledge.valid_document_approvals(tenant uuid, version uuid)
RETURNS SETOF knowledge.document_approvals
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
        SELECT a.*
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

$function$;

CREATE FUNCTION knowledge.version_access(tenant uuid, version uuid, requested_view text)
RETURNS TABLE (category_id uuid, repository text, revision integer, classification knowledge.classification,
               status text, collection_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    WITH context AS (
        SELECT nullif(current_setting('app.subject_id', true), '')::uuid AS actor,
               requested_view AS view
        WHERE tenant = nullif(current_setting('app.organization_id', true), '')::uuid
    ), member AS (
        SELECT context.* FROM context
        JOIN identity.memberships m ON m.organization_id = tenant AND m.subject_id = context.actor
        JOIN identity.subjects s ON s.id = m.subject_id
        WHERE m.status = 'active' AND s.status = 'active'
    ), valid_approvals AS (
        SELECT a.id, a.occurred_at, a.revoked_at FROM knowledge.valid_document_approvals(tenant,version) a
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

CREATE OR REPLACE FUNCTION knowledge.authorized_version(tenant uuid, version uuid)
RETURNS TABLE (category_id uuid, repository text, revision integer, classification knowledge.classification,
               status text, collection_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT * FROM knowledge.version_access(tenant,version,
        coalesce(nullif(current_setting('app.knowledge_view', true), ''), 'published'))
$function$;

CREATE FUNCTION knowledge.govern_version(tenant uuid, document uuid, version uuid, expected_revision integer,
    operation text, record_id uuid, evidence text, verdict text, reason text, correlation text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    actor uuid := nullif(current_setting('app.subject_id',true),'')::uuid;
    edition knowledge.document_versions%ROWTYPE;
    aggregate knowledge.documents%ROWTYPE;
    review knowledge.document_reviews%ROWTYPE;
    authority uuid;
    author uuid;
    version_access record;
    required_grant text;
    result_id uuid := gen_random_uuid();
    resulting_state text;
    event_name text;
    new_revision integer;
    instant timestamptz;
BEGIN
    IF actor IS NULL OR tenant IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid THEN
        RAISE EXCEPTION 'KH_DOCUMENT_NOT_FOUND' USING ERRCODE = 'K0404';
    END IF;
    PERFORM 1 FROM identity.memberships m JOIN identity.subjects s ON s.id = m.subject_id
    WHERE (m.organization_id,m.subject_id) = (tenant,actor) AND m.status='active' AND s.status='active'
        AND m.role IN ('architect','organization_admin') FOR SHARE OF m,s;
    IF NOT FOUND THEN RAISE EXCEPTION 'KH_GOVERNANCE_DENIED' USING ERRCODE = 'K0403'; END IF;

    SELECT * INTO edition FROM knowledge.document_versions v
    WHERE (v.organization_id,v.document_id,v.id) = (tenant,document,version);
    IF NOT FOUND THEN RAISE EXCEPTION 'KH_DOCUMENT_NOT_FOUND' USING ERRCODE = 'K0404'; END IF;
    PERFORM 1 FROM knowledge.sources s WHERE (s.organization_id,s.id) = (tenant,edition.source_id) AND s.enabled FOR SHARE;
    SELECT * INTO aggregate FROM knowledge.documents d WHERE (d.organization_id,d.id) = (tenant,document) FOR UPDATE;
    PERFORM 1 FROM knowledge.document_access_policies a
    WHERE (a.organization_id,a.document_id,a.subject_id) = (tenant,document,actor)
      AND (a.version_id IS NULL OR a.version_id = version) ORDER BY a.id FOR SHARE;
    SELECT * INTO version_access FROM knowledge.version_access(tenant,version,'management');
    IF NOT FOUND THEN RAISE EXCEPTION 'KH_DOCUMENT_NOT_FOUND' USING ERRCODE = 'K0404'; END IF;
    instant := clock_timestamp();
    required_grant := CASE WHEN operation IN ('revoke_approval','revoke_publication') THEN 'revoke' ELSE operation END;
    IF required_grant NOT IN ('review','approve','publish','revoke') OR NOT EXISTS (
        SELECT FROM knowledge.document_access_policies a
        WHERE (a.organization_id,a.document_id,a.subject_id,a.audience) = (tenant,document,actor,'internal')
          AND (a.version_id = version OR (a.version_id IS NULL AND version_access.classification <> 'restricted'))
          AND a.valid_from <= instant AND (a.valid_until IS NULL OR a.valid_until > instant)
          AND a.revoked_at IS NULL AND a.permission = required_grant
    ) OR NOT EXISTS (
        SELECT FROM knowledge.document_access_policies a
        WHERE (a.organization_id,a.document_id,a.subject_id,a.audience,a.permission) = (tenant,document,actor,'internal','read')
          AND (a.version_id = version OR (a.version_id IS NULL AND version_access.classification <> 'restricted'))
          AND a.valid_from <= instant AND (a.valid_until IS NULL OR a.valid_until > instant) AND a.revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'KH_GOVERNANCE_DENIED' USING ERRCODE = 'K0403';
    END IF;
    IF aggregate.revision IS DISTINCT FROM expected_revision THEN
        RAISE EXCEPTION 'KH_GOVERNANCE_STALE' USING ERRCODE = 'K0412';
    END IF;
    IF operation IN ('review','approve') THEN
        PERFORM 1 FROM knowledge.governance_evidence e
        WHERE (e.organization_id,e.version_id,e.subject_id,e.purpose,e.evidence_ref) = (tenant,version,actor,operation,evidence)
          AND e.verified_at <= instant AND (e.valid_until IS NULL OR e.valid_until > instant) AND e.revoked_at IS NULL
        FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'KH_GOVERNANCE_EVIDENCE_REQUIRED' USING ERRCODE = 'K0403'; END IF;
    END IF;

    CASE operation
        WHEN 'review' THEN
            IF version_access.status NOT IN ('draft','in_review') OR coalesce(verdict,'') NOT IN ('accepted','rejected') THEN
                RAISE EXCEPTION 'KH_GOVERNANCE_CONFLICT' USING ERRCODE = 'K0409';
            END IF;
            INSERT INTO knowledge.document_reviews (organization_id,id,version_id,actor_id,verdict,evidence_ref,occurred_at)
            VALUES (tenant,result_id,version,actor,verdict,evidence,instant);
            resulting_state := 'in_review';
            event_name := 'document_reviewed';
        WHEN 'approve' THEN
            SELECT * INTO review FROM knowledge.document_reviews r
            WHERE (r.organization_id,r.version_id) = (tenant,version)
            ORDER BY r.occurred_at DESC,r.id DESC LIMIT 1;
            IF version_access.status <> 'in_review' OR review.id IS DISTINCT FROM record_id
                OR coalesce(review.verdict,'') <> 'accepted' THEN
                RAISE EXCEPTION 'KH_GOVERNANCE_REVIEW_REQUIRED' USING ERRCODE = 'K0409';
            END IF;
            SELECT r.actor_id INTO author FROM knowledge.document_sync_runs r
            WHERE (r.organization_id,r.id) = (tenant,edition.sync_run_id);
            IF review.actor_id = actor OR
                (edition.risk IN ('D0','D1','D2') AND aggregate.owner_subject_id <> actor) OR
                (edition.risk IN ('D3','D4') AND author = actor)
            THEN
                RAISE EXCEPTION 'KH_GOVERNANCE_SEPARATION' USING ERRCODE = 'K0403';
            END IF;
            SELECT g.id INTO authority FROM knowledge.governance_authorities g
            WHERE (g.organization_id,g.subject_id,g.risk) = (tenant,actor,edition.risk)
              AND g.valid_from <= instant AND (g.valid_until IS NULL OR g.valid_until > instant) AND g.revoked_at IS NULL
              AND (g.risk IN ('D0','D1','D2') OR g.designation IN ('architecture','founder'))
            ORDER BY g.id LIMIT 1 FOR SHARE;
            IF NOT FOUND THEN RAISE EXCEPTION 'KH_GOVERNANCE_AUTHORITY_REQUIRED' USING ERRCODE = 'K0403'; END IF;
            INSERT INTO knowledge.document_approvals (organization_id,id,version_id,review_id,authority_id,actor_id,evidence_ref,occurred_at)
            VALUES (tenant,result_id,version,record_id,authority,actor,evidence,instant);
            resulting_state := 'approved';
            event_name := 'document_approved';
        WHEN 'publish' THEN
            IF version_access.status <> 'approved' OR NOT EXISTS (
                SELECT FROM knowledge.valid_document_approvals(tenant,version) a WHERE a.id=record_id AND a.revoked_at IS NULL
            ) THEN
                RAISE EXCEPTION 'KH_GOVERNANCE_APPROVAL_REQUIRED' USING ERRCODE = 'K0409';
            END IF;
            UPDATE knowledge.document_publications p SET superseded_at=instant
            WHERE (p.organization_id,p.document_id,p.language,p.audience) = (tenant,document,edition.language,'internal')
                AND p.revoked_at IS NULL AND p.superseded_at IS NULL;
            INSERT INTO knowledge.document_publications (organization_id,id,document_id,version_id,approval_id,language,audience,actor_id,published_at)
            VALUES (tenant,result_id,document,version,record_id,edition.language,'internal',actor,instant);
            resulting_state := 'published';
            event_name := 'document_published';
        WHEN 'revoke_approval','revoke_publication' THEN
            IF coalesce(char_length(btrim(reason)),0) NOT BETWEEN 1 AND 512 THEN
                RAISE EXCEPTION 'KH_GOVERNANCE_CONFLICT' USING ERRCODE = 'K0409';
            END IF;
            IF operation='revoke_approval' THEN
                UPDATE knowledge.document_approvals a SET revoked_at=instant,revoked_by=actor,revocation_reason=reason
                WHERE (a.organization_id,a.version_id,a.id)=(tenant,version,record_id) AND a.revoked_at IS NULL;
                event_name := 'approval_revoked';
            ELSE
                UPDATE knowledge.document_publications p SET revoked_at=instant,revoked_by=actor,revocation_reason=reason
                WHERE (p.organization_id,p.version_id,p.id)=(tenant,version,record_id) AND p.revoked_at IS NULL;
                event_name := 'publication_revoked';
            END IF;
            IF NOT FOUND THEN RAISE EXCEPTION 'KH_GOVERNANCE_RECORD_NOT_FOUND' USING ERRCODE = 'K0404'; END IF;
            result_id := record_id;
            resulting_state := 'revoked';
        ELSE
            RAISE EXCEPTION 'KH_GOVERNANCE_DENIED' USING ERRCODE = 'K0403';
    END CASE;

    UPDATE knowledge.documents d SET revision=d.revision+1
    WHERE (d.organization_id,d.id)=(tenant,document) RETURNING d.revision INTO new_revision;
    INSERT INTO audit.knowledge_events (organization_id,id,actor_id,operation,resource_kind,resource_id,correlation_id,changed_fields)
    VALUES (tenant,gen_random_uuid(),actor,event_name,'document_version',version,correlation,ARRAY['state','revision']);
    INSERT INTO knowledge.outbox_events (organization_id,id,aggregate_id,aggregate_revision,event_type,correlation_id,payload)
    VALUES (tenant,gen_random_uuid(),document,new_revision,event_name,correlation,
        jsonb_build_object('document_id',document,'version_id',version,'record_id',result_id));
    RETURN jsonb_build_object('id',result_id,'version_id',version,'revision',new_revision,'state',resulting_state);
END;
$function$;

CREATE FUNCTION knowledge.can_audit(tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT EXISTS (
        SELECT FROM knowledge.audit_grants a
        JOIN identity.memberships m ON (m.organization_id,m.subject_id)=(a.organization_id,a.subject_id)
        JOIN identity.subjects s ON s.id=m.subject_id
        WHERE a.organization_id=tenant AND tenant=nullif(current_setting('app.organization_id',true),'')::uuid
          AND a.subject_id=nullif(current_setting('app.subject_id',true),'')::uuid
          AND m.role='organization_admin' AND m.status='active' AND s.status='active'
          AND a.valid_from <= statement_timestamp() AND (a.valid_until IS NULL OR a.valid_until > statement_timestamp())
          AND a.revoked_at IS NULL
    )
$function$;

CREATE FUNCTION knowledge.audit_page(tenant uuid, page_limit integer, page_offset integer, filter_operation text,
    filter_resource uuid, filter_actor uuid, since timestamptz, until timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE result jsonb;
BEGIN
    IF NOT knowledge.can_audit(tenant) THEN
        RAISE EXCEPTION 'KH_AUDIT_NOT_GRANTED' USING ERRCODE = 'K0403';
    END IF;
    IF page_limit NOT BETWEEN 1 AND 100 OR page_offset NOT BETWEEN 0 AND 10000 THEN
        RAISE EXCEPTION 'KH_AUDIT_FILTER_INVALID' USING ERRCODE = 'K0409';
    END IF;
    WITH selected AS MATERIALIZED (
        SELECT e.id,e.actor_id,e.operation,e.resource_kind,e.resource_id,e.correlation_id,e.occurred_at,e.changed_fields
        FROM audit.knowledge_events e WHERE e.organization_id=tenant
          AND (filter_operation IS NULL OR e.operation=filter_operation)
          AND (filter_resource IS NULL OR e.resource_id=filter_resource)
          AND (filter_actor IS NULL OR e.actor_id=filter_actor)
          AND (since IS NULL OR e.occurred_at >= since) AND (until IS NULL OR e.occurred_at <= until)
          AND CASE e.resource_kind
              WHEN 'document_version' THEN
                  EXISTS(SELECT FROM knowledge.version_access(tenant,e.resource_id,'published'))
                  OR EXISTS(SELECT FROM knowledge.version_access(tenant,e.resource_id,'management'))
              WHEN 'synchronization' THEN knowledge.get_import(tenant,e.resource_id) IS NOT NULL
              ELSE false END
    ), page AS (
        SELECT * FROM selected ORDER BY occurred_at DESC,id DESC LIMIT page_limit OFFSET page_offset
    )
    SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.occurred_at DESC,p.id DESC) FROM page p),'[]'::jsonb),
        'total',(SELECT count(*) FROM selected),'limit',page_limit,'offset',page_offset) INTO result;
    RETURN result;
END;
$function$;

REVOKE EXECUTE ON FUNCTION knowledge.protect_governance_fact() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.valid_document_approvals(uuid,uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.version_access(uuid,uuid,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.govern_version(uuid,uuid,uuid,integer,text,uuid,text,text,text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.can_audit(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.audit_page(uuid,integer,integer,text,uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION knowledge.govern_version(uuid,uuid,uuid,integer,text,uuid,text,text,text,text) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.audit_page(uuid,integer,integer,text,uuid,uuid,timestamptz,timestamptz) TO aip_i1_app;
