namespace Aip.Modules.Knowledge.Domain;

// Pure domain invariants. No source retrieval, authorization enforcement or publication side effects.
public sealed class KnowledgeValidationException(string message) : Exception(message);

public sealed class DocumentSnapshot
{
    public Guid OrganizationId { get; }
    public Guid DocumentId { get; }
    public Guid SourceId { get; }
    public string EditorialVersion { get; }
    public string Language { get; }
    public string Classification { get; }
    public string CommitSha { get; }
    public string BlobSha { get; }
    public string Path { get; }
    public string Sha256 { get; }
    public string Markdown { get; }

    private DocumentSnapshot(Guid org, Guid document, Guid source, string version, string language,
        string classification, string commit, string blob, string path, string hash, string markdown)
    {
        OrganizationId = org;
        DocumentId = document;
        SourceId = source;
        EditorialVersion = version;
        Language = language;
        Classification = classification;
        CommitSha = commit;
        BlobSha = blob;
        Path = path;
        Sha256 = hash;
        Markdown = markdown;
    }

    public static DocumentSnapshot Create(Guid org, Guid document, Guid source, string version,
        string language, string classification, string? commit, string? blob, string path, byte[]? bytes)
    {
        if (org == Guid.Empty || document == Guid.Empty || source == Guid.Empty)
            throw new KnowledgeValidationException("Invalid identity");
        if (string.IsNullOrWhiteSpace(version) || version.Length > 128 || version.Any(char.IsControl))
            throw new KnowledgeValidationException("Invalid editorial version");
        if (!DocumentMetadata.IsLanguage(language) || !DocumentMetadata.IsClassification(classification))
            throw new KnowledgeValidationException("Invalid metadata");
        if (commit is null || blob is null || !GitDocument.IsObjectId(commit) || !GitDocument.IsObjectId(blob))
            throw new KnowledgeValidationException("Invalid source identity");
        if (!GitDocument.IsRelativePath(path))
            throw new KnowledgeValidationException("Invalid source path");
        var content = GitDocument.Verify(blob, bytes);
        return new(org, document, source, version, language, classification, commit, blob, path, content.Sha256, content.Markdown);
    }
}
