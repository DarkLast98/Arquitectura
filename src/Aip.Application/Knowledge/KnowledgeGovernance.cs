using Aip.Modules.IdentityAccess;

namespace Aip.Modules.Knowledge;

public enum GovernanceOperation { Review, Approve, Publish, RevokeApproval, RevokePublication }
public enum GovernanceFailure { Missing, Forbidden, Conflict, Stale, Unavailable }

public sealed class GovernanceFault(GovernanceFailure failure, string code) : Exception(code)
{
    public GovernanceFailure Failure { get; } = failure;
    public string Code { get; } = code;
}

public sealed record GovernanceCommand(Guid DocumentId, Guid VersionId, int Revision, GovernanceOperation Operation,
    string? Evidence = null, string? Verdict = null, Guid? RecordId = null, string? Reason = null);
public sealed record GovernanceResult(Guid Id, Guid VersionId, int Revision, string State);
public sealed record GovernanceControls(Guid VersionId, int Revision, bool Review, Guid? ApprovalReviewId,
    Guid? PublicationApprovalId, Guid? RevokeApprovalId, Guid? RevokePublicationId);
public sealed record KnowledgeAuditQuery(int Limit, int Offset, string? Operation, Guid? ResourceId, Guid? ActorId,
    DateTimeOffset? From, DateTimeOffset? To);
public sealed record KnowledgeAuditEvent(Guid Id, Guid ActorId, string Operation, string ResourceKind, Guid ResourceId,
    string CorrelationId, DateTimeOffset OccurredAt, IReadOnlyList<string> ChangedFields);
public sealed record KnowledgeAuditPage(IReadOnlyList<KnowledgeAuditEvent> Items, int Total, int Limit, int Offset);

public interface IKnowledgeGovernance
{
    Task<GovernanceResult> Apply(GovernanceCommand command, string correlationId, CancellationToken cancellation);
    Task<GovernanceControls> Controls(Guid documentId, Guid versionId, CancellationToken cancellation);
    Task<KnowledgeAuditPage> Audit(KnowledgeAuditQuery query, CancellationToken cancellation);
}

public sealed class KnowledgeGovernance(OrganizationAccess access, IKnowledgeGovernance store)
{
    public async Task<GovernanceControls> Controls(Guid actor, Guid organization, Guid documentId, Guid versionId,
        CancellationToken cancellation)
    {
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var result = await store.Controls(documentId, versionId, cancellation);
        await access.Commit();
        return result;
    }

    public async Task<GovernanceResult> Apply(Guid actor, Guid organization, GovernanceCommand command, string correlationId,
        CancellationToken cancellation)
    {
        await access.Authorize(actor, organization, write: true, adminOnly: false);
        var result = await store.Apply(command, correlationId, cancellation);
        await access.Commit();
        return result;
    }

    public async Task<KnowledgeAuditPage> Audit(Guid actor, Guid organization, KnowledgeAuditQuery query,
        CancellationToken cancellation)
    {
        await access.Authorize(actor, organization, write: false, adminOnly: true);
        var page = await store.Audit(query, cancellation);
        await access.Commit();
        return page;
    }
}
