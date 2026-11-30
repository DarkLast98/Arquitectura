using System.Security.Cryptography;
using System.Text;
using Aip.Modules.Knowledge;
using Xunit;

namespace Aip.Application.Tests;

public sealed class KnowledgePreviewTests
{
    private static readonly Guid Actor = Guid.NewGuid();
    private static readonly Guid Tenant = Guid.NewGuid();
    private static readonly string Commit = new('a', 40);

    [Theory]
    [InlineData("../a.md")]
    [InlineData("docs//a.md")]
    [InlineData("docs/a.pdf")]
    public void InvalidPathsFailBeforeReading(string path)
    {
        var error = Assert.Throws<PreviewFault>(() => new PreviewSelection(Guid.NewGuid(), Commit, [path]));
        Assert.Equal(PreviewFailure.Invalid, error.Failure);
    }

    [Fact]
    public async Task UnauthorizedPrefixDoesNotReadGit()
    {
        var ports = new PreviewPorts();
        var service = new SynchronizationPreview(ports, ports, ports);
        var error = await Assert.ThrowsAsync<PreviewFault>(() =>
            service.Run(Actor, Tenant, new(ports.Source.Id, Commit, ["docs-other/a.md"]), CancellationToken.None));
        Assert.Equal(PreviewFailure.Forbidden, error.Failure);
        Assert.Equal(["authorize"], ports.Calls);
    }

    [Fact]
    public async Task FilesWithTheSameEditionConflictAndDigestIsStable()
    {
        var ports = new PreviewPorts();
        var service = new SynchronizationPreview(ports, ports, ports);
        var first = await service.Run(Actor, Tenant, new(ports.Source.Id, Commit, ["docs/b.md", "docs/a.md"]), CancellationToken.None);
        var second = await service.Run(Actor, Tenant, new(ports.Source.Id, Commit, ["docs/a.md", "docs/b.md"]), CancellationToken.None);
        Assert.Equal(["authorize", "git", "evaluate", "authorize", "git", "evaluate"], ports.Calls);
        Assert.All(first.Items, item => Assert.Equal(PreviewDisposition.Conflict, item.Disposition));
        Assert.False(first.CanExecute);
        Assert.Equal(first.PreviewSha256, second.PreviewSha256);
        Assert.NotEqual(first.PreviewSha256, PreviewDigest.Create(Tenant, ports.Source with { PolicyRevision = 2 }, Commit, first.Items));
    }

    [Fact]
    public async Task RetryReturnsPreviousRunWhenConcurrentImportChangesThePreview()
    {
        var ports = new PreviewPorts(PreviewDisposition.Duplicate);
        var completed = new SynchronizationResult(Guid.NewGuid(), "succeeded", Commit, "synthetic", 1, 0, null);
        var store = new ImportChecks(null, completed);
        var service = new SynchronizationImport(new SynchronizationPreview(ports, ports, ports), store);
        var selection = new PreviewSelection(ports.Source.Id, Commit, ["docs/a.md"]);
        var approvedHash = PreviewDigest.Create(Tenant, ports.Source, Commit,
            [new("docs/a.md", PreviewDisposition.New, Convert.ToHexStringLower(SHA256.HashData("synthetic"u8)), null)]);
        var command = new ImportCommand(selection, Guid.NewGuid(), Guid.NewGuid(), approvedHash);

        var retry = await service.Run(Actor, Tenant, command, "retry", CancellationToken.None);

        Assert.Equal(new ImportOutcome(completed, Created: false), retry);
        Assert.Equal(["authorize", "git", "evaluate"], ports.Calls);
    }

    private sealed class PreviewPorts(PreviewDisposition disposition = PreviewDisposition.Conflict)
        : IKnowledgePreviewStore, IKnowledgeGitSource, IEditorialMetadataReader
    {
        public List<string> Calls { get; } = [];
        public PreviewSource Source { get; } = new(Guid.NewGuid(), "https://github.com/aip-test/demo", "refs/heads/main",
            ["docs"], null, 1, 1);

        public Task<PreviewSource> Authorize(Guid actor, Guid organization, Guid sourceId, SourceOperation operation, CancellationToken cancellation)
        {
            Calls.Add("authorize");
            return Task.FromResult(Source);
        }

        public Task<IReadOnlyList<SourceFile>> Read(PreviewSource source, PreviewSelection selection, CancellationToken cancellation)
        {
            Calls.Add("git");
            var bytes = Encoding.UTF8.GetBytes("synthetic");
            var header = Encoding.ASCII.GetBytes($"blob {bytes.Length}\0");
            var sha = Convert.ToHexStringLower(SHA1.HashData(header.Concat(bytes).ToArray()));
            return Task.FromResult<IReadOnlyList<SourceFile>>(
                selection.Paths.Select(path => new SourceFile(path, sha, bytes, null)).ToArray());
        }

        public EditorialMetadata Read(string markdown) => new("edition", "Synthetic", Actor, "guides", "1.0", "en-US", "internal", "D0");

        public Task<IReadOnlyList<PreviewItem>> Evaluate(Guid actor, Guid organization, PreviewSource source,
            string commit, IReadOnlyList<PreviewCandidate> candidates, SourceOperation operation, CancellationToken cancellation)
        {
            Calls.Add("evaluate");
            if (disposition == PreviewDisposition.Conflict)
                Assert.All(candidates, candidate => Assert.Equal("KH_BATCH_EDITION_CONFLICT", candidate.Rejection));
            return Task.FromResult<IReadOnlyList<PreviewItem>>(candidates.Select(candidate =>
                new PreviewItem(candidate.Path, disposition, candidate.ContentSha256, candidate.Rejection)).ToArray());
        }
    }

    private sealed class ImportChecks(params SynchronizationResult?[] responses) : IKnowledgeImportStore
    {
        private readonly Queue<SynchronizationResult?> pending = new(responses);

        public Task<SynchronizationResult?> Check(Guid actor, Guid organization, ImportCommand command, string requestHash,
            CancellationToken cancellation) => Task.FromResult(pending.Dequeue());

        public Task<ImportReservation> Reserve(Guid actor, Guid organization, ImportCommand command, string requestHash,
            PreviewSource source, string canonicalPreview, IReadOnlyList<PreviewItem> items, string correlationId,
            CancellationToken cancellation) => throw new NotSupportedException();

        public Task<SynchronizationResult> Complete(Guid actor, Guid organization, Guid runId, Guid fence,
            IReadOnlyList<PreviewCandidate> candidates, CancellationToken cancellation) => throw new NotSupportedException();

        public Task RecordFailure(Guid actor, Guid organization, Guid runId, Guid fence, string errorCode,
            CancellationToken cancellation) => throw new NotSupportedException();

        public Task<SynchronizationResult> Get(Guid actor, Guid organization, Guid runId, CancellationToken cancellation)
            => throw new NotSupportedException();

        public Task<KnowledgeDirectory<ImportApprovalChoice>> Approvals(Guid actor, Guid organization, int limit, int offset,
            CancellationToken cancellation) => throw new NotSupportedException();

        public Task<ImportRunDetails> Details(Guid actor, Guid organization, Guid id, bool byApproval,
            CancellationToken cancellation) => throw new NotSupportedException();
    }
}
