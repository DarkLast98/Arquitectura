# Estado de AIP

## Actualización: Docker local de I1 — 2026-11-05

El usuario autorizó explícitamente migrar la estructura para ejecutarla en Docker. Se implementó la propuesta de desarrollo local en la rama `feature/docker-local-i1`, con [guía de ejecución](delivery/ejecucion-docker-i1.md) y [ADR-0016](decisiones/0016-desarrollo-docker-compose.md). **No autoriza producción, I2, agentes, fusión automática ni publicación de imágenes**. [GitHub Actions #42072985825](https://github.com/DarkLast98/Arquitectura/actions/runs/42072985825) validó en Linux el build, arranque Compose, preparación/migraciones PostgreSQL y smoke HTTPS/API/contratos/OIDC del commit `ea9ef066de0c189e03a9123cede6a3107d515946`. Quedan pendientes las pruebas manuales en Windows y la aceptación funcional/OIDC/RLS completa; no se fusionó el PR. El estado histórico de PR #1 descrito abajo corresponde a 2026-10-21.

**Fecha:** 2026-10-21 America/Bogota. **Fase:** I1 refactorizado a Clean Architecture/hexagonal y validado técnicamente; revisión/fusión humanas pendientes del PR #1. **Fusión:** no autorizada automáticamente. **Producción e I2:** fuera de alcance.

## Evidencia y autorización

| Fecha | Fuente | Alcance |
| --- | --- | --- |
| 2026-10-19 | Definición del producto por el usuario y [ADR-0001](decisiones/0001-definir-antes-de-implementar.md). | Definir antes de codificar; fundación documental de AIP. |
| 2026-10-19 | Publicación documental y aprobación anterior. | Prototipo local `work/52c653d`, conservado; no valida OIDC de Trabajo B. |
| 2026-10-19 | Solicitud «AIP — Trabajo B: Preparación e implementación de I1». | Plan y PR desde la última main; no aceptar ADR ni codificar sin autorización posterior. |
| 2026-10-20 UTC / 2026-10-19 America/Bogota | Usuario «aprobado, implementa el PR», referido al PR [#1](https://github.com/DarkLast98/Arquitectura/pull/1), PLAN-I1-B v1.0 en `469f2dc`. | Autoriza B0–B3 e implementación exclusiva de SPEC-CAT-001, con OIDC configurable. Acepta ADR-0002/0003/0004/0006/0008/0009/0010, fronteras de 0011, y ADR-0013/0014 para I1. Sin agentes, Neo4j, cambios incompatibles del metamodelo, despliegue productivo o fusión automática. |

La petición del usuario de revisión técnica final del 2026-10-21 confirma arquitectura y alcance I1 para validación y mantiene la fusión condicionada. Autoriza corregir defectos bloqueantes dentro de I1; no autoriza producción, fusión automática o I2.

El commit `6a187c1` registra la autorización antes de los commits de implementación. Se concreta el proveedor de desarrollo recomendado en Keycloak **26.8.1**, release oficial estable de 2026-10-13, ejecutado con JDK 21. Certificados, secretos y sujetos de prueba se preparan localmente fuera de Git. La visión comercial y los diseños futuros no se consideran validados por estas pruebas.

## Autorización de refactorización

2026-10-21 America/Bogota: el usuario solicita «trabaja el entorno de desarrollo y codigo bajo clean architecture, en una arquitectura exagonal». Autoriza reorganizar entorno/código de I1 conforme a [ADR-0015](decisiones/0015-clean-architecture-hexagonal.md), preservando SPEC-CAT-001, contratos, comportamiento y datos. No requiere volver a pedir aprobación del mismo trabajo. [Plan, criterios y evidencia](delivery/refactor-clean-hexagonal-i1.md). El dictamen anterior corresponde al commit evaluado y no valida automáticamente esta refactorización.

## Resultado de Trabajo B

- Un host .NET modular sirve catálogo y Angular por HTTPS; OIDC oficial Code + PKCE/PAR, cookie segura y antiforgery. Sin contraseñas en AIP ni tokens OIDC en el navegador.
- PostgreSQL transaccional con sujeto `(issuer,sub)`, membresías activas, RLS forzada, rol no propietario, permisos por columna, FKs organizacionales, revisión optimista y auditoría atómica.
- Tres tipos de entidad y dos relaciones estables; altas, consultas, edición permitida, archivo lógico, filtros/páginas y errores uniformes.
- Verificación completa tras Clean/hexagonal: **67 pruebas** (6 dominio, 21 aplicación, 5 TypeScript, 16 API/base, 19 navegador), más dependencias entre capas, contratos, reinicio, migraciones y fallo seguro OIDC. [Dictamen vigente, matriz y evidencia](delivery/refactor-clean-hexagonal-i1.md).
- [Ejecución local](delivery/ejecucion-local-i1.md) documentada. No se despliega infraestructura ni se fusiona el PR.

## Línea base y coordinación

`feature/i1-catalog-foundation` parte de `main/25c4fccdec6304f34b3e068a93740bfbb830f20b`. La última consulta remota sigue mostrando main en esa base y esta rama; no se dispone de v0.2 publicado para comparar semántica. [SPEC-CAT-001](specs/catalogo-arquitectonico.md) y [ontología estable](architecture/ontologia.md) permanecen intactas. Sus notas originales de propuesta son históricas; esta autorización posterior define el estado de I1.

Se reutilizó código compatible de catálogo/interfaz del prototipo local, sustituyendo completamente su identidad por OIDC y verificando de nuevo esta rama. No se importan ADR de identidad local ni resultados de pruebas previas. [Regla de compatibilidad con v0.2](delivery/compatibilidad-metamodelo-v02.md).

## Pendientes

| ID | Asunto | Estado / cuándo bloquea |
| --- | --- | --- |
| P-01 | Aprobación de Trabajo B. | Resuelto para I1 mediante la evidencia anterior. |
| P-02 | IdP/cliente/membresías de desarrollo. | Resuelto para I1; operación productiva permanece diferida. |
| P-03 | Versiones soportadas y compatibilidad. | Resuelto para I1; seguir mantenimiento de parches mediante revisión. |
| P-04 | Tipos, operaciones, roles y aceptación del catálogo. | Resuelto para I1; revisión del resultado del PR pendiente. |
| P-05 | Validar comprador, usuario y subsegmento financiero. | Priorización comercial y paquete financiero piloto. |
| P-06 | Jurisdicción, materia, fuentes oficiales y revisores. | Implementación y evaluación regulatoria. |
| P-07 | Proveedores, datos, framework y evaluación agéntica. | Ejecución de agentes; no I1. |
| P-08 | Licencias, derechos de contenido y confianza editorial. | Distribución/instalación de paquetes. |
| P-09 | Residencia, retención, recuperación, disponibilidad y operación de identidad/secretos. | Piloto productivo con datos reales. |
| P-10 | Necesidad, aislamiento y viabilidad comercial de Neo4j. | Solo eventual adopción de grafo. |

## Próxima acción

Revisar el [dictamen favorable de la refactorización Clean/hexagonal](delivery/refactor-clean-hexagonal-i1.md) y el head publicado del PR #1; cualquier fusión corresponde a una decisión humana. Después, definir I2 y comparar v0.2 cuando exista una fuente publicada, sin alterar contratos I1 ni comenzar ese desarrollo por esta autorización. [PLANS](../PLANS.md) mantiene el alcance recomendado.

## Revisión final anterior de integración

Código evaluado `2a27cb8`, con dependencias reinstaladas, cachés vacías, PostgreSQL y Keycloak nuevos. 41 pruebas pasan, contratos y migraciones verificados; se corrigieron permisos de auditoría en variantes de URL, validación Unicode y avisos npm, y se activó validación `date-time` en Python. La [matriz final](delivery/revision-tecnica-final-i1.md) vincula AC-01–14, OIDC-01–07, ADR y resultados sanitizados. SPEC y ontología no cambian. El PR recibe los commits mediante Git; la API REST de GitHub está bloqueada por el proxy, por lo que no se afirma una actualización de su descripción ni una aprobación remota. No se fusiona ni despliega.

## Validación vigente de Clean Architecture / hexagonal

Commit `1d5eeb7acb7458629ee6f8be1bfca133259767b0`: 67 pruebas correctas en exportación limpia, datos/cachés nuevos y auditorías npm/NuGet sin avisos. Núcleos .NET/TypeScript independientes, puertos tipados y adaptadores explícitos; RLS, OIDC, concurrencia y auditoría conservados. SPEC, ontología, contratos y migraciones permanecen intactos. [Matriz AC/OIDC/HEX y evidencia](delivery/refactor-clean-hexagonal-i1.md). El intento transitorio de preflight TIME_WAIT y su corrección están registrados; no se omite como si hubiese pasado. La API GitHub permanece bloqueada, sin atribuir aprobación o checks remotos. Sin fusión, producción o I2.

## Inicio I1.1 — OT-DEV-001
Autorización expresa de desarrollo en rama independiente tras GATE-01 GO. Base técnica Docker 0075446b5acd90dce7b69049cc13a471407e1480, descendiente de I1 main a6db52d5. Alcance: módulo documental aislado, versiones, búsqueda, importación Git controlada, revisión/aprobación/publicación separadas, colecciones y auditoría; sin alterar I1. Evidencias y documentos institucionales privados permanecen fuera de este repositorio público. No merge ni despliegue. Los estados de octubre anteriores son históricos.

**2026-11-27, America/Bogota · requisito confirmado.** El usuario entregó OT-DEV-001 y autorizó ejecutar M01 tras el preflight, con GATE-01 GO — READY y GOV-DEC-005/007/008/009. La rama es `feature/i1.1-knowledge-hub` y el punto de partida es `9885a0f`. Aplican SPEC-KH-001, PLAN-I1.1 y MODEL-KH-001 v0.3.0, UX-SPEC-KH-001, UX-AC-001 y UX-I18N-001 v1.0.0, y la enmienda KH-RECON-001 con OpenAPI Knowledge v0.4.0. M01 cubre persistencia y consulta de un snapshot sintético, autorización documental y visualización bilingüe. La regresión integral, seguridad de entrega y recuperación corresponden a GATE-02.

**M01 · VALIDATED.** El commit `4d5dbd3156bf755dcadb9ded9adbf761781d6c48` pasó las verificaciones de arquitectura, compilación y recorrido con PostgreSQL, Keycloak y Chromium. La evidencia de M01 y los pendientes del incremento están registrados en la [entrega de la fundación documental](delivery/knowledge-m01.md).

**2026-11-27, America/Bogota · OT-DEV-003.** M01 quedó verificado además en el Compose habitual `aip-i1`, con la migración 007, datos de demostración, OIDC, ACL, aislamiento, navegación desde I1 e interfaz bilingüe. La orden activa la continuación local de M02 tras esa comprobación. Aplican SPEC-KH-001 y PLAN-I1.1 v0.3.0 bajo KH-RECON-001 y OpenAPI Knowledge v0.4.0. Los commits de M01 se conservan para revisión independiente. [Evidencia del Compose habitual](delivery/knowledge-m01.md#validación-funcional-en-aip-i1--ot-dev-003)

**M02 · Primera entrega.** Previsualización no mutante y consulta de versiones verificadas con 46 pruebas .NET y el recorrido aislado de PostgreSQL, Keycloak, Git sintético y Chromium. [Evidencia de la previsualización](delivery/knowledge-m02-preview.md#verificación-de-la-previsualización)

**2026-11-27, America/Bogota · ACC-KH-M01-001.** Executive Office aceptó funcionalmente M01 y confirmó la continuidad de M02 conforme a SPEC-KH-001, PLAN-I1.1 y MODEL-KH-001 v0.3.0, KH-RECON-001 y OpenAPI Knowledge v0.4.0. La orden cubre las pruebas con datos sintéticos y el push normal a `feature/i1.1-knowledge-hub` tras revisar el historial, los contratos y la confidencialidad. [Aceptación del fundador](delivery/knowledge-m01.md#aceptación-funcional-acc-kh-m01-001)

**2026-11-27, America/Bogota · M02 VALIDATED localmente.** El commit `a706d4cb5fc7a6206bbe3e1dce8ff7aec37ac629` pasó 47 pruebas .NET y 23 grupos de comprobaciones integradas. Se verificaron la aprobación de un solo uso, importación idempotente, cuarentena, reversión de lotes, historial y preservación de la publicación anterior con ACL y RLS. [Evidencia y reproducción](delivery/knowledge-m02-preview.md#verificación-integrada-y-reproducción)

**2026-11-27, America/Bogota · HITL-ENG-001, requisito confirmado.** El usuario reanudó el push normal a `feature/i1.1-knowledge-hub` y la implementación de M03 y M04 bajo OT-DEV-001, SPEC-KH-001 y MODEL-KH-001 v0.3.0, KH-RECON-001, OpenAPI Knowledge v0.4.0 y UX-SPEC-KH-001 v1.0.0. La orden incluye preparar la evidencia de GATE-02. La rama remota recibió los siete commits de M01 y M02 hasta `67f88f11b095e74c5facb2cbd8e70bfa506f1735`. La CI completó arquitectura, restore bloqueado, compilación Release y pruebas .NET. [CI del cierre de M02](https://github.com/DarkLast98/Arquitectura/actions/runs/46079317875)

**2026-11-27, America/Bogota · M03 y M04 verificados técnicamente.** Gobierno, auditoría, referencias y portal ES/EN superaron el recorrido integrado del candidato `be96cac61b2dbc9380b2b7418c5e46606e76e021`. El expediente GATE-02 reúne 87 pruebas de regresión I1, 34 grupos Knowledge, revisión de dependencias y ensayo de respaldo y restauración. La revisión independiente y la decisión del gate quedan a cargo de sus responsables humanos. [M03](delivery/knowledge-m03.md) · [M04](delivery/knowledge-m04.md) · [Expediente GATE-02](delivery/knowledge-gate02.md)

**2026-11-30, America/Bogota · OT-DEV-004, requisito confirmado.** La orden autoriza KH-F01–KH-F05 desde `3d65e822457183d62aed12e37f76aa8d0a737734` en `feature/i1.1-knowledge-hub`, bajo GOV-DEC-005/007/009/010/012. Aplican UX-SPEC-KH-001 v1.0.0, UX-AC-001, KH-RECON-001 y los comandos de OpenAPI Knowledge v0.4.0. El alcance incluye automatización del Compose local con respaldo, importación y gobierno en Angular, filtros de auditoría, accesibilidad y preparación local del piloto AEF. La aceptación del fundador y el dictamen de GATE-02 siguen pendientes.

La [entrega de remediación](delivery/knowledge-remediation-i11.md) describe la sincronización local, los permisos que gobiernan el portal y las verificaciones de KH-F01–KH-F05.

**2026-11-30, America/Bogota · AIP-MEO-001, requisito confirmado.** Se autoriza el rediseño de I1.1 en OT-EXP-004 / OT-DEV-005, su verificación para GATE-02 y la preparación local de AEF. La línea base es `7d94fb41bbaf29f05b8b1208917aa5199a4af263`. Aplican UX-SPEC-KH-001, UX-AC-001, UX-I18N-001 y KH-RECON-001 con OpenAPI Knowledge v0.4.0. UX-VIS-001 queda pendiente de evidencia que identifique la versión evaluada. I2, ADE, PKW y ALTM permanecen en diseño candidato. La decisión de GATE-02 corresponde a Executive Office.

**2026-11-30, America/Bogota · AIP-MEO-002, requisito confirmado.** Se autoriza resolver las brechas técnicas de I1.1, sincronizar por push normal en `feature/i1.1-knowledge-hub` y verificar el CI del SHA exacto. La revisión UX-17 comprende los seis flujos P0 de UX-AC-001. La aceptación visual y la decisión de GATE-02 mantienen su revisión independiente.
