CREATE FUNCTION knowledge.visible_categories(tenant uuid)
RETURNS SETOF knowledge.categories
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT c.*
    FROM knowledge.categories c
    WHERE c.organization_id=tenant AND EXISTS (
        SELECT FROM knowledge.documents d JOIN knowledge.document_versions v
          ON (v.organization_id,v.document_id)=(d.organization_id,d.id)
        WHERE (d.organization_id,d.category_id)=(tenant,c.id)
          AND EXISTS(SELECT FROM knowledge.authorized_version(tenant,v.id))
    )
$function$;

CREATE FUNCTION knowledge.visible_collections(tenant uuid)
RETURNS SETOF knowledge.collections
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT c.*
    FROM knowledge.collections c
    WHERE c.organization_id=tenant AND EXISTS (
        SELECT FROM knowledge.collection_documents cd JOIN knowledge.document_versions v
          ON (v.organization_id,v.document_id)=(cd.organization_id,cd.document_id)
        WHERE (cd.organization_id,cd.collection_id)=(tenant,c.id)
          AND EXISTS(SELECT FROM knowledge.authorized_version(tenant,v.id))
    )
$function$;

CREATE FUNCTION knowledge.portal_access(tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT jsonb_build_object('audit',knowledge.can_audit(tenant), 'preview_sources',coalesce((
        SELECT jsonb_agg(jsonb_build_object('id',s.id,'repository',s.repo,'authorized_ref',s.authorized_ref)
            ORDER BY s.repo,s.authorized_ref,s.id)
        FROM knowledge.sources s WHERE s.organization_id=tenant
          AND EXISTS(SELECT FROM knowledge.synchronization_source(tenant,s.id,'preview'))
    ),'[]'::jsonb))
$function$;

REVOKE EXECUTE ON FUNCTION knowledge.visible_categories(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.visible_collections(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.portal_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION knowledge.visible_categories(uuid) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.visible_collections(uuid) TO aip_i1_app;
GRANT EXECUTE ON FUNCTION knowledge.portal_access(uuid) TO aip_i1_app;
