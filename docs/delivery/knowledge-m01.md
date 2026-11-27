# Architecture Knowledge Hub I1.1 · M01

**VALIDATED** el 2026-11-27 en America/Bogota. Commit evaluado `4d5dbd3156bf755dcadb9ded9adbf761781d6c48` en `feature/i1.1-knowledge-hub`. La verificación creó tres snapshots sintéticos a través de los agregados .NET y el adaptador PostgreSQL. El portal Angular consultó por OIDC el snapshot autorizado y mostró versión, procedencia y SHA-256.

## Preflight

- El checkout `/home/darklast/proyectos/Arquitectura` estaba limpio en `9885a0f48db6f525437bf25475d233c727f6a4ca`. Se revisaron la solución, los límites de arquitectura, las pruebas, las migraciones 001–006 y el OpenAPI de I1. La ejecución remota del núcleo correspondía al commit de partida. [Autorización en el estado de AIP](../00-estado.md#inicio-i11--ot-dev-001) · [CI del commit de partida](https://github.com/DarkLast98/Arquitectura/actions/runs/45945047899)
- Se consultaron las fuentes privadas con acceso de lectura en el commit ratificado `55a4b947779bce98a8695f70052546442084d3d8`, incluidos KH-DEC-01–08 y ADR-AG-011–028. Se comprobó el cierre GO — READY de GATE-01 en la rama corporativa. Las pruebas usan datos sintéticos y referencias técnicas depuradas.
- El host era Windows `10.0.19045.7846` con WSL2, Ubuntu `24.04.5 LTS` y VS Code `1.147.0`. Se verificaron Docker Engine y cliente `29.10.0`, Compose `v5.8.0` y Python `3.12.3`.
- La compilación usó SDK .NET `10.0.404` según `latestPatch`, ASP.NET Core `10.0.15`, Node `24.19.0`, npm `11.17.0`, Angular `22.2.3` y TypeScript `6.0.3`. La integración usó PostgreSQL `17.11`, Keycloak `26.8.1` con JDK `21.0.13`, Playwright `1.60.0` y Chromium `148.0.7778.96`. SDK y Node se ejecutaron en contenedores.

## Decisiones y cambios

| Alcance | Cambios |
| --- | --- |
| KH-DEC-04 y MODEL-KH-001 | Validación de metadatos, identidad Git, UTF-8 e integridad de bytes en [DocumentSnapshot.cs](../../src/Aip.Domain/Knowledge/DocumentSnapshot.cs) y [DocumentMetadata.cs](../../src/Aip.Domain/Knowledge/DocumentMetadata.cs). Persistencia de snapshot y evento en la misma transacción en [PostgresKnowledgeDocuments.cs](../../src/Aip.Infrastructure/Postgres/PostgresKnowledgeDocuments.cs). |
| KH-DEC-01, KH-DEC-02 y KH-DEC-08 | La migración 007 agrega FKs compuestas, snapshots y auditoría inmutables y lectura con RLS forzada. La consulta exige membresía y ACL vigentes, aplica clasificación efectiva y valida la publicación. La clasificación `restricted` exige un permiso exacto de versión incluso para un administrador. La provisión de los hechos de gobierno para la demostración es sintética. [Migración 007](../../src/Aip.Infrastructure/Postgres/Migrations/007_knowledge_m01.sql) · [RLS en PostgreSQL 17](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) |
| KH-RECON-001 y OpenAPI v0.4.0 | Consulta autenticada de lista y detalle bajo `/api/v1/organizations/{organizationId}/knowledge/documents`. Paginación y filtros de categoría, búsqueda y colección sobre filas autorizadas. Detalle con ETag, versión, procedencia y fallback de idioma. [Casos de uso](../../src/Aip.Application/Knowledge/KnowledgeDocuments.cs) · [Adaptador HTTP](../../src/Aip.Api/Adapters/Http/KnowledgeEndpoints.cs) · [Composición del host](../../src/Aip.Api/Program.cs) |
| UX-SPEC-KH-001, UX-AC-001 y UX-I18N-001 v1.0.0 | Lista y detalle accesibles desde `/knowledge`, interfaz `es-CO` y `en-US`, idioma original del documento y Markdown de bloques permitido con texto escapado. Se descartan respuestas tardías al cambiar de organización. [Portal](../../web/src/app/knowledge-app.html) · [Caso de uso TypeScript](../../web/src/app/application/knowledge-workspace.ts) · [Adaptador web](../../web/src/app/adapters/http-knowledge-gateway.ts) |

El inventario de archivos creados y modificados está en `git show --name-status 4d5dbd3`. La verificación incluye el ejecutable de provisión sintética, pruebas de dominio y el recorrido con navegador. [Fixture .NET](../../tests/Aip.Knowledge.Fixture/Program.cs) · [Pruebas de dominio](../../tests/Aip.Catalog.Domain.Tests/KnowledgeSnapshotTests.cs) · [Prueba de navegador](../../web/e2e/knowledge-m01.mjs)

## Evidencia ejecutada

| Comando | Resultado sobre `4d5dbd3` |
| --- | --- |
| `python3 -B scripts/check-architecture.py` | PASS del grafo .NET, propiedad de SQL e importaciones del núcleo TypeScript. |
| `dotnet restore Aip.slnx --locked-mode`, `dotnet build Aip.slnx --no-restore`, `dotnet test Aip.slnx --no-build --no-restore` | Build con cero errores y cero advertencias. 20 pruebas de dominio y 21 de aplicación pasaron, sin omisiones. |
| `npm run test:core`, `npm run test:unit`, `npm run build` | Núcleo TypeScript y Angular compilados. Las 5 pruebas unitarias web pasaron. |
| `python3 -u -B tests/verify_knowledge_m01.py` | Código de salida 0. Se reconstruyeron la aplicación y herramientas y se ejecutaron 12 grupos de comprobaciones en PostgreSQL, API con Keycloak y Chromium. [Verificador reproducible](../../tests/verify_knowledge_m01.py) |
| `git diff 0075446 HEAD -- contracts src/Aip.Infrastructure/Postgres/Migrations` | Contratos I1 y migraciones 001–006 idénticos a la base Docker. Solo aparece la migración aditiva 007. El navegador también comparó el OpenAPI servido byte por byte y consultó el catálogo I1 autenticado. |

### Criterios de aceptación de M01

- **Persistencia e integridad.** Tres snapshots persistidos mediante el dominio, con un evento por snapshot. La API entregó los bytes esperados, incluida la terminación CRLF, y el SHA-256 calculado independientemente coincidió. El portal mostró la versión, la fuente, la ruta, el commit y el hash.
- **Autorización.** La API devolvió 401 para una solicitud anónima, 403 sin membresía y un mismo 404 para identificadores ocultos e inexistentes. El lector autorizado pudo consultar su documento. El permiso general del administrador no reveló una versión restringida. El modo de gestión exigió permiso adicional de gobierno.
- **Aislamiento y revocación.** Se ejecutaron consultas con el rol real de aplicación dentro de una sesión PostgreSQL que alternó organizaciones y terminó sin contexto. La FK rechazó una referencia cruzada. Deshabilitar la fuente, revocar la aprobación o revocar la ACL bloqueó la lectura en los casos probados. PostgreSQL rechazó modificaciones de snapshots y eventos inmutables.
- **Portal bilingüe.** Chromium mostró el documento y su procedencia, mantuvo el idioma original al cambiar la interfaz, comprobó reflujo a 320 px y descartó una respuesta que llegó después de cambiar de organización. El Markdown de prueba se mostró como texto inerte y la sesión inválida limpió los datos de pantalla.

Se corrigieron entradas incompletas de `DocumentSnapshot`, el punto de montaje de Angular, la carga de estilos bajo CSP y la pérdida de `Cache-Control: no-store` al responder errores. El verificador instaló la CA temporal en el almacén NSS del navegador para mantener activa la validación TLS. [Gestión de certificados en Chromium](https://chromium.googlesource.com/chromium/src/+/main/docs/linux/cert_management.md)

## Validación funcional en aip-i1 · OT-DEV-003

El 2026-11-27 se comprobó el Compose habitual con `docker compose -p aip-i1 ps --all`, HTTPS en el puerto `7240` y consultas PostgreSQL de solo lectura. `setup` y `migrate` habían terminado con código 0. El checksum de `007_knowledge_m01` coincidía con Git y las 13 tablas nuevas tenían RLS habilitada y forzada. El esquema documental contenía cero versiones, ACL y publicaciones antes de la provisión. La ejecución aislada de M01 había creado sus fixtures en un PostgreSQL temporal.

Se ejecutó una copia temporal de `Aip.Knowledge.Fixture` en otra base. Se añadió una guía de demostración para `admin` y `architect` en A y permisos explícitos de lectura en B para sus miembros sintéticos. Se cargaron exclusivamente esos datos en `aip-i1` dentro de una transacción. La transacción comprobó el checksum, las identidades y membresías de demostración y que las tablas documentales estuvieran vacías. El resultado fue cuatro snapshots y cuatro eventos de auditoría, con tres publicaciones cuyos hechos de revisión y aprobación están separados. El borrador de A quedó oculto en la vista publicada.

| Perfil y organización | Documento visible |
| --- | --- |
| `admin` o `architect` en A | Guía sintética de Knowledge Hub |
| `reader` en A | Manual sintético A |
| Miembros sintéticos de B, incluido `outsider` | Synthetic document B |

Chromium inició sesión por OIDC con los cuatro perfiles. La API devolvió la versión `1.0`, la ruta y el commit sintético y un SHA-256 que coincidió con el cálculo sobre el Markdown recibido. La guía de A tiene el hash `7382b1b8f16628a3d7b7a16ffc865cefbda4b063a529a3c5b1f3a846255555d5`. La API devolvió 404 para el documento restringido de A consultado por `admin`, 403 para `outsider` en A y 404 para el identificador de A consultado en B. El rol de base de datos de la aplicación sin contexto obtuvo cero filas.

### Comprobación del fundador

1. Abrir el catálogo I1 en `https://localhost:7240/` usando la CA de desarrollo configurada. Iniciar sesión con una cuenta de demostración ya aprovisionada.
2. Pulsar **Conocimiento**, elegir la organización que corresponda al perfil y abrir el documento de la tabla anterior. Comprobar **Versión**, **Contenido** y **Procedencia**. La fuente `fixture.invalid` identifica la demostración.
3. Cambiar **Idioma de la interfaz** a **English**. Aparece **Provenance** y el idioma original, el contenido y el hash del documento se conservan. Volver a **Español**.
4. Con una cuenta miembro de ambas organizaciones, cambiar de A a B. El listado de B muestra su documento y retira los de A. Pulsar **Catálogo arquitectónico** para regresar a I1.

## Aceptación funcional ACC-KH-M01-001

El 2026-11-27, Executive Office comunicó la aceptación funcional de I1.1-M01. El fundador confirmó la consulta documental, el contenido, las versiones, la procedencia y el hash. Confirmó también ES/EN con el idioma original preservado, búsqueda con y sin resultados, aislamiento visible entre organizaciones y continuidad del catálogo I1. Esta aceptación se conserva junto con el resultado técnico del commit `4d5dbd3` y la verificación del Compose habitual en `50eaa66`.

## Pendientes

M02 continúa con Git, previsualización, importación y cuarentena. M03 incorpora los comandos de gobierno documental. El resto de la experiencia corresponde a M04. GATE-02 conserva la regresión integral de I1, la revisión de seguridad de entrega y la evidencia de recuperación.
