using System.Text.Json;
using Aip.Modules.Knowledge;
using Npgsql;

namespace Aip.Infrastructure.Postgres;

public sealed class PostgresKnowledgeGovernance(DbSession db) : IKnowledgeGovernance
{
    public Task<GovernanceControls> Controls(Guid documentId, Guid versionId, CancellationToken cancellation) =>
        Query<GovernanceControls>("SELECT knowledge.portal_governance_controls(@org,@document,@version)::text", cancellation,
            ("org", db.OrganizationId), ("document", documentId), ("version", versionId));

    public Task<GovernanceResult> Apply(GovernanceCommand command, string correlationId, CancellationToken cancellation) =>
        Query<GovernanceResult>("""
            SELECT knowledge.govern_version(@org, @document, @version, @revision, @operation,
                @record::uuid, @evidence::text, @verdict::text, @reason::text, @correlation)::text
            """, cancellation, ("org", db.OrganizationId), ("document", command.DocumentId), ("version", command.VersionId),
            ("revision", command.Revision), ("operation", Name(command.Operation)), ("record", command.RecordId),
            ("evidence", command.Evidence), ("verdict", command.Verdict), ("reason", command.Reason),
            ("correlation", correlationId));

    public Task<KnowledgeAuditPage> Audit(KnowledgeAuditQuery query, CancellationToken cancellation) =>
        Query<KnowledgeAuditPage>("""
            SELECT knowledge.audit_page(@org,@limit,@offset,@operation::text,@resource::uuid,@actor::uuid,
                @since::timestamptz,@until::timestamptz)::text
            """, cancellation, ("org", db.OrganizationId), ("limit", query.Limit), ("offset", query.Offset),
            ("operation", query.Operation), ("resource", query.ResourceId), ("actor", query.ActorId),
            ("since", query.From?.UtcDateTime), ("until", query.To?.UtcDateTime));

    private async Task<T> Query<T>(string sql, CancellationToken cancellation, params (string Name, object? Value)[] parameters)
    {
        try
        {
            await using var command = db.Command(sql, parameters);
            command.CommandTimeout = 15;
            var value = await command.ExecuteScalarAsync(cancellation) as string;
            return value is not null && JsonSerializer.Deserialize<T>(value, JsonOptions) is { } result
                ? result : throw new GovernanceFault(GovernanceFailure.Unavailable, "KH_GOVERNANCE_UNAVAILABLE");
        }
        catch (PostgresException problem) when (problem.SqlState is "K0403" or "K0404" or "K0409" or "K0412")
        {
            var failure = problem.SqlState switch
            {
                "K0403" => GovernanceFailure.Forbidden,
                "K0404" => GovernanceFailure.Missing,
                "K0412" => GovernanceFailure.Stale,
                _ => GovernanceFailure.Conflict
            };
            throw new GovernanceFault(failure, problem.MessageText);
        }
        catch (PostgresException problem) when (problem.SqlState is "23505" or "40001" or "40P01")
        {
            throw new GovernanceFault(GovernanceFailure.Conflict, "KH_GOVERNANCE_CONFLICT");
        }
        catch (NpgsqlException)
        {
            throw new GovernanceFault(GovernanceFailure.Unavailable, "KH_GOVERNANCE_UNAVAILABLE");
        }
    }

    private static string Name(GovernanceOperation operation) => operation switch
    {
        GovernanceOperation.Review => "review",
        GovernanceOperation.Approve => "approve",
        GovernanceOperation.Publish => "publish",
        GovernanceOperation.RevokeApproval => "revoke_approval",
        GovernanceOperation.RevokePublication => "revoke_publication",
        _ => throw new ArgumentOutOfRangeException(nameof(operation))
    };

    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };
}
