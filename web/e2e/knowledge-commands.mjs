import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const origin = "https://api:7240";
const id = suffix => "00000000-0000-4000-8000-" + suffix.padStart(12, "0");
const org = id("a");
const base = organization => origin + "/api/v1/organizations/" + organization + "/knowledge";
const sync = base(org) + "/synchronizations";
const { passwords } = JSON.parse(readFileSync("/state/secrets.json", "utf8"));
const browser = await chromium.launch();

async function portal(profile) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(origin + "/auth/login?returnUrl=/knowledge");
  await page.locator("#username").fill(profile);
  await page.locator("#password").fill(passwords[profile]);
  await page.locator("#kc-login").click();
  await expect(page.getByLabel("Organización")).toBeVisible({ timeout: 30000 });
  const session = await context.request.get(origin + "/api/session");
  assert.equal(session.status(), 200);
  return { page, request: context.request, csrf: (await session.json()).csrf_token };
}

async function prepare() {
  const architect = await portal("architect");
  const entries = [];
  for (const [label, path] of Object.entries({ new: "portal", duplicate: "guide", quarantine: "bad", conflict: "conflict" })) {
    const response = await architect.request.post(sync + "/preview", {
      headers: { "X-CSRF-TOKEN": architect.csrf },
      data: { source_id: id("3fc"), commit_sha: "e".repeat(40), paths: ["docs/" + path + ".md"] },
    });
    assert.equal(response.status(), 200);
    const preview = await response.json();
    assert.equal(preview.items[0].disposition, label === "quarantine" ? "quarantined" : label);
    entries.push([label, preview]);
  }
  console.log(JSON.stringify(Object.fromEntries(entries)));
}

async function verifyImports() {
  const architect = await portal("architect");
  const admin = await portal("admin");
  const { page } = admin;
  await expect(architect.page.getByRole("link", { name: "Importaciones" })).toHaveCount(0);
  assert.equal((await architect.request.get(sync + "/approvals")).status(), 403);
  assert.equal((await admin.request.get(base(id("b")) + "/synchronizations/approvals")).status(), 403);
  await page.getByRole("link", { name: "Importaciones" }).click();
  await expect(page.getByRole("link", { name: "Previsualizar importación" })).toHaveCount(0);
  const approvals = page.getByLabel("Aprobación de importación", { exact: true });
  await expect(approvals.locator(`option[value="${id("e05")}"]`)).toHaveCount(0);
  await expect(approvals.locator(`option[value="${id("e06")}"]`)).toHaveCount(0);
  await approvals.selectOption(id("e01"));
  await expect(page.getByText("docs/portal.md", { exact: true })).toBeVisible();
  const execute = page.getByRole("button", { name: "Ejecutar importación", exact: true });

  let posts = 0;
  page.on("request", request => { if (request.url() === sync && request.method() === "POST") posts++; });
  await execute.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Ejecutar importación" });
  await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(execute).toBeFocused();
  assert.equal(posts, 0);

  await page.route(sync, async route => {
    const request = route.request();
    assert.equal(request.headers()["idempotency-key"], id("e01"));
    assert.equal((await route.fetch()).status(), 201);
    await route.abort();
  }, { times: 1 });
  await execute.click();
  await dialog.getByRole("button", { name: "Confirmar", exact: true }).click();
  await page.getByRole("button", { name: "Buscar ejecución por aprobación" }).click();
  const result = page.getByRole("region", { name: "Resultado de la importación" });
  await expect(result).toContainText("Borrador incorporado");
  assert.equal(posts, 1);
  const current = await admin.request.get(sync + "/approvals/" + id("e01") + "/result");
  assert.equal(current.status(), 200);
  const run = await current.json();
  assert.equal(run.result.imported_count, 1);
  assert.equal(run.items[0].path, "docs/portal.md");
  assert.ok(/^[0-9a-f]{64}$/.test(run.items[0].content_sha256));
  assert.equal((await architect.request.get(sync + "/" + run.result.id + "/result")).status(), 403);
  assert.equal((await admin.request.get(base(id("b")) + "/synchronizations/" + run.result.id + "/result")).status(), 404);
  await page.route(sync + "/" + run.result.id + "/result", route => route.fulfill({
    status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "KH_IMPORT_NOT_FOUND" }),
  }), { times: 1 });
  await page.getByRole("button", { name: "Actualizar estado" }).click();
  await expect(page.getByRole("alert")).toContainText("El recurso no está disponible");
  await expect(result).toHaveCount(0);

  for (const [approval, status] of [["e02", "Duplicado"], ["e03", "En cuarentena"]]) {
    await approvals.selectOption(id(approval));
    await execute.click();
    await dialog.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(result.getByRole("listitem")).toContainText(status);
  }
  await expect(result).toContainText("KH_METADATA_INVALID");
  await expect(result).not.toContainText("Contenido sintético M02");
  await approvals.selectOption(id("e04"));
  await execute.click();
  await dialog.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("La edición entra en conflicto");
  assert.equal(posts, 4);
  await page.getByLabel("Organización").selectOption(id("b"));
  await expect(page.getByRole("link", { name: "Importaciones" })).toHaveCount(0);
  await expect(result).toHaveCount(0);
  console.log("PASS authorized approval selection, keyboard confirmation, import, idempotent status recovery, duplicate, quarantine and conflict");
}

async function verifyGovernance(documentId, version) {
  const architect = await portal("architect");
  const admin = await portal("admin");
  const reader = await portal("reader");
  const doc = `/documents/${documentId}/versions/${version}`;
  const api = base(org) + doc;
  const management = origin + `/org/${org}/knowledge` + doc + "?view=management";
  const stale = await architect.page.context().newPage();
  const open = page => page.goto(management);
  const capability = async actor => {
    const response = await actor.request.get(api + "/governance");
    assert.equal(response.status(), 200);
    return response.json();
  };
  const command = async (page, name, fields = {}) => {
    await page.getByRole("button", { name, exact: true }).click();
    const modal = page.getByRole("dialog", { name, exact: true });
    await expect(modal).toBeVisible();
    for (const [label, value] of Object.entries(fields)) await modal.getByLabel(label).fill(value);
    const response = page.waitForResponse(r => r.url().startsWith(base(org)) && r.request().method() === "POST");
    await modal.getByRole("button", { name: "Confirmar", exact: true }).click();
    return response;
  };

  assert.equal((await reader.request.get(api + "/governance")).status(), 404);
  assert.equal((await admin.request.get(base(id("b")) + doc + "/governance")).status(), 404);
  assert.equal((await admin.request.get(base(org) + `/documents/${id("cc1")}/versions/${version}/governance`)).status(), 404);
  await Promise.all([open(architect.page), open(stale)]);
  await expect(stale.getByRole("button", { name: "Revisar", exact: true })).toBeVisible();
  const expected = (await architect.request.get(api + "?view=management")).headers().etag;
  const reviewed = await command(architect.page, "Revisar", { "Referencia de evidencia verificada": "fixture:f03-review" });
  assert.equal(reviewed.status(), 201);
  assert.equal(reviewed.request().headers()["if-match"], expected);
  const review = await reviewed.json();
  const rejected = await command(stale, "Revisar", { "Referencia de evidencia verificada": "fixture:f03-review" });
  assert.equal(rejected.status(), 412);
  await expect(stale.getByRole("alert")).toContainText("La revisión documental cambió");
  assert.equal((await capability(architect)).approval_review_id, null);
  const self = await architect.request.post(api + "/approvals", {
    headers: { "If-Match": `"${review.revision}"`, "X-CSRF-TOKEN": architect.csrf },
    data: { review_id: review.id, evidence_ref: "fixture:f03-self-approval" },
  });
  assert.equal(self.status(), 403);
  assert.equal((await self.json()).code, "KH_GOVERNANCE_SEPARATION");
  await expect(architect.page.getByRole("button", { name: "Aprobar", exact: true })).toHaveCount(0);

  await open(admin.page);
  const approved = await command(admin.page, "Aprobar", { "Referencia de evidencia verificada": "fixture:f03-approve" });
  assert.equal(approved.status(), 201);
  assert.equal((await approved.json()).version_id, version);
  await open(architect.page);
  const published = await command(architect.page, "Publicar");
  assert.equal(published.status(), 201);
  const visible = await reader.request.get(api);
  assert.equal(visible.status(), 200);
  assert.equal((await visible.json()).classification, "restricted");

  await open(admin.page);
  const revoke = await command(admin.page, "Revocar publicación", { "Motivo de revocación": "Demostración sintética" });
  assert.equal(revoke.status(), 201);
  await expect(admin.page.getByRole("region", { name: "Acción de gobierno registrada" })).toContainText("Revocada");
  await expect(admin.page.getByRole("heading", { name: "Documento sintético de remediación" })).toHaveCount(0);
  assert.equal((await reader.request.get(api)).status(), 404);

  const alternate = `/documents/${id("cc1")}/versions/${id("cd2")}`;
  await admin.page.goto(origin + `/org/${org}/knowledge` + alternate + "?view=management");
  const revokedApproval = await command(admin.page, "Revocar aprobación", { "Motivo de revocación": "Demostración sintética" });
  assert.equal(revokedApproval.status(), 201);
  assert.equal((await reader.request.get(base(org) + alternate)).status(), 404);
  assert.equal((await reader.request.get(base(org) + `/documents/${id("cc1")}/versions/${id("cd1")}`)).status(), 200);
  console.log("PASS portal review, approval, publication, exact-version revocations, ETags, segregation and restricted documents");
}

async function verifyAudit() {
  const admin = await portal("admin");
  const reader = await portal("reader");
  const { page } = admin;
  const details = await admin.request.get(sync + "/approvals/" + id("e01") + "/result");
  assert.equal(details.status(), 200);
  const resource = (await details.json()).result.id;
  const denied = await reader.request.get(base(org) + "/audit-events?resource_id=" + resource);
  assert.equal(denied.status(), 403);
  assert.equal((await admin.request.get(base(id("b")) + "/audit-events?resource_id=" + resource)).status(), 403);
  await page.getByRole("link", { name: "Auditoría" }).click();
  await page.getByLabel("ID del actor").fill(id("1"));
  await page.getByLabel("ID del recurso").fill(resource);
  await page.getByLabel("Operación").fill("synchronization_succeeded");
  const from = page.getByLabel("Desde (hora local)");
  const to = page.getByLabel("Hasta (hora local)");
  const search = page.getByRole("button", { name: "Buscar", exact: true });
  await from.fill("2020-01-01T00:00");
  await to.fill("2000-01-01T00:00");
  await expect(search).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("La fecha desde");
  await to.fill("2090-01-01T00:00");
  const response = page.waitForResponse(r => r.url().includes("/audit-events?") && r.url().includes("resource_id="));
  await search.click();
  const filtered = await response;
  assert.equal(filtered.status(), 200);
  const query = new URL(filtered.url()).searchParams;
  assert.equal(query.get("actor_id"), id("1"));
  assert.equal(query.get("resource_id"), resource);
  assert.equal(query.get("from"), "2020-01-01T00:00:00.000Z");
  assert.equal(query.get("to"), "2090-01-01T00:00:00.000Z");
  const events = await filtered.json();
  assert.equal(events.total, 1);
  assert.equal(events.items[0].resource_id, resource);
  await expect(page.getByText(resource, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("ID del actor")).toHaveValue(id("1"));
  await expect(from).toHaveValue("2020-01-01T00:00");
  await page.getByLabel("ID del actor").fill(id("2"));
  await search.click();
  await expect(page.getByText("No hay eventos visibles para este filtro")).toBeVisible();
  await page.getByLabel("Organización").selectOption(id("b"));
  await expect(page.getByRole("link", { name: "Auditoría" })).toHaveCount(0);
  assert.equal(new URL(page.url()).searchParams.has("resource_id"), false);
  console.log("PASS portal audit actor, resource and date filters, saved URL and tenant isolation");
}

try {
  switch (process.argv[2]) {
    case "--prepare": await prepare(); break;
    case "--import": await verifyImports(); break;
    case "--governance": await verifyGovernance(process.argv[3], process.argv[4]); break;
    case "--audit": await verifyAudit(); break;
    default: throw new Error("Unknown Knowledge command test mode");
  }
} finally {
  await browser.close();
}
