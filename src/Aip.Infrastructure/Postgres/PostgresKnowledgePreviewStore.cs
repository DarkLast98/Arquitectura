using System.Text.Json;
using Aip.Modules.IdentityAccess;
using Aip.Modules.Knowledge;

namespace Aip.Infrastructure.Postgres;

public sealed class PostgresKnowledgePreviewStore(PostgresConnections connections) : IKnowledgePreviewStore
{
    public async Task<PreviewSource> Authorize(Guid actor, Guid organization, Guid sourceId)
    {
        await using var db = new DbSession(connections);
        var access = new OrganizationAccess(db);
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var found = await db.Rows<PreviewSource>(
            "SELECT to_jsonb(s)::text FROM knowledge.preview_source(@org, @source) s",
            ("org", organization), ("source", sourceId));
        await access.Commit();
        return found.SingleOrDefault() ?? throw Denied();
    }

    public async Task<IReadOnlyList<PreviewItem>> Evaluate(Guid actor, Guid organization, PreviewSource source,
        string commit, IReadOnlyList<PreviewCandidate> candidates)
    {
        await using var db = new DbSession(connections);
        var access = new OrganizationAccess(db);
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var payload = JsonSerializer.Serialize(candidates.Select(candidate => new
        {
            path = candidate.Path,
            hash = candidate.ContentSha256,
            rejection = candidate.Rejection,
            editor_key = candidate.Metadata?.EditorialKey,
            owner_id = candidate.Metadata?.Owner,
            category = candidate.Metadata?.Category,
            label = candidate.Metadata?.Version,
            locale = candidate.Metadata?.Language,
            classification = candidate.Metadata?.Classification
        }));
        var rows = await db.Rows<Evaluation>("""
            WITH allowed AS MATERIALIZED (
                SELECT * FROM knowledge.preview_source(@org, @source)
            )
            SELECT jsonb_build_object(
                'revision', s.revision, 'policy_revision', s.policy_revision,
                'items', (SELECT jsonb_agg(jsonb_build_object('path', c.path, 'content_sha256', c.hash,
                    'result', COALESCE(c.rejection, knowledge.preview_edition(@org, @source, @commit,
                        c.path, c.hash, c.editor_key, c.owner_id, c.category, c.label, c.locale, c.classification))))
                    FROM jsonb_to_recordset(@payload::jsonb) c(path text, hash text, rejection text,
                        editor_key text, owner_id uuid, category text, label text, locale text, classification text))
            )::text
            FROM allowed s
            """, ("org", organization), ("source", source.Id), ("commit", commit), ("payload", payload));
        await access.Commit();

        var evaluated = rows.SingleOrDefault() ?? throw Denied();
        if (evaluated.Revision != source.Revision || evaluated.PolicyRevision != source.PolicyRevision
            || evaluated.Items.Any(row => row.Result is null))
            throw new PreviewFault(PreviewFailure.Conflict, "KH_PREVIEW_SOURCE_CHANGED");
        return evaluated.Items.OrderBy(item => item.Path, StringComparer.Ordinal)
            .Select(item => item.Result switch
            {
                "new" => new PreviewItem(item.Path, PreviewDisposition.New, item.ContentSha256, null),
                "duplicate" => new PreviewItem(item.Path, PreviewDisposition.Duplicate, item.ContentSha256, null),
                "KH_VERSION_CONFLICT" or "KH_DOCUMENT_METADATA_CONFLICT" or "KH_BATCH_EDITION_CONFLICT"
                    => new PreviewItem(item.Path, PreviewDisposition.Conflict, item.ContentSha256, item.Result),
                _ => new PreviewItem(item.Path, PreviewDisposition.Quarantined, item.ContentSha256, item.Result)
            }).ToArray();
    }

    private static PreviewFault Denied() => new(PreviewFailure.Forbidden, "KH_PREVIEW_NOT_GRANTED");

    private sealed record Evaluation(long Revision, long PolicyRevision, EvaluationItem[] Items);
    private sealed record EvaluationItem(string Path, string? ContentSha256, string? Result);
}
