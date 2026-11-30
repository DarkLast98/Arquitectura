# Architecture Knowledge Hub I1.1 · OT-DEV-004

La remediación parte de `3d65e822457183d62aed12e37f76aa8d0a737734`, según la autorización del 30 de noviembre de 2026. Se conservaron los contratos I1 y los bytes de las migraciones 001–012. Las migraciones 013 y 014 agregan consultas para el portal sobre aprobaciones de importación, ejecuciones y acciones disponibles para una versión exacta. Los comandos siguen usando las transacciones y las políticas existentes. [Autorización](../00-estado.md#inicio-i11--ot-dev-001) · [Migraciones](../../src/Aip.Infrastructure/Postgres/Migrations)

| Alcance | Verificación |
| --- | --- |
| KH-F01 | Respaldo restaurado en una instancia aislada. Compose mantuvo la red de demostración, los tres volúmenes, PostgreSQL y Keycloak. Se comprobó previsualización positiva con datos sintéticos, duplicados y cuarentena. |
| KH-F02 | Angular lista aprobaciones vigentes para el ejecutor y muestra el commit, las rutas, la vigencia y la huella antes de confirmar. Chromium verificó importación, conflicto, cuarentena y consulta del resultado tras perder la respuesta. La ejecución incorpora borradores y conserva una sola reserva por aprobación. |
| KH-F03 | Chromium verificó revisión, aprobación, publicación y ambas revocaciones sobre versiones exactas. Pasaron los casos de clasificación restringida, ETag obsoleto, autoaprobación denegada y consulta cruzada denegada. |
| KH-F04 | Pasaron los filtros combinados por operación, actor, recurso y rango de fechas en el portal. La URL restaura filtros y el cambio de organización los retira. El servidor exige capacidad efectiva de auditoría. |
| KH-F05 | Chromium con Orca 46.1 en Linux verificó anuncios de controles en ES/EN. Se verificaron foco por teclado, cancelación y retorno desde los diálogos, zoom real al 400 % y reflujo a 320 CSS px en detalle, previsualización, gobierno, importación y auditoría. |

La prueba de lector de pantalla observó las frases que Orca envió a Speech Dispatcher. La escucha humana y la validación con otros lectores y plataformas quedan para la revisión de Experience. La aceptación funcional independiente y el dictamen de GATE-02 siguen pendientes. [Expediente de GATE-02](knowledge-gate02.md)

## Actualizar el Compose local de aceptación

El script actúa sobre el proyecto `aip-i1` existente. Verifica la rama, el árbol de trabajo, el SHA, el registro de migraciones, la configuración efectiva de Compose y los servicios persistentes. Crea un respaldo privado de PostgreSQL y lo restaura en Docker sin red antes de aplicar las migraciones. Reconstruye API y herramientas, aplica las migraciones en una transacción, y ejecuta el smoke HTTPS. El modo `--demo` exige la configuración y el smoke autenticado del fixture local. Un fixture existente conserva ese modo al invocar el script sin la opción. [Script de sincronización](../../scripts/sync-aip.sh)

```bash
./scripts/sync-aip.sh --demo --commit "$(git rev-parse HEAD)"
```

La configuración de demostración se encuentra en `.local/ot-ops-003/compose.knowledge-demo.yaml`. Los respaldos, el checksum, el registro de restauración y el smoke de cada corrida quedan en `.local/sync-aip/`. El script se detiene ante un fallo e indica su etapa y el directorio de evidencia. Cada restauración de la base de trabajo queda a cargo del operador.

## Comandos, permisos y trazabilidad

- **Importaciones** requiere el permiso de importación por fuente vigente. El aprobador designado registra la aprobación fuera del portal. El servidor valida de nuevo la organización, el ejecutor, la fuente, el commit, las rutas, el digest, la vigencia y el uso único en el comando. Angular usa el UUID de aprobación como clave de idempotencia. Ante una respuesta incierta, la consulta por aprobación obtiene el resultado autorizado de la misma ejecución. [Importación M02](knowledge-m02-preview.md) · [Adaptador HTTP](../../web/src/app/adapters/http-knowledge-gateway.ts)
- **Gobierno de la versión** ofrece los controles efectivos en la vista de gestión. Se valida el ETag de la edición y se usa evidencia verificada para revisión y aprobación. Los controles dependen de la clasificación, los permisos, el estado y la segregación. La API vuelve a comprobar todas las precondiciones antes de registrar el comando. [Gobierno M03](knowledge-m03.md) · [Controles por versión](../../src/Aip.Infrastructure/Postgres/Migrations/014_knowledge_portal_governance.sql)
- **Auditoría** acepta identificadores de actor y recurso, operación y límites de fecha. Los límites de fecha y hora local se envían como instantes RFC 3339 en UTC. Los eventos y totales conservan el contexto de la organización y el predicado de visibilidad del recurso. [Contrato del adaptador](../../src/Aip.Api/Adapters/Http/KnowledgeGovernanceEndpoints.cs)

## Validación reproducible

```bash
python3 -B scripts/check-architecture.py
python3 -u -B tests/verify_knowledge_m01.py --with-recovery
```

El recorrido aislado usa Git sintético, PostgreSQL, OIDC y Chromium. Los casos de comandos prueban aprobación, confirmación por teclado, recuperación de estado, segregación, ETags, auditoría e aislamiento. [Casos de Chromium](../../web/e2e/knowledge-commands.mjs) · [Regresión de I1 y recuperación](knowledge-gate02.md) · [Workflow de la rama](../../.github/workflows/i1.1-core.yml)
