using Aip.Modules.IdentityAccess;
using Aip.Modules.Knowledge.Domain;

namespace Aip.Modules.Knowledge;

public enum KnowledgeView { Published, Management }

public sealed record DocumentReadOptions(KnowledgeView View, string? Language);
public sealed record DocumentQuery(DocumentReadOptions Options, int Limit, int Offset, string? Search,
    Guid? CategoryId, Guid? CollectionId, KnowledgeListing Listing = KnowledgeListing.Documents);

public record DocumentSummary(Guid Id, string Title, Guid CategoryId, string Language, Guid VersionId,
    string VersionLabel, string Classification, string Status);
public sealed record DocumentSource(string Repository, string CommitSha, string Path, string Sha256);
public sealed record DocumentDetail(Guid Id, string Title, Guid CategoryId, string Language, Guid VersionId,
    string VersionLabel, string Classification, string Status, string Markdown, DocumentSource Source,
    int Revision, string? FallbackLanguage)
    : DocumentSummary(Id, Title, CategoryId, Language, VersionId, VersionLabel, Classification, Status);
public sealed record DocumentPage(IReadOnlyList<DocumentSummary> Items, int Total, int Limit, int Offset);
public sealed record DocumentReference(string RelationType, string TargetKind, Guid TargetId);
public sealed record ReferencePage(IReadOnlyList<DocumentReference> Items, int Total, int Limit, int Offset);

public interface IKnowledgeDocuments
{
    Task<DocumentPage> List(DocumentQuery query);
    Task<DocumentPage?> Versions(Guid documentId, DocumentReadOptions options, int limit, int offset);
    Task<DocumentDetail?> Find(Guid documentId, DocumentReadOptions options, Guid? versionId = null);
    Task<ReferencePage?> References(Guid documentId, DocumentReadOptions options, int limit, int offset);
}

public interface IKnowledgeSnapshots
{
    Task AddDocument(KnowledgeDocument document);
    Task Append(KnowledgeVersion version, string correlationId);
}

public sealed class KnowledgeDocuments(OrganizationAccess access, IKnowledgeDocuments documents)
{
    public async Task<DocumentPage> List(Guid actor, Guid organization, DocumentQuery query)
    {
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var result = await documents.List(query);
        await access.Commit();
        return result;
    }

    public async Task<DocumentPage?> Versions(Guid actor, Guid organization, Guid documentId,
        DocumentReadOptions options, int limit, int offset)
    {
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var result = await documents.Versions(documentId, options, limit, offset);
        await access.Commit();
        return result;
    }

    public async Task<DocumentDetail?> Find(Guid actor, Guid organization, Guid documentId, DocumentReadOptions options,
        Guid? versionId = null)
    {
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var result = await documents.Find(documentId, options, versionId);
        await access.Commit();
        return result;
    }

    public async Task<ReferencePage?> References(Guid actor, Guid organization, Guid documentId,
        DocumentReadOptions options, int limit, int offset)
    {
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var result = await documents.References(documentId, options, limit, offset);
        await access.Commit();
        return result;
    }
}
