# Architecture Knowledge Hub I1.1 · M04

M04 implementa las vistas de documentos, categorías, colecciones, ADR y fichas de agentes en Angular. La navegación conserva los filtros en la URL dentro de la organización seleccionada. El cambio de organización cancela las consultas anteriores y limpia su contenido. Los listados y sus totales se calculan sobre las versiones visibles para el actor.

- La ficha muestra procedencia, SHA-256, estado editorial, referencias visibles e historial. La comparación lee dos snapshots autorizados. La interfaz ES/EN conserva la versión seleccionada y el idioma original.
- Los bloques `flowchart` y `sequenceDiagram` admitidos se representan como nodos y flechas de texto. Las directivas y sintaxis fuera del subconjunto se muestran como fuente escapada. El contenido de los documentos se interpola como texto.
- El portal ofrece previsualización con las fuentes autorizadas para el actor. La auditoría aparece con permiso explícito. El endpoint de lectura `/knowledge/capabilities` abastece estos controles de Angular. Los comandos y las consultas siguen comprobando los permisos en el servidor.
- La ejecución de importaciones y los comandos de gobierno están disponibles en la API reconciliada. La ficha de agente es una consulta documental.

## Recorrido reproducible

```bash
python3 -u -B tests/verify_knowledge_m01.py --with-portal
```

El verificador instala un conjunto sintético en un entorno aislado. Chromium abre el catálogo con OIDC. El perfil lector filtra por colección, navega entre ADR y fichas de agentes, comprueba el historial y cambia de idioma. El perfil con permiso de previsualización selecciona una fuente, un commit y las rutas. El administrador con permiso de auditoría filtra las operaciones visibles. El mismo recorrido prueba teclado, reflujo a 320 CSS px, error temporal de lectura y cambio de organización. [Casos de navegador](../../web/e2e/knowledge-portal.mjs)

El 2026-11-27 pasaron los cuatro grupos de M04 dentro del recorrido completo del candidato `be96cac61b2dbc9380b2b7418c5e46606e76e021`. El recorrido confirmó la conservación del idioma de la edición, el foco del enlace «Saltar al contenido», el error saneado ante Git inaccesible y la recuperación de una consulta temporalmente fallida. [Evidencia de GATE-02](knowledge-gate02.md)
