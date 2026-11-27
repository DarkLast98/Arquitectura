# Architecture Knowledge Hub I1.1 · M02

OT-DEV-003 activó M02 tras la comprobación funcional de M01 en `aip-i1`. ACC-KH-M01-001 confirmó su continuidad. El alcance aplica SPEC-KH-001, PLAN-I1.1 y MODEL-KH-001 v0.3.0 bajo KH-RECON-001 y OpenAPI Knowledge v0.4.0. [Autorización y trazabilidad](../00-estado.md) · [Aceptación de M01](knowledge-m01.md#aceptación-funcional-acc-kh-m01-001)

## Previsualización y versiones

- `POST /api/v1/organizations/{organizationId}/knowledge/synchronizations/preview` exige sesión OIDC, CSRF, membresía y un permiso vigente `preview` por fuente. Valida rutas y commit, y comprueba de nuevo la autorización y las revisiones de la fuente y de su política tras consultar Git. La migración `008` agrega los permisos con RLS forzada y las revisiones usadas por el digest. [API](../../src/Aip.Api/Adapters/Http/KnowledgeSynchronizationEndpoints.cs) · [Migración 008](../../src/Aip.Infrastructure/Postgres/Migrations/008_knowledge_preview.sql)
- El adaptador consulta GitHub por HTTPS sin redirecciones. Resuelve la referencia registrada, comprueba que el commit sea alcanzable y admite únicamente blobs regulares de las rutas permitidas. La misma validación de bytes de M01 verifica el hash Git, UTF-8 y SHA-256. [Adaptador Git](../../src/Aip.Infrastructure/Knowledge/GitHubKnowledgeSource.cs) · [Git Trees](https://docs.github.com/en/rest/git/trees#get-a-tree)
- La respuesta expone disposiciones `new`, `duplicate`, `conflict` y `quarantined`, hashes y correlación. El digest ordena las rutas y vincula la organización, fuente, commit, hashes, disposiciones y revisiones. La previsualización no devuelve Markdown. El adaptador lee el front matter como un mapa escalar con YamlDotNet `18.1.0`, sin etiquetas, anclas, alias ni claves duplicadas. [Caso de uso](../../src/Aip.Application/Knowledge/SynchronizationPreview.cs) · [Parser](../../src/Aip.Infrastructure/Knowledge/MarkdownEditorialMetadataReader.cs) · [YamlDotNet 18.1.0](https://www.nuget.org/packages/YamlDotNet/18.1.0)
- Las consultas de listado y detalle de versiones reutilizan RLS, ACL y el modo de gestión. Cada detalle exacto exige que la versión pertenezca al documento solicitado. [Consulta PostgreSQL](../../src/Aip.Infrastructure/Postgres/PostgresKnowledgeDocuments.cs)

## Importación gobernada

1. Un actor con permiso `preview` selecciona rutas Markdown y un commit exacto de una fuente registrada. Para autorizar la ejecución, una autoridad designada distinta del administrador ejecutor verifica la evidencia y el digest. La provisión administrativa registra la aprobación con organización, fuente, ejecutor, commit, rutas, digest y vigencia. [Fixture administrativo sintético](../../tests/knowledge_import_fixture.py)
2. El administrador con permiso `import` presenta sesión, CSRF y `Idempotency-Key` UUID en `POST /api/v1/organizations/{organizationId}/knowledge/synchronizations`. El cuerpo incluye `source_id`, `commit_sha`, `paths`, `preview_sha256` y `approval_id`. El servidor valida el vínculo, recalcula el digest con Git y vuelve a comprobar permisos, revisiones y vigencia en PostgreSQL. [Caso de uso](../../src/Aip.Application/Knowledge/SynchronizationImport.cs) · [API](../../src/Aip.Api/Adapters/Http/KnowledgeSynchronizationEndpoints.cs)
3. La reserva consume la aprobación en la misma transacción. El lote válido registra borradores inmutables, procedencia Git, auditoría y eventos en outbox. Si un archivo se pone en cuarentena, el lote queda `failed`, con diagnósticos de ruta y código y sin persistir su Markdown ni los demás snapshots. Una colisión de edición o un fallo transaccional conserva la versión publicada. [Migración 009](../../src/Aip.Infrastructure/Postgres/Migrations/009_knowledge_import.sql)
4. La misma clave y el mismo cuerpo canónico devuelven el resultado anterior al ejecutor autorizado. Cambiar el cuerpo con la misma clave, cambiar el digest aprobado o repetir una edición con otros bytes produce `409`. Una aprobación nueva con contenido idéntico contabiliza un duplicado. Después de un fallo, un nuevo intento requiere nueva aprobación y clave.
5. La reserva es exclusiva por fuente durante 120 segundos y exige su token al completar. Un nuevo comando autorizado reconcilia una reserva vencida. `GET /api/v1/organizations/{organizationId}/knowledge/synchronizations/{id}` consulta el estado con el permiso vigente del ejecutor.

## Verificación de la previsualización

```bash
python3 -B scripts/check-architecture.py
python3 -u -B tests/verify_knowledge_m01.py --with-preview
```

La ejecución del 2026-11-27 terminó con código 0 y 16 grupos de comprobaciones. Usó PostgreSQL, Keycloak y Chromium en contenedores aislados, con un servidor HTTPS de objetos sintéticos para el adaptador Git real. Se comprobó el contrato, hashes, rango autorizado de Git, ausencia de escrituras, exclusión de borradores y permisos de historial. El build .NET pasó con 20 pruebas de dominio y 26 de aplicación. La consulta de vulnerabilidades de NuGet para Infrastructure devolvió cero hallazgos. Los contratos I1 y los bytes de las migraciones 001–007 coinciden con el commit validado de M01. [Verificador](../../tests/verify_knowledge_m01.py) · [Casos de navegador](../../web/e2e/knowledge-preview.mjs)

## Verificación integrada y reproducción

```bash
python3 -B scripts/check-architecture.py
python3 -u -B tests/verify_knowledge_m01.py --with-import
dotnet restore Aip.slnx --locked-mode
dotnet build Aip.slnx --no-restore -c Release
dotnet test Aip.slnx --no-build --no-restore -c Release
```

El verificador parte de una base efímera con tres snapshots de M01 y la migración `007`. Aplica `008` y `009`, comprueba la repetición de las migraciones y ejecuta las solicitudes a la API con OIDC y PostgreSQL. Su red interna sirve objetos Git sintéticos por HTTPS. El paso de compilación y pruebas de la solución usa .NET SDK `10.0.404`. [Verificador](../../tests/verify_knowledge_m01.py) · [Pruebas de importación](../../web/e2e/knowledge-import.mjs) · [Workflow de la rama](../../.github/workflows/i1.1-core.yml)

El 2026-11-27 en America/Bogota, el commit evaluado `a706d4cb5fc7a6206bbe3e1dce8ff7aec37ac629` compiló en Release con 0 advertencias y 0 errores. Pasaron 47 pruebas .NET y 23 grupos de comprobaciones integradas con PostgreSQL `17.11`, Keycloak `26.8.1` y Chromium `148.0.7778.96`. La comprobación de arquitectura pasó y la consulta de vulnerabilidades de NuGet para Infrastructure devolvió cero hallazgos.

| Verificación | Resultado observado |
| --- | --- |
| Autorización y previsualización | OIDC, CSRF, grant `preview` separado de `import`, rol de administrador, coincidencia de rutas y digest, expiración y revocación. La previsualización conserva los conteos de documentos, gobierno, ACL, auditoría y outbox. |
| Concurrencia y recuperación | Dos solicitudes simultáneas con la misma clave devuelven el mismo ID. Solo una consume la aprobación. Otra ejecución para una fuente ocupada obtiene `409`. Se rechazaron un token incorrecto y una aprobación revocada después de reservar. Una solicitud nueva reconcilió la reserva vencida. |
| Persistencia e idempotencia | Se incorporaron dos borradores con hash de bytes y procedencia verificables. Un lote posterior para el mismo blob registró un duplicado. PostgreSQL conservó dos eventos de outbox y un solo registro de cuarentena para el archivo inválido. |
| Reversión e historial | Un fallo inducido en la segunda edición revirtió las dos escrituras. Continuó publicada la 1.0 y la 2.0 quedó visible en el historial de gestión con ACL vigente. Otro tenant no pudo consultar la versión ni el resultado de ejecución. |
| Regresión | Los contratos de I1 y los bytes de las migraciones `001`–`008` coinciden con sus respectivos commits de referencia. Se verificaron el catálogo I1 autenticado, la consulta y navegación documental, ES/EN, aislamiento y revocación. |

El Compose habitual `aip-i1` conserva el entorno de demostración que aceptó Executive Office. Los comandos de gobierno y las referencias tipadas corresponden a M03. La experiencia de importación en Angular corresponde a M04. La regresión integral y recuperación corresponden a GATE-02.
