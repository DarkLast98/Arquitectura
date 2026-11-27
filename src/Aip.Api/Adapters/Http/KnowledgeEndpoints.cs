using System.Globalization;
using System.Security.Claims;
using Aip.Modules.Catalog;
using Aip.Modules.IdentityAccess;
using Aip.Modules.Knowledge;
using Aip.Modules.Knowledge.Domain;

namespace Aip.Adapters.Http;

public static class KnowledgeEndpoints
{
    public static void MapKnowledge(this WebApplication app)
    {
        var knowledge = app.MapGroup("/api/v1/organizations/{organizationId}/knowledge").RequireAuthorization();
        knowledge.MapGet("/documents", List(KnowledgeListing.Documents));
        knowledge.MapGet("/decisions", List(KnowledgeListing.Decisions));
        knowledge.MapGet("/agents", List(KnowledgeListing.Agents));
        knowledge.MapGet("/categories", async (string organizationId, HttpContext context, KnowledgeNavigation navigation) =>
            Results.Ok(await navigation.Categories(Actor(context), Id(organizationId, "organizationId"), Directory(context.Request.Query))));
        knowledge.MapGet("/collections", async (string organizationId, HttpContext context, KnowledgeNavigation navigation) =>
            Results.Ok(await navigation.Collections(Actor(context), Id(organizationId, "organizationId"), Directory(context.Request.Query))));
        knowledge.MapGet("/capabilities", async (string organizationId, HttpContext context, KnowledgeNavigation navigation) =>
            Results.Ok(await navigation.PortalAccess(Actor(context), Id(organizationId, "organizationId"))));
        knowledge.MapGet("/documents/{id}", (string organizationId, string id, HttpContext context, KnowledgeDocuments service) =>
            ReadDocument(organizationId, id, null, context, service));
        knowledge.MapGet("/documents/{id}/versions/{versionId}",
            (string organizationId, string id, string versionId, HttpContext context, KnowledgeDocuments service) =>
                ReadDocument(organizationId, id, Id(versionId, "versionId"), context, service));
        knowledge.MapGet("/documents/{id}/versions", async (string organizationId, string id, HttpContext context, KnowledgeDocuments service) =>
        {
            var query = context.Request.Query;
            var page = await service.Versions(Actor(context), Id(organizationId, "organizationId"), Id(id, "id"),
                Options(query), Number(query, "limit", 20, 1, 100), Number(query, "offset", 0, 0, 10000));
            return Results.Ok(page ?? throw Missing());
        });
        knowledge.MapGet("/documents/{id}/references", async (string organizationId, string id, HttpContext context, KnowledgeDocuments service) =>
        {
            var query = context.Request.Query;
            var page = await service.References(Actor(context), Id(organizationId, "organizationId"), Id(id, "id"),
                Options(query), Number(query, "limit", 20, 1, 100), Number(query, "offset", 0, 0, 10000));
            return Results.Ok(page ?? throw Missing());
        });
    }

    private static Delegate List(KnowledgeListing listing) => async (string organizationId, HttpContext context, KnowledgeDocuments service) =>
    {
        var query = context.Request.Query;
        var search = Value(query, "q")?.Trim();
        if (search is { Length: > 128 } || search?.Any(char.IsControl) == true)
            throw Invalid("q");
        var bounds = Directory(query);
        var parameters = new DocumentQuery(bounds.Options, bounds.Limit, bounds.Offset,
            string.IsNullOrEmpty(search) ? null : search, OptionalId(query, "category_id"),
            listing == KnowledgeListing.Documents ? OptionalId(query, "collection_id") : null, listing);
        return Results.Ok(await service.List(Actor(context), Id(organizationId, "organizationId"), parameters));
    };

    private static KnowledgeNavigationQuery Directory(IQueryCollection query) =>
        new(Options(query), Number(query, "limit", 20, 1, 100), Number(query, "offset", 0, 0, 10000));

    private static async Task<IResult> ReadDocument(string organizationId, string id, Guid? versionId,
        HttpContext context, KnowledgeDocuments service)
    {
        var document = await service.Find(Actor(context), Id(organizationId, "organizationId"), Id(id, "id"),
            Options(context.Request.Query), versionId) ?? throw Missing();
        context.Response.Headers.ETag = "\"" + document.Revision.ToString(CultureInfo.InvariantCulture) + "\"";
        return Results.Ok(document);
    }

    private static ApiProblem Missing() => new(404, "KH_DOCUMENT_NOT_FOUND", "El recurso no está disponible");

    internal static DocumentReadOptions Options(IQueryCollection query)
    {
        var view = Value(query, "view") switch
        {
            null or "published" => KnowledgeView.Published,
            "management" => KnowledgeView.Management,
            _ => throw Invalid("view")
        };
        var language = Value(query, "language");
        if (language is not null && !DocumentMetadata.IsLanguage(language))
            throw Invalid("language");
        return new(view, language);
    }

    internal static int Number(IQueryCollection query, string name, int fallback, int min, int max)
    {
        var value = Value(query, name);
        if (value is null)
            return fallback;
        return int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number >= min && number <= max
            ? number : throw Invalid(name);
    }

    internal static Guid Actor(HttpContext context) =>
        Guid.TryParse(context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) && actor != Guid.Empty
            ? actor : throw new AccessFault(AccessFailure.Unauthenticated, "AUTH_SUBJECT", "Identidad no disponible");

    internal static Guid? OptionalId(IQueryCollection query, string name) =>
        Value(query, name) is { } value ? Id(value, name) : null;

    internal static Guid Id(string value, string name) =>
        Guid.TryParseExact(value, "D", out var id) && id != Guid.Empty ? id : throw Invalid(name);

    internal static string? Value(IQueryCollection query, string name) =>
        !query.TryGetValue(name, out var values) ? null : values.Count == 1 ? values[0] : throw Invalid(name);

    internal static ApiProblem Invalid(string parameter) =>
        new(400, "KH_QUERY_INVALID", $"Parámetro inválido: {parameter}");
}
