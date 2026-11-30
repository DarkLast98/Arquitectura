CREATE FUNCTION knowledge.portal_import_enabled(tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT EXISTS (
        SELECT FROM knowledge.sources s WHERE s.organization_id = tenant
          AND EXISTS (SELECT FROM knowledge.synchronization_source(tenant,s.id,'import'))
    )
$function$;

CREATE FUNCTION knowledge.portal_import_approvals(tenant uuid, page_limit integer, page_offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    WITH matches AS MATERIALIZED (
        SELECT a.id,a.source_id,s.repo AS repository,s.authorized_ref,a.commit_sha::text,a.preview_sha256::text,
               a.paths,a.approved_at,a.expires_at
        FROM knowledge.import_approvals a
        JOIN LATERAL knowledge.synchronization_source(tenant,a.source_id,'import') s ON true
        WHERE (a.organization_id,a.executor_subject_id) = (tenant,nullif(current_setting('app.subject_id',true),'')::uuid)
          AND knowledge.import_approval_valid(tenant,a.id,a.source_id,a.executor_subject_id,
                a.commit_sha::text,a.preview_sha256::text,a.paths,NULL)
    ), page AS (SELECT * FROM matches ORDER BY expires_at,id LIMIT page_limit OFFSET page_offset)
    SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY expires_at,id) FROM page p),'[]'::jsonb),
        'total',(SELECT count(*) FROM matches),'limit',page_limit,'offset',page_offset)
    WHERE knowledge.portal_import_enabled(tenant)
$function$;

CREATE FUNCTION knowledge.portal_import_run(tenant uuid, requested uuid, by_approval boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT jsonb_build_object('result',knowledge.import_result(r),'preview_sha256',r.preview_sha256::text,
        'items',coalesce((
            SELECT jsonb_agg(jsonb_build_object('path',e.item->>'path',
                'state',coalesce(i.state,CASE WHEN r.state='failed' THEN 'skipped' ELSE 'pending' END),
                'content_sha256',e.item->>'content_sha256','error_code',i.error_code) ORDER BY e.item->>'path')
            FROM jsonb_array_elements(r.manifest) e(item)
            LEFT JOIN knowledge.document_sync_items i ON (i.organization_id,i.run_id,i.path)=(tenant,r.id,e.item->>'path')
        ),'[]'::jsonb))
    FROM knowledge.document_sync_runs r
    JOIN LATERAL knowledge.synchronization_source(tenant,r.source_id,'import') s ON true
    WHERE (r.organization_id,r.actor_id) = (tenant,nullif(current_setting('app.subject_id',true),'')::uuid)
      AND r.approval_id IS NOT NULL AND CASE WHEN by_approval THEN r.approval_id=requested ELSE r.id=requested END
$function$;

REVOKE EXECUTE ON FUNCTION knowledge.portal_import_enabled(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.portal_import_approvals(uuid,integer,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.portal_import_run(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION knowledge.portal_import_enabled(uuid) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.portal_import_approvals(uuid,integer,integer) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.portal_import_run(uuid,uuid,boolean) TO aip_i1_app;
