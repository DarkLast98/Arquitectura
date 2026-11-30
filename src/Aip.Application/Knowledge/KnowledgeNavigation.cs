using Aip.Modules.IdentityAccess;

namespace Aip.Modules.Knowledge;

public enum KnowledgeListing { Documents, Decisions, Agents }
public sealed record KnowledgeCategory(Guid Id, Guid? ParentId, string Label, string Slug);
public sealed record KnowledgeCollection(Guid Id, string Label, string Slug);
public sealed record KnowledgeDirectory<T>(IReadOnlyList<T> Items, int Total, int Limit, int Offset);
public sealed record KnowledgeSourceChoice(Guid Id, string Repository, string AuthorizedRef);
public sealed record KnowledgePortalAccess(bool Audit, IReadOnlyList<KnowledgeSourceChoice> PreviewSources, bool Import);
public sealed record KnowledgeNavigationQuery(DocumentReadOptions Options, int Limit, int Offset);

public interface IKnowledgeNavigation
{
    Task<KnowledgeDirectory<KnowledgeCategory>> Categories(KnowledgeNavigationQuery query);
    Task<KnowledgeDirectory<KnowledgeCollection>> Collections(KnowledgeNavigationQuery query);
    Task<KnowledgePortalAccess> PortalAccess();
}

public sealed class KnowledgeNavigation(OrganizationAccess access, IKnowledgeNavigation store)
{
    public Task<KnowledgeDirectory<KnowledgeCategory>> Categories(Guid actor, Guid organization, KnowledgeNavigationQuery query) =>
        Read(actor, organization, () => store.Categories(query));

    public Task<KnowledgeDirectory<KnowledgeCollection>> Collections(Guid actor, Guid organization, KnowledgeNavigationQuery query) =>
        Read(actor, organization, () => store.Collections(query));

    public Task<KnowledgePortalAccess> PortalAccess(Guid actor, Guid organization) =>
        Read(actor, organization, store.PortalAccess);

    private async Task<T> Read<T>(Guid actor, Guid organization, Func<Task<T>> read)
    {
        await access.Authorize(actor, organization, write: false, adminOnly: false);
        var result = await read();
        await access.Commit();
        return result;
    }
}
