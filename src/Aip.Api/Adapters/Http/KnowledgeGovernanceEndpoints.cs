using System.Globalization;
using Aip.Modules.Catalog;
using Aip.Modules.Knowledge;
using Microsoft.AspNetCore.Antiforgery;
using static Aip.Adapters.Http.KnowledgeEndpoints;

namespace Aip.Adapters.Http;

public static class KnowledgeGovernanceEndpoints
{
    public static void MapKnowledgeGovernance(this WebApplication app)
    {
        var knowledge = app.MapGroup("/api/v1/organizations/{organizationId}/knowledge").RequireAuthorization();
        var versions = knowledge.MapGroup("/documents/{id}/versions/{versionId}");
        versions.MapGet("/governance", Controls);
        versions.MapPost("/reviews", Command(GovernanceOperation.Review));
        versions.MapPost("/approvals", Command(GovernanceOperation.Approve));
        versions.MapPost("/publications", Command(GovernanceOperation.Publish));
        versions.MapPost("/approvals/{recordId}/revoke", Command(GovernanceOperation.RevokeApproval));
        versions.MapPost("/publications/{recordId}/revoke", Command(GovernanceOperation.RevokePublication));
        knowledge.MapGet("/audit-events", Audit);
    }

    private static async Task<IResult> Controls(string organizationId, string id, string versionId, HttpContext context,
        KnowledgeGovernance governance)
    {
        try
        {
            var controls = await governance.Controls(Actor(context), Id(organizationId, "organizationId"),
                Id(id, "id"), Id(versionId, "versionId"), context.RequestAborted);
            return Results.Ok(controls);
        }
        catch (GovernanceFault fault) { throw Problem(fault); }
    }

    private static Delegate Command(GovernanceOperation operation) =>
        async (string organizationId, string id, string versionId, string? recordId, HttpContext context,
            IAntiforgery antiforgery, KnowledgeGovernance governance) =>
        {
            await antiforgery.ValidateRequestAsync(context);
            var input = new GovernanceCommand(Id(id, "id"), Id(versionId, "versionId"), Rules.Match(context.Request), operation);
            switch (operation)
            {
                case GovernanceOperation.Review:
                    var review = await Rules.Body(context.Request, ["verdict", "evidence_ref"]);
                    var verdict = Rules.Text(review, "verdict", 8);
                    if (verdict is not ("accepted" or "rejected")) throw Rules.Invalid("Dictamen inválido");
                    input = input with { Verdict = verdict, Evidence = Rules.Text(review, "evidence_ref", 512, trim: true) };
                    break;
                case GovernanceOperation.Approve:
                    var approval = await Rules.Body(context.Request, ["review_id", "evidence_ref"]);
                    input = input with { RecordId = Id(Rules.Text(approval, "review_id", 36), "review_id"),
                        Evidence = Rules.Text(approval, "evidence_ref", 512, trim: true) };
                    break;
                case GovernanceOperation.Publish:
                    var publication = await Rules.Body(context.Request, ["approval_id", "audience"]);
                    if (Rules.Text(publication, "audience", 8) != "internal") throw Rules.Invalid("Audiencia inválida");
                    input = input with { RecordId = Id(Rules.Text(publication, "approval_id", 36), "approval_id") };
                    break;
                default:
                    var revocation = await Rules.Body(context.Request, ["reason"]);
                    input = input with { RecordId = Id(recordId ?? "", "recordId"),
                        Reason = Rules.Text(revocation, "reason", 512, trim: true) };
                    break;
            }
            try
            {
                var result = await governance.Apply(Actor(context), Id(organizationId, "organizationId"), input,
                    context.TraceIdentifier, context.RequestAborted);
                context.Response.Headers.ETag = '"' + result.Revision.ToString(CultureInfo.InvariantCulture) + '"';
                return Results.Json(result, statusCode: StatusCodes.Status201Created);
            }
            catch (GovernanceFault fault) { throw Problem(fault); }
        };

    private static async Task<IResult> Audit(string organizationId, HttpContext context, KnowledgeGovernance governance)
    {
        var query = context.Request.Query;
        var operation = Value(query, "operation");
        if (operation is not null && (operation.Length is 0 or > 512 || operation.Any(char.IsControl))) throw Invalid("operation");
        var from = Time(query, "from");
        var to = Time(query, "to");
        if (from > to) throw Invalid("from");
        var filter = new KnowledgeAuditQuery(Number(query, "limit", 20, 1, 100), Number(query, "offset", 0, 0, 10000),
            operation, OptionalId(query, "resource_id"), OptionalId(query, "actor_id"), from, to);
        try
        {
            return Results.Ok(await governance.Audit(Actor(context), Id(organizationId, "organizationId"), filter, context.RequestAborted));
        }
        catch (GovernanceFault fault) { throw Problem(fault); }
    }

    private static DateTimeOffset? Time(IQueryCollection query, string name)
    {
        var text = Value(query, name);
        if (text is null) return null;
        string[] formats = ["yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK", "yyyy-MM-dd'T'HH:mm:ssK"];
        var hasOffset = text.EndsWith('Z') || text.LastIndexOf('+') > 10 || text.LastIndexOf('-') > 10;
        return hasOffset && DateTimeOffset.TryParseExact(text, formats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var instant)
            ? instant : throw Invalid(name);
    }

    private static ApiProblem Problem(GovernanceFault fault)
    {
        var (status, title) = fault.Failure switch
        {
            GovernanceFailure.Forbidden => (403, "La operación documental no está autorizada"),
            GovernanceFailure.Missing => (404, "El recurso no está disponible"),
            GovernanceFailure.Conflict => (409, "El estado documental impide la operación"),
            GovernanceFailure.Stale => (412, "La revisión del documento ha cambiado"),
            _ => (503, "No se pudo completar la operación documental")
        };
        return new ApiProblem(status, fault.Code, title);
    }
}
