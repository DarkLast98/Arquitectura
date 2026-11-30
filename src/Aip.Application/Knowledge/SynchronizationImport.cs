using System.Security.Cryptography;
using System.Text.Json;
using Aip.Modules.IdentityAccess;

namespace Aip.Modules.Knowledge;

public sealed class ImportCommand
{
    public PreviewSelection Selection { get; }
    public Guid ApprovalId { get; }
    public Guid IdempotencyKey { get; }
    public string PreviewSha256 { get; }

    public ImportCommand(PreviewSelection selection, Guid approvalId, Guid idempotencyKey, string previewSha256)
    {
        if (approvalId == Guid.Empty || idempotencyKey == Guid.Empty || previewSha256.Length != 64
            || !previewSha256.All(c => c is (>= '0' and <= '9') or (>= 'a' and <= 'f')))
            throw new PreviewFault(PreviewFailure.Invalid, "KH_IMPORT_REQUEST_INVALID");

        Selection = selection;
        ApprovalId = approvalId;
        IdempotencyKey = idempotencyKey;
        PreviewSha256 = previewSha256;
    }

    internal string Fingerprint()
    {
        var canonical = JsonSerializer.SerializeToUtf8Bytes(new
        {
            ApprovalId,
            Selection.CommitSha,
            Selection.Paths,
            PreviewSha256,
            Selection.SourceId
        });
        return Convert.ToHexStringLower(SHA256.HashData(canonical));
    }
}

public sealed record SynchronizationResult(Guid Id, string State, string CommitSha, string CorrelationId,
    int ImportedCount, int DuplicateCount, string? ErrorCode);
public sealed record ImportReservation(SynchronizationResult Result, Guid? Fence);
public sealed record ImportOutcome(SynchronizationResult Result, bool Created);
public sealed record ImportApprovalChoice(Guid Id, Guid SourceId, string Repository, string AuthorizedRef, string CommitSha,
    string PreviewSha256, IReadOnlyList<string> Paths, DateTimeOffset ApprovedAt, DateTimeOffset ExpiresAt);
public sealed record ImportRunItem(string Path, string State, string? ContentSha256, string? ErrorCode);
public sealed record ImportRunDetails(SynchronizationResult Result, string PreviewSha256, IReadOnlyList<ImportRunItem> Items);

public interface IKnowledgeImportStore
{
    Task<SynchronizationResult?> Check(Guid actor, Guid organization, ImportCommand command, string requestHash,
        CancellationToken cancellation);
    Task<ImportReservation> Reserve(Guid actor, Guid organization, ImportCommand command, string requestHash,
        PreviewSource source, string canonicalPreview, IReadOnlyList<PreviewItem> items, string correlationId,
        CancellationToken cancellation);
    Task<SynchronizationResult> Complete(Guid actor, Guid organization, Guid runId, Guid fence,
        IReadOnlyList<PreviewCandidate> candidates, CancellationToken cancellation);
    Task RecordFailure(Guid actor, Guid organization, Guid runId, Guid fence, string errorCode, CancellationToken cancellation);
    Task<SynchronizationResult> Get(Guid actor, Guid organization, Guid runId, CancellationToken cancellation);
    Task<KnowledgeDirectory<ImportApprovalChoice>> Approvals(Guid actor, Guid organization, int limit, int offset,
        CancellationToken cancellation);
    Task<ImportRunDetails> Details(Guid actor, Guid organization, Guid id, bool byApproval, CancellationToken cancellation);
}

public sealed class SynchronizationImport(SynchronizationPreview preview, IKnowledgeImportStore store)
{
    public Task<KnowledgeDirectory<ImportApprovalChoice>> Approvals(Guid actor, Guid organization, int limit, int offset,
        CancellationToken cancellation) => store.Approvals(actor, organization, limit, offset, cancellation);

    public Task<ImportRunDetails> Details(Guid actor, Guid organization, Guid id, bool byApproval, CancellationToken cancellation) =>
        store.Details(actor, organization, id, byApproval, cancellation);

    public async Task<ImportOutcome> Run(Guid actor, Guid organization, ImportCommand command, string correlationId,
        CancellationToken cancellation)
    {
        var requestHash = command.Fingerprint();
        var existing = await store.Check(actor, organization, command, requestHash, cancellation);
        if (existing is not null)
            return new(existing, false);

        PreparedSynchronization prepared;
        try
        {
            prepared = await preview.Prepare(actor, organization, command.Selection, SourceOperation.Import, cancellation);
            if (!string.Equals(command.PreviewSha256, prepared.Result.PreviewSha256, StringComparison.Ordinal))
                throw new PreviewFault(PreviewFailure.Conflict, "KH_IMPORT_PREVIEW_CHANGED");
            if (prepared.Result.Items.Any(item => item.Disposition == PreviewDisposition.Conflict))
                throw new PreviewFault(PreviewFailure.Conflict, "KH_IMPORT_EDITION_CONFLICT");
        }
        catch (PreviewFault)
        {
            // A concurrent retry can complete while Git is read and change the preview to duplicate.
            existing = await store.Check(actor, organization, command, requestHash, cancellation);
            if (existing is not null)
                return new(existing, false);
            throw;
        }

        var reservation = await store.Reserve(actor, organization, command, requestHash, prepared.Source,
            prepared.CanonicalPreview, prepared.Result.Items, correlationId, cancellation);
        if (reservation.Fence is not Guid fence)
            return new(reservation.Result, false);

        try
        {
            IReadOnlyList<PreviewCandidate> candidates = prepared.Result.CanExecute ? prepared.Candidates : [];
            var result = await store.Complete(actor, organization, reservation.Result.Id, fence, candidates, cancellation);
            return new(result, true);
        }
        catch (Exception error) when (error is PreviewFault or AccessFault or OperationCanceledException)
        {
            // A separate transaction records terminal failure after the work has rolled back.
            using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            try
            {
                await store.RecordFailure(actor, organization, reservation.Result.Id, fence,
                    error switch
                    {
                        PreviewFault fault => fault.Code,
                        AccessFault => "KH_IMPORT_APPROVAL_INVALID",
                        _ => "KH_IMPORT_INTERRUPTED"
                    }, cleanup.Token);
            }
            catch (Exception failedCleanup) when (failedCleanup is PreviewFault or OperationCanceledException)
            {
                // The lease allows a later authorized POST to reconcile an unreachable database.
            }
            throw;
        }
    }

    public Task<SynchronizationResult> Get(Guid actor, Guid organization, Guid runId, CancellationToken cancellation) =>
        store.Get(actor, organization, runId, cancellation);
}
