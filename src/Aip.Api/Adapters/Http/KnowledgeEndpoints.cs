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
        knowledge.MapGet("/documents", async (string organizationId, HttpContext context, KnowledgeDocuments service) =>
        {
            var query = context.Request.Query;
            var options = Options(query);
            var search = Value(query, "q")?.Trim();
            if (search is { Length: > 128 } || search?.Any(char.IsControl) == true)
                throw Invalid("q");
            var parameters = new DocumentQuery(options, Number(query, "limit", 20, 1, 100),
                Number(query, "offset", 0, 0, 10000), string.IsNullOrEmpty(search) ? null : search,
                OptionalId(query, "category_id"), OptionalId(query, "collection_id"));
            return Results.Ok(await service.List(Actor(context), Id(organizationId, "organizationId"), parameters));
        });
        knowledge.MapGet("/documents/{id}", async (string organizationId, string id, HttpContext context, KnowledgeDocuments service) =>
        {
            var document = await service.Find(Actor(context), Id(organizationId, "organizationId"), Id(id, "id"),
                Options(context.Request.Query));
            if (document is null)
                throw new ApiProblem(404, "KH_DOCUMENT_NOT_FOUND", "El recurso no está disponible");
            context.Response.Headers.ETag = "\"" + document.Revision.ToString(CultureInfo.InvariantCulture) + "\"";
            return Results.Ok(document);
        });
    }

    private static DocumentReadOptions Options(IQueryCollection query)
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

    private static int Number(IQueryCollection query, string name, int fallback, int min, int max)
    {
        var value = Value(query, name);
        if (value is null)
            return fallback;
        return int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number >= min && number <= max
            ? number : throw Invalid(name);
    }

    private static Guid Actor(HttpContext context) =>
        Guid.TryParse(context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) && actor != Guid.Empty
            ? actor : throw new AccessFault(AccessFailure.Unauthenticated, "AUTH_SUBJECT", "Identidad no disponible");

    private static Guid? OptionalId(IQueryCollection query, string name) =>
        Value(query, name) is { } value ? Id(value, name) : null;

    private static Guid Id(string value, string name) =>
        Guid.TryParseExact(value, "D", out var id) && id != Guid.Empty ? id : throw Invalid(name);

    private static string? Value(IQueryCollection query, string name) =>
        !query.TryGetValue(name, out var values) ? null : values.Count == 1 ? values[0] : throw Invalid(name);

    private static ApiProblem Invalid(string parameter) =>
        new(400, "KH_QUERY_INVALID", $"Parámetro inválido: {parameter}");
}
