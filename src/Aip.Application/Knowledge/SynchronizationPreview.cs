using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Aip.Modules.Knowledge.Domain;

namespace Aip.Modules.Knowledge;

public enum PreviewDisposition { New, Duplicate, Conflict, Quarantined }
public enum PreviewFailure { Invalid, Forbidden, Conflict, TooLarge, Unavailable, Missing }
public enum SourceOperation { Preview, Import }

public sealed class PreviewFault(PreviewFailure failure, string code) : Exception(code)
{
    public PreviewFailure Failure { get; } = failure;
    public string Code { get; } = code;
}

public sealed class PreviewSelection
{
    public Guid SourceId { get; }
    public string CommitSha { get; }
    public IReadOnlyList<string> Paths { get; }

    public PreviewSelection(Guid sourceId, string commitSha, IEnumerable<string> paths)
    {
        var ordered = paths.Take(21).Order(StringComparer.Ordinal).ToArray();
        if (sourceId == Guid.Empty || !GitDocument.IsObjectId(commitSha) || ordered.Length is < 1 or > 20
            || ordered.Distinct(StringComparer.Ordinal).Count() != ordered.Length
            || ordered.Any(path => !GitDocument.IsRelativePath(path) || !path.EndsWith(".md", StringComparison.OrdinalIgnoreCase)))
            throw new PreviewFault(PreviewFailure.Invalid, "KH_PREVIEW_SELECTION_INVALID");
        SourceId = sourceId;
        CommitSha = commitSha;
        Paths = Array.AsReadOnly(ordered);
    }
}

public sealed record PreviewSource(Guid Id, string Repository, string AuthorizedRef, string[] AllowedPrefixes,
    string? CredentialAlias, long Revision, long PolicyRevision);
public sealed record SourceFile(string Path, string? BlobSha, byte[]? Bytes, string? Rejection);
public sealed record EditorialMetadata(string EditorialKey, string Title, Guid Owner, string Category,
    string Version, string Language, string Classification, string Risk);
public sealed record PreviewCandidate(string Path, string? ContentSha256, EditorialMetadata? Metadata, string? Rejection,
    string? BlobSha = null, string? Markdown = null);
public sealed record PreviewItem(string Path, PreviewDisposition Disposition, string? ContentSha256, string? ErrorCode);
public sealed record PreviewResult(Guid SourceId, string CommitSha, string PreviewSha256,
    IReadOnlyList<PreviewItem> Items, bool CanExecute);
internal sealed record PreparedSynchronization(PreviewSource Source, PreviewResult Result, string CanonicalPreview,
    IReadOnlyList<PreviewCandidate> Candidates);

public interface IKnowledgePreviewStore
{
    Task<PreviewSource> Authorize(Guid actor, Guid organization, Guid sourceId, SourceOperation operation, CancellationToken cancellation);
    Task<IReadOnlyList<PreviewItem>> Evaluate(Guid actor, Guid organization, PreviewSource source,
        string commit, IReadOnlyList<PreviewCandidate> candidates, SourceOperation operation, CancellationToken cancellation);
}

public interface IKnowledgeGitSource
{
    Task<IReadOnlyList<SourceFile>> Read(PreviewSource source, PreviewSelection selection, CancellationToken cancellation);
}

public interface IEditorialMetadataReader
{
    EditorialMetadata? Read(string markdown);
}

public sealed class SynchronizationPreview(
    IKnowledgePreviewStore store, IKnowledgeGitSource git, IEditorialMetadataReader metadata)
{
    private const int MaxBatchBytes = 2 * 1024 * 1024;

    public async Task<PreviewResult> Run(Guid actor, Guid organization, PreviewSelection selection, CancellationToken cancellation) =>
        (await Prepare(actor, organization, selection, SourceOperation.Preview, cancellation)).Result;

    internal async Task<PreparedSynchronization> Prepare(Guid actor, Guid organization, PreviewSelection selection,
        SourceOperation operation, CancellationToken cancellation)
    {
        cancellation.ThrowIfCancellationRequested();
        var source = await store.Authorize(actor, organization, selection.SourceId, operation, cancellation);
        if (selection.Paths.Any(path => !source.AllowedPrefixes.Any(prefix =>
                GitDocument.IsRelativePath(prefix) && path.StartsWith(prefix + "/", StringComparison.Ordinal))))
            throw new PreviewFault(PreviewFailure.Forbidden, "KH_PREVIEW_PATH_DENIED");

        using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        budget.CancelAfter(TimeSpan.FromSeconds(30));
        IReadOnlyList<SourceFile> files;
        try { files = await git.Read(source, selection, budget.Token); }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        {
            throw new PreviewFault(PreviewFailure.Unavailable, "KH_GIT_TIMEOUT");
        }
        if (!files.Select(file => file.Path).SequenceEqual(selection.Paths, StringComparer.Ordinal))
            throw new PreviewFault(PreviewFailure.Unavailable, "KH_GIT_RESPONSE_INVALID");
        if (files.Sum(file => (long)(file.Bytes?.Length ?? 0)) > MaxBatchBytes)
            throw new PreviewFault(PreviewFailure.TooLarge, "KH_PREVIEW_BATCH_TOO_LARGE");

        var reviewed = FlagBatchConflicts(files.Select(Inspect).ToArray());
        cancellation.ThrowIfCancellationRequested();
        // Recheck the grant and source revisions with a fresh database transaction after reading Git.
        var items = await store.Evaluate(actor, organization, source, selection.CommitSha, reviewed, operation, cancellation);
        var canonical = PreviewDigest.Canonical(organization, source, selection.CommitSha, items);
        var result = new PreviewResult(source.Id, selection.CommitSha, PreviewDigest.Hash(canonical), items,
            items.All(item => item.Disposition is PreviewDisposition.New or PreviewDisposition.Duplicate));
        return new(source, result, canonical, reviewed);
    }

    private PreviewCandidate Inspect(SourceFile file)
    {
        if (file.Rejection is not null || file.BlobSha is null || file.Bytes is null)
            return new(file.Path, null, null, file.Rejection ?? "KH_FILE_UNAVAILABLE");
        VerifiedMarkdown content;
        try { content = GitDocument.Verify(file.BlobSha, file.Bytes); }
        catch (KnowledgeValidationException) { return new(file.Path, null, null, "KH_FILE_INTEGRITY_INVALID"); }
        var editorial = metadata.Read(content.Markdown);
        return editorial is null
            ? new(file.Path, content.Sha256, null, "KH_METADATA_INVALID")
            : new(file.Path, content.Sha256, editorial, null, file.BlobSha, content.Markdown);
    }

    private static PreviewCandidate[] FlagBatchConflicts(PreviewCandidate[] candidates)
    {
        var collisions = new HashSet<string>(StringComparer.Ordinal);
        var documents = candidates.Where(candidate => candidate.Metadata is not null)
            .GroupBy(candidate => candidate.Metadata!.EditorialKey, StringComparer.Ordinal);
        foreach (var document in documents)
        {
            var inconsistent = document.Select(item => (item.Metadata!.Owner, item.Metadata.Category, item.Metadata.Classification))
                .Distinct().Skip(1).Any();
            var rejected = inconsistent
                ? document
                : document.GroupBy(item => (item.Metadata!.Language, item.Metadata.Version))
                    .Where(editions => editions.Count() > 1).SelectMany(editions => editions);
            collisions.UnionWith(rejected.Select(item => item.Path));
        }
        return candidates.Select(candidate => collisions.Contains(candidate.Path)
            ? candidate with { Rejection = "KH_BATCH_EDITION_CONFLICT" }
            : candidate).ToArray();
    }
}

public static class PreviewDigest
{
    public static string Create(Guid organization, PreviewSource source, string commit, IEnumerable<PreviewItem> items) =>
        Hash(Canonical(organization, source, commit, items));

    internal static string Hash(string canonical) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));

    internal static string Canonical(Guid organization, PreviewSource source, string commit, IEnumerable<PreviewItem> items)
    {
        // This representation binds approvals; it is distinct from the HTTP response.
        using var canonical = new MemoryStream();
        using (var json = new Utf8JsonWriter(canonical, new JsonWriterOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            json.WriteStartObject();
            json.WriteString("commit_sha", commit);
            json.WriteStartArray("items");
            foreach (var item in items.OrderBy(item => item.Path, StringComparer.Ordinal))
            {
                json.WriteStartObject();
                json.WriteString("content_sha256", item.ContentSha256);
                json.WriteString("disposition", Name(item.Disposition));
                json.WriteString("path", item.Path);
                json.WriteEndObject();
            }
            json.WriteEndArray();
            json.WriteString("organization_id", organization);
            json.WriteNumber("policy_revision", source.PolicyRevision);
            json.WriteString("source_id", source.Id);
            json.WriteNumber("source_revision", source.Revision);
            json.WriteEndObject();
        }
        return Encoding.UTF8.GetString(canonical.ToArray());
    }

    public static string Name(PreviewDisposition disposition) => disposition.ToString().ToLowerInvariant();
}
