using System.Security.Claims;
using System.Text.Json.Nodes;
using Aip.Modules.Catalog;
using Aip.Modules.IdentityAccess;
using Aip.Modules.Knowledge;
using Microsoft.AspNetCore.Antiforgery;

namespace Aip.Adapters.Http;

public static class KnowledgeSynchronizationEndpoints
{
    public static void MapKnowledgeSynchronization(this WebApplication app)
    {
        app.MapPost("/api/v1/organizations/{organizationId}/knowledge/synchronizations/preview", Preview)
            .RequireAuthorization();
    }

    private static async Task<IResult> Preview(string organizationId, HttpContext context, IAntiforgery antiforgery,
        SynchronizationPreview preview)
    {
        if (!Guid.TryParseExact(organizationId, "D", out var organization) || organization == Guid.Empty)
            throw new ApiProblem(400, "KH_ORGANIZATION_INVALID", "Identificador de organización inválido");
        if (!Guid.TryParse(context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty)
            throw new AccessFault(AccessFailure.Unauthenticated, "AUTH_SUBJECT", "Identidad no disponible");
        await antiforgery.ValidateRequestAsync(context);
        var input = await Rules.Body(context.Request, ["source_id", "commit_sha", "paths"]);
        if (!Guid.TryParseExact(Text(input["source_id"]), "D", out var source) || input["paths"] is not JsonArray paths)
            throw new ApiProblem(422, "KH_PREVIEW_SELECTION_INVALID", "Selección documental inválida");

        try
        {
            var command = new PreviewSelection(source, Text(input["commit_sha"]), paths.Select(Text));
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            deadline.CancelAfter(TimeSpan.FromSeconds(60));
            var result = await preview.Run(actor, organization, command, deadline.Token);
            return Results.Ok(new
            {
                result.SourceId,
                result.CommitSha,
                result.PreviewSha256,
                Items = result.Items.Select(item => new { item.Path, Disposition = PreviewDigest.Name(item.Disposition), item.ContentSha256, item.ErrorCode }),
                result.CanExecute,
                CorrelationId = context.TraceIdentifier
            });
        }
        catch (PreviewFault fault) { throw Problem(fault); }
        catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
        {
            throw new ApiProblem(503, "KH_PREVIEW_TIMEOUT", "No se completó la previsualización");
        }
    }

    private static string Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : "";

    private static ApiProblem Problem(PreviewFault fault)
    {
        var (status, title) = fault.Failure switch
        {
            PreviewFailure.Invalid => (422, "Selección documental inválida"),
            PreviewFailure.Forbidden => (403, "La previsualización no está autorizada"),
            PreviewFailure.Conflict => (409, "La fuente o el estado ha cambiado"),
            PreviewFailure.TooLarge => (413, "El lote supera el tamaño permitido"),
            _ => (503, "No se pudo consultar la fuente Git")
        };
        return new(status, fault.Code, title);
    }
}
