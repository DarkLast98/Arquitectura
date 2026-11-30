using Aip.Modules.Knowledge;

namespace Aip.Infrastructure.Postgres;

public sealed class PostgresKnowledgeNavigation(DbSession db) : IKnowledgeNavigation
{
    public Task<KnowledgeDirectory<KnowledgeCategory>> Categories(KnowledgeNavigationQuery query) =>
        Read<KnowledgeCategory>(query, """
            WITH visible AS MATERIALIZED (SELECT * FROM knowledge.visible_categories(@org)), matches AS (
                SELECT c.id,p.id AS parent_id,c.slug,
                    coalesce(c.labels->>@language,c.labels->>'es-CO',c.labels->>'en-US',c.slug) AS label
                FROM visible c LEFT JOIN visible p ON p.id=c.parent_id
            )
            """);

    public Task<KnowledgeDirectory<KnowledgeCollection>> Collections(KnowledgeNavigationQuery query) =>
        Read<KnowledgeCollection>(query, """
            WITH matches AS (
                SELECT c.id,c.slug,coalesce(c.labels->>@language,c.labels->>'es-CO',c.labels->>'en-US',c.slug) AS label
                FROM knowledge.visible_collections(@org) c
            )
            """);

    public async Task<KnowledgePortalAccess> PortalAccess() =>
        (await db.Rows<KnowledgePortalAccess>("""
            SELECT (knowledge.portal_access(@org) || jsonb_build_object('import',knowledge.portal_import_enabled(@org)))::text
            """, ("org", db.OrganizationId))).Single();

    private async Task<KnowledgeDirectory<T>> Read<T>(KnowledgeNavigationQuery query, string selection)
    {
        await db.Execute("SELECT set_config('app.knowledge_view', @view, true)",
            ("view", query.Options.View == KnowledgeView.Management ? "management" : "published"));
        var rows = await db.Rows<KnowledgeDirectory<T>>(selection + """
            , page AS (SELECT * FROM matches ORDER BY label,id LIMIT @limit OFFSET @offset)
            SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY label,id) FROM page p),'[]'::jsonb),
                'total',(SELECT count(*) FROM matches),'limit',@limit,'offset',@offset)::text
            """, ("org", db.OrganizationId), ("language", query.Options.Language ?? "es-CO"),
            ("limit", query.Limit), ("offset", query.Offset));
        return rows.Single();
    }
}
