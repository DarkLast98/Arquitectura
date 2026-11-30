CREATE FUNCTION knowledge.portal_governance_controls(tenant uuid, document uuid, version uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE controls jsonb;
BEGIN
    WITH scoped AS MATERIALIZED (
        SELECT a.revision,a.classification,a.status,m.subject_id AS actor,v.risk,d.owner_subject_id,run.actor_id AS importer
        FROM knowledge.document_versions v
        JOIN knowledge.documents d ON (d.organization_id,d.id)=(v.organization_id,v.document_id)
        JOIN knowledge.document_sync_runs run ON (run.organization_id,run.id)=(tenant,v.sync_run_id)
        JOIN identity.memberships m ON (m.organization_id,m.subject_id)=(tenant,
            nullif(current_setting('app.subject_id',true),'')::uuid)
        CROSS JOIN LATERAL knowledge.version_access(tenant,version,'management') a
        WHERE (v.organization_id,v.document_id,v.id)=(tenant,document,version)
          AND m.role IN ('architect','organization_admin')
    ), grants AS (
        SELECT ARRAY(SELECT a.permission FROM knowledge.document_access_policies a
            WHERE (a.organization_id,a.document_id,a.subject_id,a.audience)=(tenant,document,s.actor,'internal')
              AND (a.version_id=version OR (a.version_id IS NULL AND s.classification<>'restricted'))
              AND a.valid_from<=statement_timestamp() AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())
              AND a.revoked_at IS NULL) AS permissions,
            ARRAY(SELECT e.purpose FROM knowledge.governance_evidence e
            WHERE (e.organization_id,e.version_id,e.subject_id)=(tenant,version,s.actor)
              AND e.verified_at<=statement_timestamp() AND (e.valid_until IS NULL OR e.valid_until>statement_timestamp())
              AND e.revoked_at IS NULL) AS evidence,
            s.* FROM scoped s
    ), latest_review AS (
        SELECT r.id,r.actor_id,r.verdict FROM knowledge.document_reviews r
        WHERE (r.organization_id,r.version_id)=(tenant,version) ORDER BY r.occurred_at DESC,r.id DESC LIMIT 1
    ), current_approval AS (
        SELECT a.id FROM knowledge.valid_document_approvals(tenant,version) a WHERE a.revoked_at IS NULL
    )
    SELECT jsonb_build_object('version_id',version,'revision',g.revision,
        'review',g.status IN ('draft','in_review') AND 'review'=ANY(g.permissions) AND 'review'=ANY(g.evidence),
        'approval_review_id',CASE WHEN g.status='in_review' AND 'approve'=ANY(g.permissions) AND 'approve'=ANY(g.evidence)
            AND CASE WHEN g.risk IN ('D0','D1','D2') THEN g.owner_subject_id=g.actor ELSE g.importer<>g.actor END
            AND EXISTS (SELECT FROM knowledge.governance_authorities a
                WHERE (a.organization_id,a.subject_id,a.risk)=(tenant,g.actor,g.risk)
                  AND a.valid_from<=statement_timestamp() AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())
                  AND a.revoked_at IS NULL AND (a.risk IN ('D0','D1','D2') OR a.designation IN ('architecture','founder')))
            THEN (SELECT r.id FROM latest_review r WHERE r.verdict='accepted' AND r.actor_id<>g.actor) END,
        'publication_approval_id',CASE WHEN g.status='approved' AND 'publish'=ANY(g.permissions)
            THEN (SELECT id FROM current_approval) END,
        'revoke_approval_id',CASE WHEN 'revoke'=ANY(g.permissions)
            THEN (SELECT id FROM current_approval) END,
        'revoke_publication_id',CASE WHEN 'revoke'=ANY(g.permissions) THEN (
            SELECT p.id FROM knowledge.document_publications p WHERE (p.organization_id,p.version_id)=(tenant,version)
              AND p.revoked_at IS NULL ORDER BY p.published_at DESC,p.id DESC LIMIT 1) END)
    INTO controls FROM grants g;
    IF controls IS NULL THEN
        RAISE EXCEPTION 'KH_DOCUMENT_NOT_FOUND' USING ERRCODE = 'K0404';
    END IF;
    RETURN controls;
END;
$function$;

REVOKE EXECUTE ON FUNCTION knowledge.portal_governance_controls(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION knowledge.portal_governance_controls(uuid,uuid,uuid) TO aip_i1_app;
