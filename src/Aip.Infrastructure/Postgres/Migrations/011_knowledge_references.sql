CREATE TABLE knowledge.document_references (
    organization_id uuid NOT NULL REFERENCES identity.organizations(id),
    id uuid NOT NULL,
    from_version_id uuid NOT NULL,
    target_version_id uuid,
    catalog_entity_id uuid,
    relation_type text NOT NULL CHECK (relation_type IN (
        'REFERENCES','DERIVED_FROM','SUPERSEDES','DOCUMENTS','SUPPORTED_BY','IMPLEMENTED_BY',
        'GOVERNED_BY','JUSTIFIED_BY','MAINTAINED_BY'
    )),
    resolution text NOT NULL CHECK (resolution IN ('resolved','unresolved')),
    provenance text NOT NULL CHECK (char_length(btrim(provenance)) BETWEEN 1 AND 512),
    PRIMARY KEY (organization_id,id),
    FOREIGN KEY (organization_id,from_version_id) REFERENCES knowledge.document_versions(organization_id,id),
    FOREIGN KEY (organization_id,target_version_id) REFERENCES knowledge.document_versions(organization_id,id),
    FOREIGN KEY (organization_id,catalog_entity_id) REFERENCES catalog.entities(organization_id,id),
    CHECK ((resolution='resolved' AND num_nonnulls(target_version_id,catalog_entity_id)=1)
        OR (resolution='unresolved' AND num_nonnulls(target_version_id,catalog_entity_id)=0)),
    CHECK (target_version_id IS DISTINCT FROM from_version_id),
    CHECK (resolution='unresolved' OR
        ((relation_type IN ('DOCUMENTS','SUPPORTED_BY','IMPLEMENTED_BY')) = (catalog_entity_id IS NOT NULL)))
);
CREATE UNIQUE INDEX knowledge_distinct_document_reference ON knowledge.document_references
    (organization_id,from_version_id,relation_type,target_version_id) WHERE target_version_id IS NOT NULL;
CREATE UNIQUE INDEX knowledge_distinct_catalog_reference ON knowledge.document_references
    (organization_id,from_version_id,relation_type,catalog_entity_id) WHERE catalog_entity_id IS NOT NULL;
CREATE UNIQUE INDEX knowledge_one_predecessor ON knowledge.document_references
    (organization_id,from_version_id) WHERE relation_type='SUPERSEDES' AND resolution='resolved';
CREATE INDEX knowledge_reference_lookup ON knowledge.document_references (organization_id,from_version_id,id);
ALTER TABLE knowledge.document_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.document_references FORCE ROW LEVEL SECURITY;
CREATE POLICY provision_document_references ON knowledge.document_references TO CURRENT_USER USING (true);
CREATE TRIGGER immutable_document_reference BEFORE UPDATE OR DELETE ON knowledge.document_references
    FOR EACH ROW EXECUTE FUNCTION knowledge.reject_record_change();

CREATE FUNCTION knowledge.validate_document_reference() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    source knowledge.document_versions%ROWTYPE;
    target knowledge.document_versions%ROWTYPE;
    target_kind text;
BEGIN
    IF NEW.target_version_id IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO source FROM knowledge.document_versions v
    WHERE (v.organization_id,v.id)=(NEW.organization_id,NEW.from_version_id);
    SELECT * INTO target FROM knowledge.document_versions v
    WHERE (v.organization_id,v.id)=(NEW.organization_id,NEW.target_version_id);
    IF source.id IS NULL OR target.id IS NULL THEN
        RAISE EXCEPTION 'Invalid document reference' USING ERRCODE='23503';
    END IF;
    IF NEW.relation_type='SUPERSEDES' THEN
        IF (source.document_id,source.language) IS DISTINCT FROM (target.document_id,target.language) THEN
            RAISE EXCEPTION 'A predecessor must belong to the same document and language' USING ERRCODE='23514';
        END IF;
        PERFORM 1 FROM knowledge.documents d
        WHERE (d.organization_id,d.id)=(NEW.organization_id,source.document_id) FOR UPDATE;
        IF EXISTS (
            WITH RECURSIVE lineage(id) AS (
                SELECT NEW.target_version_id UNION
                SELECT r.target_version_id FROM knowledge.document_references r JOIN lineage l ON r.from_version_id=l.id
                WHERE r.organization_id=NEW.organization_id AND r.relation_type='SUPERSEDES' AND r.resolution='resolved'
            )
            SELECT FROM lineage WHERE id=NEW.from_version_id
        ) THEN RAISE EXCEPTION 'Document reference cycle' USING ERRCODE='23514'; END IF;
    ELSIF NEW.relation_type IN ('GOVERNED_BY','JUSTIFIED_BY','MAINTAINED_BY') THEN
        SELECT c.slug INTO target_kind FROM knowledge.documents d
        JOIN knowledge.categories c ON (c.organization_id,c.id)=(d.organization_id,d.category_id)
        WHERE (d.organization_id,d.id)=(NEW.organization_id,target.document_id);
        IF target_kind NOT IN ('adr','agents') THEN
            RAISE EXCEPTION 'Invalid target category' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;
CREATE TRIGGER valid_document_reference BEFORE INSERT ON knowledge.document_references
    FOR EACH ROW EXECUTE FUNCTION knowledge.validate_document_reference();

CREATE FUNCTION knowledge.link_predecessor() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
    INSERT INTO knowledge.document_references (organization_id,id,from_version_id,target_version_id,relation_type,resolution,provenance)
    SELECT p.organization_id,gen_random_uuid(),NEW.version_id,p.version_id,'SUPERSEDES','resolved','document_publication'
    FROM knowledge.document_publications p
    WHERE (p.organization_id,p.document_id,p.language,p.audience,p.superseded_at)
          = (NEW.organization_id,NEW.document_id,NEW.language,NEW.audience,NEW.published_at)
      AND p.version_id <> NEW.version_id
    ON CONFLICT (organization_id,from_version_id,relation_type,target_version_id) WHERE target_version_id IS NOT NULL DO NOTHING;
    RETURN NEW;
END;
$function$;
CREATE TRIGGER link_publication_predecessor AFTER INSERT ON knowledge.document_publications
    FOR EACH ROW EXECUTE FUNCTION knowledge.link_predecessor();

CREATE FUNCTION knowledge.reference_targets(tenant uuid, edition uuid)
RETURNS TABLE (relation_type text, target_kind text, target_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT r.relation_type, CASE WHEN r.target_version_id IS NULL THEN 'catalog_entity' ELSE 'document_version' END,
        coalesce(r.target_version_id,r.catalog_entity_id)
    FROM knowledge.document_references r
    WHERE (r.organization_id,r.from_version_id)=(tenant,edition) AND r.resolution='resolved'
      AND EXISTS(SELECT FROM knowledge.authorized_version(tenant,edition))
      AND (EXISTS(SELECT FROM catalog.entities e WHERE (e.organization_id,e.id)=(tenant,r.catalog_entity_id) AND e.status='active')
          OR EXISTS(SELECT FROM knowledge.authorized_version(tenant,r.target_version_id)))
$function$;

REVOKE EXECUTE ON FUNCTION knowledge.validate_document_reference() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.link_predecessor() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION knowledge.reference_targets(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION knowledge.reference_targets(uuid,uuid) TO aip_i1_app;
