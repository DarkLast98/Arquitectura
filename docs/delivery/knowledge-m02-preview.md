# Architecture Knowledge Hub I1.1 · Inicio de M02

OT-DEV-003 activó M02 tras la comprobación funcional de M01 en `aip-i1`. La previsualización y la consulta de versiones aplican SPEC-KH-001 y PLAN-I1.1 v0.3.0 bajo KH-RECON-001 y OpenAPI Knowledge v0.4.0. [Autorización y trazabilidad](../00-estado.md)

## Previsualización y versiones

- `POST /api/v1/organizations/{organizationId}/knowledge/synchronizations/preview` exige sesión OIDC, CSRF, membresía y un permiso vigente `preview` por fuente. Valida rutas y commit, y comprueba de nuevo la autorización y las revisiones de la fuente y de su política tras consultar Git. La migración `008` agrega los permisos con RLS forzada y las revisiones usadas por el digest. [API](../../src/Aip.Api/Adapters/Http/KnowledgeSynchronizationEndpoints.cs) · [Migración 008](../../src/Aip.Infrastructure/Postgres/Migrations/008_knowledge_preview.sql)
- El adaptador consulta GitHub por HTTPS sin redirecciones. Resuelve la referencia registrada, comprueba que el commit sea alcanzable y admite únicamente blobs regulares de las rutas permitidas. La misma validación de bytes de M01 verifica el hash Git, UTF-8 y SHA-256. [Adaptador Git](../../src/Aip.Infrastructure/Knowledge/GitHubKnowledgeSource.cs) · [Git Trees](https://docs.github.com/en/rest/git/trees#get-a-tree)
- La respuesta expone disposiciones `new`, `duplicate`, `conflict` y `quarantined`, hashes y correlación. El digest ordena las rutas y vincula la organización, fuente, commit, hashes, disposiciones y revisiones. La previsualización no devuelve Markdown. El adaptador lee el front matter como un mapa escalar con YamlDotNet `18.1.0`, sin etiquetas, anclas, alias ni claves duplicadas. [Caso de uso](../../src/Aip.Application/Knowledge/SynchronizationPreview.cs) · [Parser](../../src/Aip.Infrastructure/Knowledge/MarkdownEditorialMetadataReader.cs) · [YamlDotNet 18.1.0](https://www.nuget.org/packages/YamlDotNet/18.1.0)
- Las consultas de listado y detalle de versiones reutilizan RLS, ACL y el modo de gestión. Cada detalle exacto exige que la versión pertenezca al documento solicitado. [Consulta PostgreSQL](../../src/Aip.Infrastructure/Postgres/PostgresKnowledgeDocuments.cs)

## Verificación

```bash
python3 -B scripts/check-architecture.py
python3 -u -B tests/verify_knowledge_m01.py --with-preview
```

La ejecución del 2026-11-27 terminó con código 0 y 16 grupos de comprobaciones. Usó PostgreSQL, Keycloak y Chromium en contenedores aislados, con un servidor HTTPS de objetos sintéticos para el adaptador Git real. Se comprobó el contrato, hashes, rango autorizado de Git, ausencia de escrituras, exclusión de borradores y permisos de historial. El build .NET pasó con 20 pruebas de dominio y 26 de aplicación. La consulta de vulnerabilidades de NuGet para Infrastructure devolvió cero hallazgos. Los contratos I1 y los bytes de las migraciones 001–007 coinciden con el commit validado de M01. [Verificador](../../tests/verify_knowledge_m01.py) · [Casos de navegador](../../web/e2e/knowledge-preview.mjs)

## Trabajo pendiente de M02

Quedan la ejecución con aprobación humana ligada al digest, el consumo atómico de esa aprobación, la idempotencia de la importación y el registro persistente de cuarentena. El Compose habitual conserva la migración `007` y los datos sintéticos de la demostración M01.
