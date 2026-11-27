using Aip.Modules.Knowledge;
using Aip.Modules.Knowledge.Domain;

namespace Aip.Infrastructure.Postgres;

public sealed class PostgresKnowledgeDocuments(DbSession db) : IKnowledgeDocuments
{
    private const string VisibleVersions = """
        FROM knowledge.document_versions v
        CROSS JOIN LATERAL knowledge.authorized_version(v.organization_id, v.id) access
        WHERE v.organization_id = @organization
        """;

    public async Task<DocumentPage> List(DocumentQuery query)
    {
        await SelectView(query.Options.View);
        var pages = await db.Rows<DocumentPage>($$"""
            WITH listing_categories AS MATERIALIZED (
                SELECT id FROM knowledge.visible_categories(@organization) WHERE @kind::text IS NOT NULL AND slug=@kind
            ), matches AS (
                SELECT v.document_id AS id, v.title, access.category_id, v.language,
                       v.id AS version_id, v.version_label, access.classification, access.status, v.imported_at
                {{VisibleVersions}}
                  AND (@language::text IS NULL OR v.language = @language)
                  AND (@category::uuid IS NULL OR access.category_id = @category)
                  AND (@collection::uuid IS NULL OR @collection = ANY(access.collection_ids))
                  AND (@kind::text IS NULL OR access.category_id IN (SELECT id FROM listing_categories))
                  AND (@search::text IS NULL OR v.search_text @@ plainto_tsquery('pg_catalog.simple', @search))
            ), documents AS (
                SELECT DISTINCT ON (id) id, title, category_id, language, version_id, version_label, classification, status
                FROM matches
                ORDER BY id, imported_at DESC, language, version_id
            ), page AS (
                SELECT * FROM documents ORDER BY title, id LIMIT @limit OFFSET @offset
            )
            SELECT jsonb_build_object(
                'items', COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY title, id) FROM page), '[]'::jsonb),
                'total', (SELECT count(*) FROM documents), 'limit', @limit, 'offset', @offset
            )::text
            """, ("organization", db.OrganizationId), ("language", query.Options.Language),
            ("category", query.CategoryId), ("collection", query.CollectionId), ("search", query.Search),
            ("kind", query.Listing switch { KnowledgeListing.Decisions => "adr", KnowledgeListing.Agents => "agents", _ => null }),
            ("limit", query.Limit), ("offset", query.Offset));
        return pages.Single();
    }

    public async Task<DocumentPage?> Versions(Guid documentId, DocumentReadOptions options, int limit, int offset)
    {
        await SelectView(options.View);
        var pages = await db.Rows<DocumentPage>($$"""
            WITH visible AS (
                SELECT v.document_id AS id, v.title, access.category_id, v.language, v.id AS version_id,
                       v.version_label, access.classification, access.status, v.imported_at
                {{VisibleVersions}}
                  AND v.document_id = @document
            ), matches AS (
                SELECT * FROM visible WHERE @language::text IS NULL OR language = @language
            ), page AS (
                SELECT * FROM matches ORDER BY imported_at DESC, version_id LIMIT @limit OFFSET @offset
            )
            SELECT jsonb_build_object(
                'items', COALESCE((SELECT jsonb_agg(to_jsonb(page) - 'imported_at' ORDER BY imported_at DESC, version_id) FROM page), '[]'::jsonb),
                'total', (SELECT count(*) FROM matches), 'limit', @limit, 'offset', @offset
            )::text
            WHERE EXISTS (SELECT FROM visible)
            """, ("organization", db.OrganizationId), ("document", documentId), ("language", options.Language),
            ("limit", limit), ("offset", offset));
        return pages.SingleOrDefault();
    }

    public async Task<DocumentDetail?> Find(Guid documentId, DocumentReadOptions options, Guid? versionId = null)
    {
        await SelectView(options.View);
        var details = await db.Rows<DocumentDetail>($$"""
            SELECT jsonb_build_object(
                'id', v.document_id, 'title', v.title, 'category_id', access.category_id,
                'language', v.language, 'version_id', v.id, 'version_label', v.version_label,
                'classification', access.classification, 'status', access.status,
                'markdown', v.markdown_snapshot,
                'source', jsonb_build_object('repository', COALESCE(v.source_repository, access.repository), 'commit_sha', v.commit_sha,
                                             'path', v.path, 'sha256', v.sha256),
                'revision', access.revision,
                'fallback_language', CASE WHEN @language::text <> v.language THEN v.language END
            )::text
            {{VisibleVersions}}
              AND v.document_id = @document
              AND (@version::uuid IS NULL OR v.id = @version)
            ORDER BY (v.language = @language::text) DESC NULLS LAST, v.imported_at DESC, v.language, v.id
            LIMIT 1
            """, ("organization", db.OrganizationId), ("document", documentId), ("language", options.Language),
            ("version", versionId));
        return details.SingleOrDefault();
    }

    public async Task<ReferencePage?> References(Guid documentId, DocumentReadOptions options, int limit, int offset)
    {
        await SelectView(options.View);
        var pages = await db.Rows<ReferencePage>($$"""
            WITH edition AS (
                SELECT v.id
                {{VisibleVersions}}
                  AND v.document_id = @document
                ORDER BY (v.language = @language::text) DESC NULLS LAST, v.imported_at DESC, v.language, v.id
                LIMIT 1
            ), matches AS (
                SELECT r.* FROM edition e
                CROSS JOIN LATERAL knowledge.reference_targets(@organization,e.id) r
                WHERE r.target_kind='document_version' OR EXISTS (
                    SELECT FROM catalog.entities c WHERE (c.organization_id,c.id)=(@organization,r.target_id) AND c.status='active'
                )
            ), page AS (
                SELECT * FROM matches ORDER BY relation_type,target_kind,target_id LIMIT @limit OFFSET @offset
            )
            SELECT jsonb_build_object(
                'items',COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY relation_type,target_kind,target_id) FROM page),'[]'::jsonb),
                'total',(SELECT count(*) FROM matches),'limit',@limit,'offset',@offset
            )::text WHERE EXISTS(SELECT FROM edition)
            """, ("organization", db.OrganizationId), ("document", documentId), ("language", options.Language),
            ("limit", limit), ("offset", offset));
        return pages.SingleOrDefault();
    }

    private Task SelectView(KnowledgeView view) => db.Execute(
        "SELECT set_config('app.knowledge_view', @view, true)",
        ("view", view == KnowledgeView.Management ? "management" : "published"));
}

// The development fixture supplies a separate provisioning connection.
public sealed class PostgresKnowledgeSnapshots(DbSession db) : IKnowledgeSnapshots
{
    public async Task AddDocument(KnowledgeDocument document)
    {
        RequireOrganization(document.OrganizationId);
        await using var command = db.Command("""
            INSERT INTO knowledge.documents (organization_id, id, editorial_key, category_id, owner_subject_id, classification)
            SELECT @org, @id, @editorial_key, @category, @owner, @classification::knowledge.classification
            WHERE EXISTS (
                SELECT FROM identity.memberships m JOIN identity.subjects s ON s.id = m.subject_id
                WHERE (m.organization_id, m.subject_id) = (@org, @owner) AND m.status = 'active' AND s.status = 'active'
            )
            """, ("org", document.OrganizationId), ("id", document.Id), ("editorial_key", document.EditorialKey),
            ("category", document.CategoryId), ("owner", document.OwnerSubjectId), ("classification", document.Classification));
        if (await command.ExecuteNonQueryAsync() != 1)
            throw new KnowledgeValidationException("Inactive document owner");
    }

    public async Task Append(KnowledgeVersion version, string correlationId)
    {
        var snapshot = version.Snapshot;
        RequireOrganization(snapshot.OrganizationId);
        await using var command = db.Command("""
            WITH stored AS (
                INSERT INTO knowledge.document_versions (
                    organization_id, id, document_id, version_label, title, language, classification, risk,
                    source_id, path, commit_sha, blob_sha, sha256, markdown_snapshot, sync_run_id
                )
                SELECT @org, @id, @document, @label, @title, @language, @classification::knowledge.classification, @risk,
                       @source, @path, @commit, @blob, @hash, @markdown, @run
                WHERE EXISTS (
                    SELECT FROM knowledge.sources s
                    JOIN knowledge.document_sync_runs r ON (r.organization_id, r.source_id) = (s.organization_id, s.id)
                    WHERE (s.organization_id, s.id, r.id, r.actor_id) = (@org, @source, @run, @actor)
                      AND r.state IN ('running', 'succeeded') AND s.enabled
                      AND EXISTS (SELECT FROM unnest(s.allowed_prefixes) prefix WHERE starts_with(@path, prefix || '/'))
                )
                RETURNING organization_id, id
            )
            INSERT INTO audit.knowledge_events
                (organization_id, id, actor_id, operation, resource_kind, resource_id, correlation_id, changed_fields)
            SELECT organization_id, @event_id, @actor, 'snapshot_imported', 'document_version', id, @correlation, ARRAY['snapshot']
            FROM stored
            """, ("org", snapshot.OrganizationId), ("id", version.Id), ("document", snapshot.DocumentId),
            ("label", snapshot.EditorialVersion), ("title", version.Title), ("language", snapshot.Language),
            ("classification", snapshot.Classification), ("risk", version.Risk), ("source", snapshot.SourceId),
            ("path", snapshot.Path), ("commit", snapshot.CommitSha), ("blob", snapshot.BlobSha), ("hash", snapshot.Sha256),
            ("markdown", snapshot.Markdown), ("run", version.SyncRunId), ("actor", db.ActorId),
            ("event_id", Guid.NewGuid()), ("correlation", correlationId));
        if (await command.ExecuteNonQueryAsync() != 1)
            throw new KnowledgeValidationException("Snapshot source or synchronization is not valid");
    }

    private void RequireOrganization(Guid organization)
    {
        if (db.OrganizationId != organization)
            throw new KnowledgeValidationException("Snapshot is outside the selected organization");
    }
}
