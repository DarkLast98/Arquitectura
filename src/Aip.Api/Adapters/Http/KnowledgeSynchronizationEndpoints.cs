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
        var synchronizations = app.MapGroup("/api/v1/organizations/{organizationId}/knowledge/synchronizations")
            .RequireAuthorization();
        synchronizations.MapPost("/preview", Preview);
        synchronizations.MapPost("", Import);
        synchronizations.MapGet("/{id}", Status);
        synchronizations.MapGet("/approvals", Approvals);
        synchronizations.MapGet("/{id}/result", Details(byApproval: false));
        synchronizations.MapGet("/approvals/{id}/result", Details(byApproval: true));
    }

    private static async Task<IResult> Approvals(string organizationId, HttpContext context, SynchronizationImport import)
    {
        var (actor, organization) = Identity(organizationId, context);
        var query = context.Request.Query;
        var limit = KnowledgeEndpoints.Number(query, "limit", 20, 1, 100);
        var offset = KnowledgeEndpoints.Number(query, "offset", 0, 0, 10000);
        try { return Results.Ok(await import.Approvals(actor, organization, limit, offset, context.RequestAborted)); }
        catch (PreviewFault fault) { throw Problem(fault); }
    }

    private static Delegate Details(bool byApproval) => async (string organizationId, string id, HttpContext context,
        SynchronizationImport import) =>
    {
        var (actor, organization) = Identity(organizationId, context);
        var requested = KnowledgeEndpoints.Id(id, "id");
        try { return Results.Ok(await import.Details(actor, organization, requested, byApproval, context.RequestAborted)); }
        catch (PreviewFault fault) { throw Problem(fault); }
    };

    private static async Task<IResult> Preview(string organizationId, HttpContext context, IAntiforgery antiforgery,
        SynchronizationPreview preview)
    {
        var (actor, organization) = Identity(organizationId, context);
        await antiforgery.ValidateRequestAsync(context);
        var input = await Rules.Body(context.Request, ["source_id", "commit_sha", "paths"]);

        try
        {
            var command = Selection(input);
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

    private static async Task<IResult> Import(string organizationId, HttpContext context, IAntiforgery antiforgery,
        SynchronizationImport import)
    {
        var (actor, organization) = Identity(organizationId, context);
        await antiforgery.ValidateRequestAsync(context);
        if (!context.Request.Headers.TryGetValue("Idempotency-Key", out var headers))
            throw new ApiProblem(428, "KH_IMPORT_KEY_REQUIRED", "Se requiere Idempotency-Key");
        if (headers.Count != 1 || !Guid.TryParseExact(headers[0], "D", out var key) || key == Guid.Empty)
            throw new ApiProblem(400, "KH_IMPORT_KEY_INVALID", "Idempotency-Key inválida");
        var body = await Rules.Body(context.Request, ["source_id", "commit_sha", "paths", "preview_sha256", "approval_id"]);
        if (!Guid.TryParseExact(Text(body["approval_id"]), "D", out var approval))
            throw new ApiProblem(422, "KH_IMPORT_REQUEST_INVALID", "Identificador de aprobación inválido");

        try
        {
            var command = new ImportCommand(Selection(body), approval, key, Text(body["preview_sha256"]));
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            deadline.CancelAfter(TimeSpan.FromSeconds(60));
            var outcome = await import.Run(actor, organization, command, context.TraceIdentifier, deadline.Token);
            return Results.Json(outcome.Result, statusCode: outcome.Created ? 201 : 200);
        }
        catch (PreviewFault fault) { throw Problem(fault); }
        catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
        {
            throw new ApiProblem(503, "KH_IMPORT_TIMEOUT", "No se completó la importación");
        }
    }

    private static async Task<IResult> Status(string organizationId, string id, HttpContext context, SynchronizationImport import)
    {
        var (actor, organization) = Identity(organizationId, context);
        if (!Guid.TryParseExact(id, "D", out var run) || run == Guid.Empty)
            throw new ApiProblem(400, "KH_IMPORT_ID_INVALID", "Identificador de sincronización inválido");
        try { return Results.Ok(await import.Get(actor, organization, run, context.RequestAborted)); }
        catch (PreviewFault fault) { throw Problem(fault); }
    }

    private static PreviewSelection Selection(JsonObject input)
    {
        if (!Guid.TryParseExact(Text(input["source_id"]), "D", out var source) || input["paths"] is not JsonArray paths)
            throw new PreviewFault(PreviewFailure.Invalid, "KH_PREVIEW_SELECTION_INVALID");
        return new(source, Text(input["commit_sha"]), paths.Select(Text));
    }

    private static (Guid Actor, Guid Organization) Identity(string organizationId, HttpContext context)
    {
        if (!Guid.TryParseExact(organizationId, "D", out var organization) || organization == Guid.Empty)
            throw new ApiProblem(400, "KH_ORGANIZATION_INVALID", "Identificador de organización inválido");
        if (!Guid.TryParse(context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty)
            throw new AccessFault(AccessFailure.Unauthenticated, "AUTH_SUBJECT", "Identidad no disponible");
        return (actor, organization);
    }

    private static string Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : "";

    private static ApiProblem Problem(PreviewFault fault)
    {
        var (status, title) = fault.Failure switch
        {
            PreviewFailure.Invalid => (422, "Selección documental inválida"),
            PreviewFailure.Forbidden => (403, "La operación de sincronización no está autorizada"),
            PreviewFailure.Conflict => (409, "La fuente o el estado ha cambiado"),
            PreviewFailure.Missing => (404, "El recurso no está disponible"),
            PreviewFailure.TooLarge => (413, "El lote supera el tamaño permitido"),
            _ => (503, "No se pudo completar la sincronización")
        };
        return new(status, fault.Code, title);
    }
}
