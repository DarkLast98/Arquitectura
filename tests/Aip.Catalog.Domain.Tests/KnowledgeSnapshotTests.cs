using System.Security.Cryptography;
using System.Text;
using Aip.Modules.Knowledge.Domain;
using Xunit;

namespace Aip.Catalog.Domain.Tests;

public class KnowledgeSnapshotTests
{
    private static readonly Guid Org = Guid.NewGuid(), Doc = Guid.NewGuid(), Source = Guid.NewGuid();
    private static readonly string Commit = new('a', 40);
    private static string Blob(byte[] bytes) => Convert.ToHexStringLower(SHA1.HashData(
        Encoding.ASCII.GetBytes($"blob {bytes.Length}\0").Concat(bytes).ToArray()));
    private static DocumentSnapshot Create(byte[] bytes, string path = "docs/example.md",
        string language = "es-CO", string classification = "internal", string? blob = null)
        => DocumentSnapshot.Create(Org, Doc, Source, "1.0", language, classification, Commit,
            blob ?? Blob(bytes), path, bytes);

    [Fact]
    public void ExactBytesAreVerifiedAndSnapshotIsImmutable()
    {
        var bytes = Encoding.UTF8.GetBytes("# Synthetic\n");
        var snapshot = Create(bytes);
        Assert.Equal(Org, snapshot.OrganizationId);
        Assert.Equal(Commit, snapshot.CommitSha);
        Assert.Equal(Blob(bytes), snapshot.BlobSha);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(bytes)), snapshot.Sha256);
        bytes[0] = 0;
        Assert.Equal("# Synthetic\n", snapshot.Markdown);
    }

    [Theory]
    [InlineData("../secret.md")]
    [InlineData("/absolute.md")]
    [InlineData("a//b.md")]
    [InlineData("a/./b.md")]
    [InlineData("a\\b.md")]
    public void TraversalAndInvalidPathsAreRejected(string path)
        => Assert.Throws<KnowledgeValidationException>(() => Create([65], path));

    [Fact]
    public void InvalidBlobEncodingAndSizeAreRejected()
    {
        Assert.Throws<KnowledgeValidationException>(() => Create([65], blob: new string('0', 40)));
        Assert.Throws<KnowledgeValidationException>(() => Create([0xff]));
        Assert.Throws<KnowledgeValidationException>(() => Create([0]));
        Assert.Throws<KnowledgeValidationException>(() => Create(new byte[256 * 1024 + 1]));
    }

    [Theory]
    [InlineData("en", "internal")]
    [InlineData("es-CO", "public")]
    public void InvalidMetadataIsRejected(string language, string classification)
        => Assert.Throws<KnowledgeValidationException>(() => Create([65], language: language, classification: classification));

    [Theory]
    [InlineData(null)]
    [InlineData("invalid")]
    [InlineData("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")]
    public void InvalidCommitIsAValidationError(string? commit)
        => Assert.Throws<KnowledgeValidationException>(() =>
            DocumentSnapshot.Create(Org, Doc, Source, "1.0", "es-CO", "internal", commit, Blob([65]), "docs/example.md", [65]));

    [Fact]
    public void MissingContentIsAValidationError()
        => Assert.Throws<KnowledgeValidationException>(() =>
            DocumentSnapshot.Create(Org, Doc, Source, "1.0", "es-CO", "internal", Commit, Blob([]), "docs/example.md", null));

    [Fact]
    public void Utf8BomAndLineEndingsArePreserved()
    {
        var bytes = new UTF8Encoding(encoderShouldEmitUTF8Identifier: true).GetPreamble()
            .Concat(Encoding.UTF8.GetBytes("## Documento sintético\r\n")).ToArray();
        var snapshot = Create(bytes);
        Assert.Equal("\uFEFF## Documento sintético\r\n", snapshot.Markdown);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(bytes)), snapshot.Sha256);
    }
}
