using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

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
        OrganizationId = org; DocumentId = document; SourceId = source;
        EditorialVersion = version; Language = language; Classification = classification;
        CommitSha = commit; BlobSha = blob; Path = path; Sha256 = hash; Markdown = markdown;
    }

    public static DocumentSnapshot Create(Guid org, Guid document, Guid source, string version,
        string language, string classification, string commit, string blob, string path, byte[] bytes)
    {
        if (org == Guid.Empty || document == Guid.Empty || source == Guid.Empty)
            throw new KnowledgeValidationException("Invalid identity");
        if (string.IsNullOrWhiteSpace(version) || version.Length > 128 || version.Any(char.IsControl))
            throw new KnowledgeValidationException("Invalid editorial version");
        if (language is not ("es-CO" or "en-US") ||
            classification is not ("internal" or "confidential" or "restricted"))
            throw new KnowledgeValidationException("Invalid metadata");
        if (!Regex.IsMatch(commit, "\\A[a-f0-9]{40}\\z") || !Regex.IsMatch(blob, "\\A[a-f0-9]{40}\\z"))
            throw new KnowledgeValidationException("Invalid source identity");
        if (string.IsNullOrEmpty(path) || path.Length > 512 || path.Contains('\\') ||
            path.Any(char.IsControl) || path.Split('/').Any(s => s is "" or "." or ".."))
            throw new KnowledgeValidationException("Invalid source path");
        if (bytes.Length > 256 * 1024)
            throw new KnowledgeValidationException("Snapshot too large");
        // Take a private copy so a caller cannot mutate bytes during validation.
        var payload = bytes.ToArray();
        var gitHeader = Encoding.ASCII.GetBytes($"blob {payload.Length}\0");
        var gitBytes = new byte[gitHeader.Length + payload.Length];
        gitHeader.CopyTo(gitBytes, 0); payload.CopyTo(gitBytes, gitHeader.Length);
        if (!string.Equals(Convert.ToHexStringLower(SHA1.HashData(gitBytes)), blob, StringComparison.Ordinal))
            throw new KnowledgeValidationException("Source blob mismatch");
        string markdown;
        try { markdown = new UTF8Encoding(false, true).GetString(payload); }
        catch (DecoderFallbackException) { throw new KnowledgeValidationException("Invalid UTF-8"); }
        if (markdown.Contains('\0')) throw new KnowledgeValidationException("Invalid text");
        return new(org, document, source, version, language, classification, commit, blob, path,
            Convert.ToHexStringLower(SHA256.HashData(payload)), markdown);
    }
}
