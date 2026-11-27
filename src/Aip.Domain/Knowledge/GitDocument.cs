using System.Security.Cryptography;
using System.Text;

namespace Aip.Modules.Knowledge.Domain;

public sealed record VerifiedMarkdown(string Markdown, string Sha256);

public static class GitDocument
{
    public const int MaxBytes = 256 * 1024;

    public static bool IsObjectId(string? value) => value is { Length: 40 }
        && value.All(c => c is (>= '0' and <= '9') or (>= 'a' and <= 'f'));

    public static bool IsRelativePath(string? path) => !string.IsNullOrEmpty(path) && path.Length <= 512
        && !path.Contains('\\') && !path.Any(char.IsControl)
        && !path.Split('/').Any(segment => segment is "" or "." or "..");

    public static VerifiedMarkdown Verify(string blob, byte[]? bytes)
    {
        if (bytes is null)
            throw new KnowledgeValidationException("Missing snapshot");
        if (bytes.Length > MaxBytes)
            throw new KnowledgeValidationException("Snapshot too large");
        // Both hashes and the decoded snapshot describe the same private copy.
        var payload = bytes.ToArray();
        using var gitHash = IncrementalHash.CreateHash(HashAlgorithmName.SHA1);
        gitHash.AppendData(Encoding.ASCII.GetBytes(FormattableString.Invariant($"blob {payload.Length}\0")));
        gitHash.AppendData(payload);
        if (!string.Equals(Convert.ToHexStringLower(gitHash.GetHashAndReset()), blob, StringComparison.Ordinal))
            throw new KnowledgeValidationException("Source blob mismatch");
        string markdown;
        try { markdown = new UTF8Encoding(false, true).GetString(payload); }
        catch (DecoderFallbackException) { throw new KnowledgeValidationException("Invalid UTF-8"); }
        if (markdown.Contains('\0'))
            throw new KnowledgeValidationException("Invalid text");
        return new(markdown, Convert.ToHexStringLower(SHA256.HashData(payload)));
    }
}
