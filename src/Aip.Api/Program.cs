using Aip.Modules.Audit;
using Aip.Modules.Catalog;
using Aip.Modules.Catalog.Domain;
using Aip.Modules.IdentityAccess;
using Aip.Modules.Knowledge;
using Aip.Infrastructure.Knowledge;
using Aip.Infrastructure.Postgres;
using Microsoft.AspNetCore.Antiforgery;
using Aip.Adapters.Http;
using System.Text.Json;

var builder = WebApplication.CreateBuilder(args);
var configPath = Environment.GetEnvironmentVariable("AIP_CONFIG") ?? throw new InvalidOperationException("Configura AIP_CONFIG con el archivo privado de I1");
builder.Configuration.AddJsonFile(Path.GetFullPath(configPath), optional: false);
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 65536);
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower);
var connectionString = builder.Configuration.GetConnectionString("Aip") ?? throw new InvalidOperationException("Falta ConnectionStrings:Aip");
// Factory registration gives the container ownership of the pool lifetime.
builder.Services.AddSingleton(_ => new PostgresConnections(connectionString));
builder.Services.AddScoped<DbSession>();
builder.Services.AddScoped<IOrganizationTransaction>(s => s.GetRequiredService<DbSession>());
builder.Services.AddScoped<ICatalogRepository, PostgresCatalog>();
builder.Services.AddScoped<IAuditPort, PostgresAudit>();
builder.Services.AddScoped<IIdentityPort, PostgresIdentity>();
builder.Services.AddScoped<OrganizationAccess>();
builder.Services.AddScoped<IdentityService>();
builder.Services.AddScoped<CatalogService>();
builder.Services.AddScoped<IKnowledgeDocuments, PostgresKnowledgeDocuments>();
builder.Services.AddScoped<KnowledgeDocuments>();
builder.Services.AddScoped<IKnowledgeGovernance, PostgresKnowledgeGovernance>();
builder.Services.AddScoped<KnowledgeGovernance>();
builder.Services.AddScoped<IKnowledgeNavigation, PostgresKnowledgeNavigation>();
builder.Services.AddScoped<KnowledgeNavigation>();
builder.Services.AddScoped<IKnowledgePreviewStore, PostgresKnowledgePreviewStore>();
builder.Services.AddScoped<IEditorialMetadataReader, MarkdownEditorialMetadataReader>();
builder.Services.AddScoped<SynchronizationPreview>();
builder.Services.AddScoped<IKnowledgeImportStore, PostgresKnowledgeImportStore>();
builder.Services.AddScoped<SynchronizationImport>();
builder.Services.AddHttpClient("KnowledgeGitHub", client => client.Timeout = Timeout.InfiniteTimeSpan)
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        ConnectTimeout = TimeSpan.FromSeconds(10)
    })
    .RemoveAllLoggers();
builder.Services.AddScoped<IKnowledgeGitSource>(services => new GitHubKnowledgeSource(
    services.GetRequiredService<IHttpClientFactory>().CreateClient("KnowledgeGitHub"),
    alias => builder.Configuration["Knowledge:GitHub:Credentials:" + alias]));
builder.AddIdentityAccess();
var app = builder.Build();
app.Use(async (ctx, next) =>
{
    ctx.Response.OnStarting(() =>
    {
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.Headers.XContentTypeOptions = "nosniff";
        return Task.CompletedTask;
    });
    try { await next(); }
    catch (Exception exception)
    {
        var (status, code, title) = exception switch
        {
            ApiProblem p => (p.Status, p.Code, p.Message),
            CatalogFault p => (p.Kind switch { CatalogFailure.Validation => 422, CatalogFailure.NotFound => 404, CatalogFailure.Revision => 412, _ => 409 }, p.Code, p.Message),
            QueryFault p => (400, p.Code, p.Message),
            AccessFault p => (p.Kind == AccessFailure.Unauthenticated ? 401 : 403, p.Code, p.Message),
            AntiforgeryValidationException => (400, "AUTH_CSRF", "Token CSRF inválido; recarga la sesión"),
            BadHttpRequestException p => (p.StatusCode, "REQUEST_INVALID", "Petición inválida"),
            _ => (500, "INTERNAL_ERROR", "No se pudo completar la operación")
        };
        if (status == 500) app.Logger.LogError("Request failed: {Kind}, correlation {Correlation}", exception.GetType().Name, ctx.TraceIdentifier);
        ctx.Response.Clear(); ctx.Response.StatusCode = status;
        await ctx.Response.WriteAsJsonAsync(new { type = "about:blank", title, status, code, correlation_id = ctx.TraceIdentifier }, options: (System.Text.Json.JsonSerializerOptions?)null, contentType: "application/problem+json", cancellationToken: ctx.RequestAborted);
    }
});
app.UseStatusCodePages(async (Microsoft.AspNetCore.Diagnostics.StatusCodeContext c) =>
{
    var ctx = c.HttpContext; var status = ctx.Response.StatusCode;
    await ctx.Response.WriteAsJsonAsync(new { type = "about:blank", title = status == 401 ? "Identificación requerida" : status == 403 ? "Acceso denegado" : "Petición no disponible", status, code = "HTTP_" + status, correlation_id = ctx.TraceIdentifier }, options: (System.Text.Json.JsonSerializerOptions?)null, contentType: "application/problem+json", cancellationToken: ctx.RequestAborted);
});
app.UseAuthentication(); app.UseAuthorization();
app.MapIdentityAccess();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapGet("/contracts/schemas/catalog/0.1.0/catalog.schema.json", () => Results.File(Path.Combine(AppContext.BaseDirectory, "contracts", "schemas", "catalog", "0.1.0", "catalog.schema.json"), "application/schema+json"));
app.MapGet("/contracts/openapi/catalog.v1.json", () => Results.File(Path.Combine(AppContext.BaseDirectory, "contracts", "openapi", "catalog.v1.json"), "application/json"));
app.MapGet("/openapi.json", () => Results.Redirect("/contracts/openapi/catalog.v1.json"));
app.MapCatalog();
app.MapKnowledge();
app.MapKnowledgeGovernance();
app.MapKnowledgeSynchronization();
var webRoot = builder.Configuration["Aip:WebRoot"];
if (webRoot is not null && Directory.Exists(webRoot))
{
    var provider = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(Path.GetFullPath(webRoot));
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = provider });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = provider });
    app.MapFallback((HttpContext ctx) =>
    {
        var path = ctx.Request.Path;
        if (path.StartsWithSegments("/api") || path.StartsWithSegments("/auth"))
            return Results.NotFound();
        if (path.StartsWithSegments("/knowledge") || path.StartsWithSegments("/org"))
            ctx.Response.Headers.ContentSecurityPolicy =
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
                "connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
        return Results.File(Path.Combine(webRoot, "index.html"), "text/html");
    });
}
app.Run();
