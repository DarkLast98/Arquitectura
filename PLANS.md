# Plan de evolución de AIP

**I1 / Trabajo B: refactorización Clean Architecture/hexagonal validada técnicamente; revisión y fusión humanas pendientes del PR #1.** Evidencia: usuario «aprobado, implementa el PR», referido a PLAN-I1-B v1.0 en `469f2dc`. No se autoriza fusión automática, despliegue ni I2.

## Refactorización autorizada de I1

La instrucción posterior del usuario de trabajar entorno/código con Clean Architecture y arquitectura hexagonal autoriza [ADR-0015](docs/decisiones/0015-clean-architecture-hexagonal.md) y el [plan de refactorización](docs/delivery/refactor-clean-hexagonal-i1.md). Incluye capas compilables, puertos/adaptadores, frontend y verificador local. Preserva el alcance aprobado. Aceptación repetida en exportación limpia sobre `1d5eeb7`: 67 pruebas y verificaciones de arquitectura correctas; dictamen favorable dentro de I1.

## Trabajo B

[Plan aprobado](docs/delivery/plan-implementacion-i1-trabajo-b.md), [dictamen final y matriz de aceptación](docs/delivery/revision-tecnica-final-i1.md), [ejecución local](docs/delivery/ejecucion-local-i1.md). Rama `feature/i1-catalog-foundation`, creada desde `main/25c4fcc`.

| Etapa de I1 | Resultado | Estado |
| --- | --- | --- |
| B0 | Aprobación registrada, versiones fijadas, contratos, OIDC configurable y migraciones locales. | Implementado y verificado. |
| B1 | Recorrido completo capacidad/aplicación/relación con membresía, RLS, revisión y auditoría. | Implementado y verificado. |
| B2 | Tres entidades, dos relaciones, operaciones y pantallas de SPEC-CAT-001. | Implementado y verificado. |
| B3 | Contratos, concurrencia, reinicio y seguridad OIDC; instrucciones y evidencia. | Verificación técnica superada; revisión humana del PR pendiente. |

Se reutilizaron partes compatibles del prototipo `work/52c653d`; su autenticación por contraseña no se importa y su evidencia no valida esta rama. Cada prueba reportada corresponde a la implementación OIDC actual. La [frontera con v0.2](docs/delivery/compatibilidad-metamodelo-v02.md) se conserva.

## Resoluciones y pendientes

| ID | Resolución / estado |
| --- | --- |
| P-01 | Resuelto: aprobación explícita de PLAN-I1-B v1.0 / PR #1 registrada en [estado](docs/00-estado.md). |
| P-02 | Resuelto para desarrollo: Keycloak 26.8.1, dos clientes/realms HTTPS, Code + PKCE/PAR y membresías verificadas en servidor/base. |
| P-03 | Resuelto para I1: versiones soportadas de ADR-0014 fijadas y compiladas; dependencias con lockfiles. |
| P-04 | Resuelto para I1: SPEC-CAT-001 v0.1.0 aprobada en el alcance del plan y conservada intacta. |
| P-05–P-10 | Mercado financiero, jurisdicción, agentes, derechos de paquetes, operación productiva y necesidad de grafo continúan diferidos en [estado](docs/00-estado.md). |

## Evolución posterior

| Etapa | Resultado orientativo | Condición de salida |
| --- | --- | --- |
| D0 | Fundación de producto, arquitectura y catálogo. | Completada; decisiones y límites documentados. |
| I1 | Catálogo manual aislado por organización. | Pruebas superadas y revisión humana del PR. |
| I1.1 | Knowledge Hub con catálogo, importación y gobierno de documentos versionados. | M01 aceptado, M02–M04 verificados técnicamente. GATE-02 abierto para revisión del rediseño, seguridad, recuperación y aceptación. |
| I2 | Paquetes de conocimiento versionados y activación organizacional. | Alcance/ADR aprobados y compatibilidad con registros I1 demostrada. |
| I3 | Evidencia, vistas y gobierno desde estrategia hasta solución. | Revisión ligada a versiones exactas y evidencia recuperable. |
| I4 | Un caso asistido acotado por agentes. | Calidad, límites y aprobación antes de persistir. |
| I5 | Especialización financiera y corpus jurisdiccional acotado. | Fuentes verificadas, aplicabilidad, vigencia y revisión profesional. |

I2–I5 son propuestas, sin fechas ni capacidad asignadas. Neo4j, runtime de agentes y entidades futuras quedan diferidos. Las propuestas de evolución adicionales se rastrean por capacidad hasta que se ratifique su correspondencia con los incrementos de esta tabla.

## Siguiente incremento recomendado

La revisión independiente de I1.1 usa el expediente GATE-02 y el SHA exacto del candidato. La definición de I2 puede avanzar como diseño candidato bajo AIP-MEO-001. Incluye el mapeo de los cinco tipos estables, el manifiesto versionado, la activación organizacional y ADR propuestos sobre compatibilidad y migración de esquemas. Mantener datos y contratos I1 durante la transición. Implementar I2 requiere una nueva aprobación expresa. [Estado](docs/00-estado.md) · [Expediente técnico de referencia](docs/delivery/knowledge-gate02.md)
