# GATE-02 · Evidencia de Engineering

**Estado.** Expediente técnico para la revisión independiente y la decisión de Executive Office. Marco de verificación de HITL-ENG-001, GOV-DEC-007 y KH-RECON-001.

## Candidato y entorno

- M02 quedó publicado en `67f88f11b095e74c5facb2cbd8e70bfa506f1735`. M03 incorporó gobierno en `fa7cfd4eb7e84eff467a67f8aa516313b5f0f463`. M04 incorporó el portal en `77974b8a16b2cd4effb9787ee46d892f6184dc71` y completó los ajustes de teclado, etiquetas y verificación en el candidato. [CI M02](https://github.com/DarkLast98/Arquitectura/actions/runs/46079317875) · [M03](knowledge-m03.md) · [M04](knowledge-m04.md)
- La implementación conserva los bytes de los contratos I1 y de las migraciones 001–009. Las migraciones 010–012 añaden gobierno, referencias y navegación. Los fixtures de recuperación y contrato usan datos sintéticos. [Migraciones](../../src/Aip.Infrastructure/Postgres/Migrations)
- Se utilizó Docker Engine 29.10.0, .NET SDK 10.0.404, Node 24.19.0, PostgreSQL 17.11 y Keycloak 26.8.1 con Java 21.0.13. La regresión I1 usa Chromium de Debian y el recorrido Knowledge usa Playwright 1.60.0 con Chromium 148.0.7778.96.

## Regresión I1 y dependencias

El 2026-11-27 (America/Bogota), la exportación limpia de `be96cac61b2dbc9380b2b7418c5e46606e76e021` tuvo SHA-256 `dc5b6e75c6783e0bf976fd31bba391879abb24b19b4f48edcc1799c0e87bcfe1`. Pasaron **87 pruebas** con 20 de dominio, 27 de aplicación, 5 de TypeScript, 16 HTTP/PostgreSQL y 19 de navegador. Pasaron también OpenAPI 3.1, JSON Schema 2020-12, reinicio de API, fallo seguro OIDC, repetición de migraciones y rechazo de un checksum alterado.

La auditoría de npm y NuGet completó sin avisos pendientes en los proyectos verificados. Se revisaron los lockfiles y las licencias declaradas por los paquetes restaurados. NuGet registró 17 entradas MIT, 7 Apache-2.0, 1 PostgreSQL y 1 referenciada mediante URL. El lockfile web conserva los metadatos de licencia de sus paquetes y sigue igual al de M02. [Auditoría reproducible](../../scripts/verify-clean-i1.py)

## Knowledge y recuperación

El recorrido del candidato completó **34 grupos** con OIDC, Git sintético, PostgreSQL y Chromium. Aplicó 008–012 a una base con datos de M01 en 007. El reinicio de PostgreSQL conservó las huellas de contenido y gobierno. Un respaldo `pg_dump -Fc` con SHA-256 `510583a747b7e8780523fca6953ee9726dff8c57100e2454e2638d2cab44094d` se restauró con `pg_restore --single-transaction` en una segunda instancia. Coincidieron las huellas de las 15 tablas verificadas. La conexión restaurada usó el rol real de aplicación y confirmó lectura autorizada en A, ausencia del mismo documento en B y cero filas sin contexto.

| Criterio | Evidencia observada |
| --- | --- |
| KH-AC-01 | Regresión completa de I1 sobre la exportación limpia y contratos preservados byte por byte. |
| KH-AC-02 | 401 sin sesión, 403 sin permiso, 404 para recursos ocultos y comprobaciones A/B por identificador. |
| KH-AC-03 | Rol real de aplicación, RLS forzada, contexto alternado, denegación sin contexto y aislamiento tras restaurar. |
| KH-AC-04 | Un administrador sin permiso exacto sigue sin ver la edición restringida. |
| KH-AC-05 | Commit, blob y hash comprobados contra la fuente sintética. Procedencia y clasificación consultadas con ACL. La propiedad se comprobó en el flujo de aprobación. |
| KH-AC-06 | Repetición concurrente con un solo ID, un solo consumo de aprobación y deduplicación por contenido. |
| KH-AC-07 | Conflicto controlado por etiqueta de versión con bytes distintos. La edición anterior sigue publicada. |
| KH-AC-08 | Pruebas dirigidas para rutas fuera de alcance, enlace simbólico, Git inaccesible, metadatos rechazados y entradas no autorizadas. Los límites de tamaño y host están implementados. Cobertura de límites y corpus ampliado pendiente. |
| KH-AC-09 | Fallo de la fuente Git, reversión del lote inducida en la segunda escritura, recuperación de reserva vencida y conservación de la publicación vigente. |
| KH-AC-10 | El lector solo obtiene ediciones publicadas y autorizadas. Revocar aprobación o publicación retira el acceso. |
| KH-AC-11 | Revisión, aprobación, publicación y revocación separadas con evidencia, ETag, auditoría y outbox verificados. |
| KH-AC-12 | Categorías, colecciones, ADR, fichas y referencias sobre recursos visibles, con casos negativos por ACL y organización. |
| KH-AC-13 | Markdown como texto inerte. El diagrama admitido se muestra con alternativa textual y una directiva rechazada queda escapada. El navegador no solicitó recursos remotos del documento. |
| KH-AC-14 | OpenAPI y JSON Schema I1 completos. DTO, ETag, estados HTTP, paginación y errores Knowledge verificados por los casos integrados de cada hito. |
| KH-AC-15 | Reinicio de API y PostgreSQL, respaldo y restauración a segunda instancia. Las huellas y el control de acceso coincidieron. |
| KH-AC-16 | Teclado, foco, reflujo a 320 CSS px, etiquetas, ES/EN y conservación del idioma de la edición en Chromium. Queda la validación con lector de pantalla y fundador. |
| KH-AC-17 | Auditoría con permiso separado, campos mínimos, filtros y conteos de recursos visibles. La inspección de eventos del ensayo no mostró contenido de los snapshots. |
| KH-AC-18 | Un archivo sintético con metadatos inválidos dejó diagnóstico en cuarentena y ningún snapshot del lote. |

## Reproducción

```bash
python3 -B scripts/check-architecture.py
python3 -u -B tests/verify_knowledge_m01.py --with-recovery
docker build -f docker/Dockerfile.gate02 -t aip-gate02:local .
docker run --rm --shm-size 256m --tmpfs /var/lib/postgresql/data \
  -e GIT_OPTIONAL_LOCKS=0 -e GIT_CONFIG_COUNT=1 \
  -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/workspace \
  --mount "type=bind,source=$PWD,target=/workspace,readonly" aip-gate02:local
```

El verificador de I1 requiere un árbol limpio y exporta el commit de trabajo. Los dos recorridos crean sus propios servicios y claves de desarrollo. El ensayo de recuperación usa PostgreSQL desechable, un directorio temporal persistente durante el reinicio y un segundo PostgreSQL para la restauración. Las copias quedan en el directorio privado del ensayo. [Regresión I1](../../scripts/verify-clean-i1.py) · [Recuperación](../../tests/knowledge_recovery_fixture.py)

La comprobación de GitHub Actions se consulta por SHA de la entrega en el workflow de la rama. La revisión de Experience con el fundador y las decisiones de conformidad y aceptación pertenecen a sus responsables humanos. [Workflow](../../.github/workflows/i1.1-core.yml)
