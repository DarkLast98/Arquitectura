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

try {
  switch (process.argv[2]) {
    case "--prepare": await prepare(); break;
    case "--import": await verifyImports(); break;
    default: throw new Error("Unknown Knowledge command test mode");
  }
} finally {
  await browser.close();
}
