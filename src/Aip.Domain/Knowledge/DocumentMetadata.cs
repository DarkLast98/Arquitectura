namespace Aip.Modules.Knowledge.Domain;

public static class DocumentMetadata
{
    public static bool IsLanguage(string? value) => value is "es-CO" or "en-US";
    public static bool IsClassification(string? value) => value is "internal" or "confidential" or "restricted";

    internal static bool IsRequiredText(string? value) =>
        !string.IsNullOrWhiteSpace(value) && !value.Any(char.IsControl);
}

public sealed class KnowledgeDocument
{
    public Guid OrganizationId { get; }
    public Guid Id { get; }
    public string EditorialKey { get; }
    public Guid CategoryId { get; }
    public Guid OwnerSubjectId { get; }
    public string Classification { get; }

    public KnowledgeDocument(Guid organizationId, Guid id, string editorialKey, Guid categoryId,
        Guid ownerSubjectId, string classification)
    {
        if (organizationId == Guid.Empty || id == Guid.Empty || categoryId == Guid.Empty || ownerSubjectId == Guid.Empty)
            throw new KnowledgeValidationException("Invalid document identity");
        if (!DocumentMetadata.IsRequiredText(editorialKey) || !DocumentMetadata.IsClassification(classification))
            throw new KnowledgeValidationException("Invalid document metadata");

        OrganizationId = organizationId;
        Id = id;
        EditorialKey = editorialKey;
        CategoryId = categoryId;
        OwnerSubjectId = ownerSubjectId;
        Classification = classification;
    }
}

public sealed class KnowledgeVersion
{
    public Guid Id { get; }
    public Guid SyncRunId { get; }
    public string Title { get; }
    public string Risk { get; }
    public DocumentSnapshot Snapshot { get; }

    public KnowledgeVersion(Guid id, Guid syncRunId, string title, string risk, DocumentSnapshot snapshot)
    {
        if (id == Guid.Empty || syncRunId == Guid.Empty)
            throw new KnowledgeValidationException("Invalid version identity");
        if (!DocumentMetadata.IsRequiredText(title) || risk is not ("D0" or "D1" or "D2" or "D3" or "D4"))
            throw new KnowledgeValidationException("Invalid version metadata");

        Id = id;
        SyncRunId = syncRunId;
        Title = title;
        Risk = risk;
        Snapshot = snapshot;
    }
}
