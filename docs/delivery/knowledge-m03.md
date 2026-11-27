# Architecture Knowledge Hub I1.1 · M03

M03 aplica HITL-ENG-001, KH-DEC-01, KH-DEC-02, KH-DEC-05 y KH-DEC-08. Los comandos de revisión, aprobación, publicación y revocación son independientes. Cada comando vincula la edición al documento, exige permiso documental vigente, CSRF y el ETag de la revisión del agregado.

- La revisión y la aprobación exigen evidencia verificada y registrada administrativamente. Para D0–D2 se exige el propietario con autoridad vigente. D3 y D4 requieren una designación de arquitectura y fundador, respectivamente. El aprobador siempre es distinto del revisor. Para D3 y D4 también es distinto del importador.
- Una publicación sustituye la edición vigente en su idioma y audiencia. Las versiones anteriores y las revocaciones se conservan como evidencia. La revocación retira de inmediato la lectura de la edición afectada. Los cambios de estado, auditoría y eventos de outbox comparten transacción.
- Las referencias verificadas se aprovisionan como relaciones tipadas. La publicación conserva un enlace de sucesión para el mismo documento e idioma. Las consultas filtran origen y destino según la visibilidad efectiva y omiten diagnósticos sin destino. Las referencias a I1 usan sus entidades existentes.
- La consulta de auditoría requiere rol de administrador y permiso explícito. Los filtros y totales operan sobre eventos de recursos visibles. La respuesta contiene metadatos de auditoría, con detalles de evidencia y motivos reservados al registro de gobierno.

## Verificación integrada

```bash
python3 -B scripts/check-architecture.py
python3 -u -B tests/verify_knowledge_m01.py --with-governance
```

La ejecución del 2026-11-27 pasó 28 grupos integrados con Git sintético, PostgreSQL, Keycloak y Chromium. Incluyó las regresiones M01 y M02, precondiciones ETag, evidencia no verificada, revisión rechazada, separación de actores, publicación 2.0, revocaciones, filtrado de auditoría, conteos transaccionales y rechazo de relaciones cruzadas o cíclicas. [Pruebas HTTP y OIDC](../../web/e2e/knowledge-governance.mjs) · [Fixture SQL](../../tests/knowledge_governance_fixture.py)
