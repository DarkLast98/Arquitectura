using System.Text.Json;
using Aip.Modules.IdentityAccess;
using Aip.Modules.Knowledge;
using Npgsql;

namespace Aip.Infrastructure.Postgres;

public sealed class PostgresKnowledgeImportStore(PostgresConnections connections) : IKnowledgeImportStore
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    public async Task<SynchronizationResult?> Check(Guid actor, Guid organization, ImportCommand command, string requestHash,
        CancellationToken cancellation)
    {
        var json = await Query(actor, organization, cancellation, cleanup: false,
            "SELECT knowledge.check_import(@org,@source,@approval,@key,@hash,@commit,@digest,@paths::jsonb)::text",
            CommandParameters(organization, command, requestHash));
        return json is null ? null : Parse<SynchronizationResult>(json);
    }

    public async Task<ImportReservation> Reserve(Guid actor, Guid organization, ImportCommand command, string requestHash,
        PreviewSource source, string canonicalPreview, IReadOnlyList<PreviewItem> items, string correlationId,
        CancellationToken cancellation)
    {
        var manifest = JsonSerializer.Serialize(items.Select(item => new
        {
            path = item.Path,
            disposition = PreviewDigest.Name(item.Disposition),
            content_sha256 = item.ContentSha256,
            error_code = item.ErrorCode
        }));
        var json = await Query(actor, organization, cancellation, cleanup: false, """
            SELECT knowledge.reserve_import(@org,@source,@approval,@key,@hash,@commit,@digest,@paths::jsonb,
                @revision,@policy,@canonical,@manifest::jsonb,@correlation)::text
            """, [
                ..CommandParameters(organization, command, requestHash),
                ("revision", source.Revision), ("policy", source.PolicyRevision), ("canonical", canonicalPreview),
                ("manifest", manifest), ("correlation", correlationId)
            ]);
        return Parse<ImportReservation>(json);
    }

    public async Task<SynchronizationResult> Complete(Guid actor, Guid organization, Guid runId, Guid fence,
        IReadOnlyList<PreviewCandidate> candidates, CancellationToken cancellation)
    {
        var payload = JsonSerializer.Serialize(candidates.Select(candidate => new
        {
            path = candidate.Path,
            content_sha256 = candidate.ContentSha256,
            blob_sha = candidate.BlobSha,
            markdown = candidate.Markdown,
            editor_key = candidate.Metadata?.EditorialKey,
            title = candidate.Metadata?.Title,
            owner_id = candidate.Metadata?.Owner,
            category = candidate.Metadata?.Category,
            label = candidate.Metadata?.Version,
            locale = candidate.Metadata?.Language,
            classification = candidate.Metadata?.Classification,
            risk = candidate.Metadata?.Risk
        }));
        var json = await Query(actor, organization, cancellation, cleanup: false,
            "SELECT knowledge.complete_import(@org,@run,@fence,@payload::jsonb)::text",
            ("org", organization), ("run", runId), ("fence", fence), ("payload", payload));
        return Parse<SynchronizationResult>(json);
    }

    public async Task RecordFailure(Guid actor, Guid organization, Guid runId, Guid fence, string errorCode,
        CancellationToken cancellation)
    {
        await Query(actor, organization, cancellation, cleanup: true, "SELECT knowledge.fail_import(@org,@run,@fence,@failure)::text",
            ("org", organization), ("run", runId), ("fence", fence), ("failure", errorCode));
    }

    public async Task<SynchronizationResult> Get(Guid actor, Guid organization, Guid runId, CancellationToken cancellation)
    {
        var json = await Query(actor, organization, cancellation, cleanup: false,
            "SELECT knowledge.get_import(@org,@run)::text", ("org", organization), ("run", runId));
        return json is null
            ? throw new PreviewFault(PreviewFailure.Missing, "KH_IMPORT_NOT_FOUND")
            : Parse<SynchronizationResult>(json);
    }

    public async Task<KnowledgeDirectory<ImportApprovalChoice>> Approvals(Guid actor, Guid organization, int limit, int offset,
        CancellationToken cancellation)
    {
        var json = await Query(actor, organization, cancellation, cleanup: false,
            "SELECT knowledge.portal_import_approvals(@org,@limit,@offset)::text",
            ("org", organization), ("limit", limit), ("offset", offset));
        return json is null ? throw new PreviewFault(PreviewFailure.Forbidden, "KH_IMPORT_NOT_GRANTED")
            : Parse<KnowledgeDirectory<ImportApprovalChoice>>(json);
    }

    public async Task<ImportRunDetails> Details(Guid actor, Guid organization, Guid id, bool byApproval,
        CancellationToken cancellation)
    {
        var json = await Query(actor, organization, cancellation, cleanup: false,
            "SELECT knowledge.portal_import_run(@org,@id,@by_approval)::text",
            ("org", organization), ("id", id), ("by_approval", byApproval));
        return json is null ? throw new PreviewFault(PreviewFailure.Missing, "KH_IMPORT_NOT_FOUND") : Parse<ImportRunDetails>(json);
    }

    private async Task<string?> Query(Guid actor, Guid organization, CancellationToken cancellation, bool cleanup,
        string sql, params (string Name, object? Value)[] parameters)
    {
        try
        {
            cancellation.ThrowIfCancellationRequested();
            await using var db = new DbSession(connections, cancellation);
            if (cleanup)
            {
                // SQL permits only the original actor and fence to close a previously authorized run.
                await db.Begin(actor);
                await db.SelectOrganization(organization);
            }
            else
            {
                await new OrganizationAccess(db).Authorize(actor, organization, write: true, adminOnly: true);
            }
            await using var query = db.Command(sql, parameters);
            query.CommandTimeout = cleanup ? 4 : 15;
            var result = await query.ExecuteScalarAsync(cancellation);
            await db.Commit();
            return result as string;
        }
        catch (PostgresException problem) when (problem.SqlState is "K0403" or "K0404" or "K0409")
        {
            var failure = problem.SqlState switch
            {
                "K0403" => PreviewFailure.Forbidden,
                "K0404" => PreviewFailure.Missing,
                _ => PreviewFailure.Conflict
            };
            throw new PreviewFault(failure, problem.MessageText);
        }
        catch (PostgresException problem) when (problem.SqlState is "23505" or "23503" or "40001")
        {
            throw new PreviewFault(PreviewFailure.Conflict, "KH_IMPORT_EDITION_CONFLICT");
        }
        catch (NpgsqlException)
        {
            throw new PreviewFault(PreviewFailure.Unavailable, "KH_IMPORT_UNAVAILABLE");
        }
    }

    private static (string Name, object? Value)[] CommandParameters(Guid organization, ImportCommand command, string requestHash) =>
        [
            ("org", organization), ("source", command.Selection.SourceId), ("approval", command.ApprovalId),
            ("key", command.IdempotencyKey), ("hash", requestHash), ("commit", command.Selection.CommitSha),
            ("digest", command.PreviewSha256), ("paths", JsonSerializer.Serialize(command.Selection.Paths))
        ];

    private static T Parse<T>(string? result) where T : class =>
        result is not null && JsonSerializer.Deserialize<T>(result, JsonOptions) is { } typed
            ? typed : throw new PreviewFault(PreviewFailure.Unavailable, "KH_IMPORT_UNAVAILABLE");
}
