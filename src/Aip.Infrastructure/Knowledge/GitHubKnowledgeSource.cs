using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Aip.Modules.Knowledge;
using Aip.Modules.Knowledge.Domain;

namespace Aip.Infrastructure.Knowledge;

public sealed class GitHubKnowledgeSource(HttpClient http, Func<string, string?> credential) : IKnowledgeGitSource
{
    private const int MaxJsonBytes = 8 * 1024 * 1024;

    public async Task<IReadOnlyList<SourceFile>> Read(PreviewSource source, PreviewSelection selection, CancellationToken cancellation)
    {
        var repository = Repository(source.Repository);
        var reference = Reference(source.AuthorizedRef);
        string? token = null;
        if (source.CredentialAlias is { } alias)
        {
            if (alias.Length == 0 || !alias.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-'))
                throw Failure("KH_GIT_SOURCE_MISCONFIGURED");
            token = credential(alias);
            if (string.IsNullOrWhiteSpace(token))
                throw Failure("KH_GIT_CREDENTIAL_UNAVAILABLE");
        }

        try
        {
            var tip = await ResolveRef(repository, reference, token, cancellation);
            if (tip != selection.CommitSha)
            {
                using var comparison = await Get(repository, $"/compare/{selection.CommitSha}...{tip}?per_page=1", token, cancellation, missingCommit: true);
                if (comparison.RootElement.GetProperty("status").GetString() is not ("ahead" or "identical"))
                    throw new PreviewFault(PreviewFailure.Conflict, "KH_GIT_COMMIT_OUTSIDE_REF");
            }

            using var commit = await Get(repository, "/git/commits/" + selection.CommitSha, token, cancellation, missingCommit: true);
            var header = commit.RootElement;
            if (ObjectId(header) != selection.CommitSha)
                throw Failure("KH_GIT_RESPONSE_INVALID");
            var root = ObjectId(header.GetProperty("tree"));
            var cache = new Dictionary<string, Dictionary<string, TreeEntry>>(StringComparer.Ordinal);
            var results = new List<SourceFile>(selection.Paths.Count);
            long bytes = 0;
            foreach (var path in selection.Paths)
            {
                var entry = await Locate(repository, root, path, cache, token, cancellation);
                if (entry is null || entry.Type != "blob" || entry.Mode is not ("100644" or "100755"))
                {
                    results.Add(new(path, null, null, "KH_FILE_NOT_REGULAR"));
                    continue;
                }
                if (entry.Size > GitDocument.MaxBytes)
                {
                    results.Add(new(path, null, null, "KH_FILE_TOO_LARGE"));
                    continue;
                }
                using var blob = await Get(repository, "/git/blobs/" + entry.Sha, token, cancellation);
                var value = blob.RootElement;
                var length = value.GetProperty("size").GetInt32();
                if (length > GitDocument.MaxBytes)
                {
                    results.Add(new(path, null, null, "KH_FILE_TOO_LARGE"));
                    continue;
                }
                if (ObjectId(value) != entry.Sha || value.GetProperty("encoding").GetString() != "base64")
                    throw Failure("KH_GIT_RESPONSE_INVALID");
                var content = Convert.FromBase64String(value.GetProperty("content").GetString()!);
                if (content.Length != length || (entry.Size is { } treeSize && treeSize != length))
                    throw Failure("KH_GIT_RESPONSE_INVALID");
                bytes += content.Length;
                if (bytes > 2 * 1024 * 1024)
                    throw new PreviewFault(PreviewFailure.TooLarge, "KH_PREVIEW_BATCH_TOO_LARGE");
                results.Add(new(path, entry.Sha, content, null));
            }
            return results;
        }
        catch (Exception error) when (error is HttpRequestException or IOException or JsonException
                                      or KeyNotFoundException or InvalidOperationException or FormatException or ArgumentException)
        {
            // Transport errors may contain a URL, credential or response from GitHub.
            throw Failure("KH_GIT_UNAVAILABLE");
        }
    }

    private async Task<string> ResolveRef(string repository, string reference, string? token, CancellationToken cancellation)
    {
        using var result = await Get(repository, "/git/ref/" + reference[5..], token, cancellation, missingCommit: true);
        var content = result.RootElement;
        if (content.GetProperty("ref").GetString() != Uri.UnescapeDataString(reference))
            throw Failure("KH_GIT_RESPONSE_INVALID");
        var pointer = content.GetProperty("object");
        var id = ObjectId(pointer);
        var type = pointer.GetProperty("type").GetString();
        for (var depth = 0; type == "tag" && depth < 4; depth++)
        {
            using var tag = await Get(repository, "/git/tags/" + id, token, cancellation);
            var tagBody = tag.RootElement;
            if (ObjectId(tagBody) != id)
                throw Failure("KH_GIT_RESPONSE_INVALID");
            var target = tagBody.GetProperty("object");
            id = ObjectId(target);
            type = target.GetProperty("type").GetString();
        }
        return type == "commit" ? id : throw Failure("KH_GIT_REF_INVALID");
    }

    private async Task<TreeEntry?> Locate(string repository, string root, string path,
        Dictionary<string, Dictionary<string, TreeEntry>> cache, string? token, CancellationToken cancellation)
    {
        var parts = path.Split('/');
        var tree = root;
        for (var index = 0; index < parts.Length; index++)
        {
            if (!cache.TryGetValue(tree, out var entries))
            {
                using var result = await Get(repository, "/git/trees/" + tree, token, cancellation);
                var value = result.RootElement;
                if (ObjectId(value) != tree || value.GetProperty("truncated").GetBoolean())
                    throw Failure("KH_GIT_TREE_INCOMPLETE");
                entries = value.GetProperty("tree").EnumerateArray().ToDictionary(
                    element => element.GetProperty("path").GetString()!,
                    element => new TreeEntry(ObjectId(element), element.GetProperty("type").GetString()!,
                        element.GetProperty("mode").GetString()!, element.TryGetProperty("size", out var size) ? size.GetInt32() : null),
                    StringComparer.Ordinal);
                cache.Add(tree, entries);
            }
            if (!entries.TryGetValue(parts[index], out var entry))
                return null;
            if (index == parts.Length - 1)
                return entry;
            if (entry.Type != "tree" || entry.Mode != "040000")
                return null;
            tree = entry.Sha;
        }
        return null;
    }

    private async Task<JsonDocument> Get(string repository, string route, string? token, CancellationToken cancellation, bool missingCommit = false)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "https://api.github.com/repos/" + repository + route);
        request.Headers.UserAgent.ParseAdd("AIP-Knowledge/1.1");
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        if (token is not null)
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation);
        if (missingCommit && response.StatusCode == HttpStatusCode.NotFound)
            throw new PreviewFault(PreviewFailure.Conflict, "KH_GIT_COMMIT_UNAVAILABLE");
        if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength > MaxJsonBytes)
            throw Failure("KH_GIT_UNAVAILABLE");

        await using var stream = await response.Content.ReadAsStreamAsync(cancellation);
        using var body = new MemoryStream();
        var buffer = new byte[16384];
        int read;
        while ((read = await stream.ReadAsync(buffer, cancellation)) > 0)
        {
            if (body.Length + read > MaxJsonBytes)
                throw Failure("KH_GIT_RESPONSE_TOO_LARGE");
            body.Write(buffer, 0, read);
        }
        return JsonDocument.Parse(body.ToArray());
    }

    private static string Repository(string origin)
    {
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) || uri.Scheme != "https" || uri.Host != "github.com"
            || !uri.IsDefaultPort || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0)
            throw Failure("KH_GIT_SOURCE_MISCONFIGURED");
        var parts = uri.AbsolutePath.Split('/');
        if (parts.Length != 3 || parts[0] != "")
            throw Failure("KH_GIT_SOURCE_MISCONFIGURED");
        var owner = parts[1];
        var name = parts[2].EndsWith(".git", StringComparison.Ordinal) ? parts[2][..^4] : parts[2];
        if (owner.Length is < 1 or > 39 || !owner.All(c => char.IsAsciiLetterOrDigit(c) || c == '-')
            || name.Length is < 1 or > 100 || name is "." or ".."
            || !name.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.'))
            throw Failure("KH_GIT_SOURCE_MISCONFIGURED");
        return owner + "/" + name;
    }

    private static string Reference(string reference)
    {
        if (!(reference.StartsWith("refs/heads/", StringComparison.Ordinal) || reference.StartsWith("refs/tags/", StringComparison.Ordinal))
            || !GitDocument.IsRelativePath(reference))
            throw Failure("KH_GIT_REF_INVALID");
        return string.Join('/', reference.Split('/').Select(Uri.EscapeDataString));
    }

    private static string ObjectId(JsonElement element)
    {
        var sha = element.GetProperty("sha").GetString();
        return sha is not null && GitDocument.IsObjectId(sha) ? sha : throw Failure("KH_GIT_RESPONSE_INVALID");
    }

    private static PreviewFault Failure(string code) => new(PreviewFailure.Unavailable, code);
    private sealed record TreeEntry(string Sha, string Type, string Mode, int? Size);
}
