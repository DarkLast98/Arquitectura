import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const origin = "https://api:7240";
const id = (suffix) => "00000000-0000-4000-8000-" + suffix.padStart(12, "0");
const knowledge = origin + "/api/v1/organizations/" + id("a") + "/knowledge";
const { passwords } = JSON.parse(readFileSync("/state/secrets.json", "utf8"));
const browser = await chromium.launch();

async function portal(profile) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(origin + "/auth/login?returnUrl=/knowledge");
  await page.locator("#username").fill(profile);
  await page.locator("#password").fill(passwords[profile]);
  await page.locator("#kc-login").click();
  await expect(page.getByLabel("Organización")).toBeVisible();
  return { page, request: context.request };
}

async function get(actor, route) {
  const response = await actor.request.get(knowledge + route);
  assert.equal(response.status(), 200);
  return response.json();
}

try {
  const reader = await portal("reader");
  const page = reader.page;
  const adr = page.getByRole("link", { name: "ADR sintético" }).or(page.getByRole("link", { name: "Synthetic ADR" }));
  await expect(adr).toBeVisible();
  await expect(page.getByRole("link", { name: "Auditoría" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Previsualizar importación" })).toHaveCount(0);
  const sidebar = page.getByRole("navigation", { name: "Navegación de conocimiento" });
  await expect(sidebar.getByRole("link", { name: "Inicio" })).toHaveAttribute("aria-current", "page");
  const categories = await get(reader, "/categories?language=en-US&limit=1");
  assert.equal(categories.total, 2);
  assert.deepEqual(Object.keys(categories.items[0]).sort(), ["id", "label", "parent_id", "slug"]);
  const collections = await get(reader, "/collections");
  assert.deepEqual(collections.items.map(item => item.id), [id("cb1")]);
  assert.equal((await get(reader, "/documents?collection_id=" + id("cb2"))).total, 0);
  assert.equal((await get(reader, "/decisions")).total, 1);
  assert.equal((await get(reader, "/agents")).total, 1);
  await sidebar.getByRole("link", { name: "Colecciones" }).click();
  await page.getByRole("link", { name: "Selección sintética" }).click();
  await expect(page.getByText("Documentos visibles")).toContainText("1");
  await expect(adr).toBeVisible();
  await sidebar.getByRole("link", { name: "Acceso" }).click();
  await expect(page.getByText("Rol de la sesión")).toBeVisible();
  await expect(page.getByText("Sin capacidad efectiva")).toHaveCount(3);
  await sidebar.getByRole("link", { name: "Búsqueda" }).click();
  await page.getByLabel("Buscar documentos").fill("Término inexistente");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByText("No hay documentos disponibles")).toBeVisible();
  await sidebar.getByRole("link", { name: "Documentos", exact: true }).click();
  await page.getByLabel("Colección").selectOption(id("cb1"));
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(adr).toBeVisible();
  await expect(page.getByRole("link", { name: "Ficha de agente sintética" })).toHaveCount(0);
  await page.getByRole("link", { name: "Agentes" }).click();
  await expect(page.getByRole("link", { name: "Ficha de agente sintética" })).toBeVisible();
  await page.getByRole("link", { name: "Decisiones (ADR)" }).click();
  await expect(page.getByRole("link", { name: "Ficha de agente sintética" })).toHaveCount(0);
  console.log("PASS authorized navigation, localized categories, curated collections, ADR and agent metadata");

  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await adr.click();
  await expect(page.getByRole("heading", { name: "ADR sintético", level: 2 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estado de la decisión" })).toContainText("Sin evidencia de decisión");
  await expect(page.getByText("Vigencia de la fuente sin verificar")).toBeVisible();
  await page.getByRole("navigation", { name: "Tabla de contenido" }).getByRole("link", { name: "Muestra de arquitectura" }).click();
  await expect(page.getByRole("heading", { name: "Muestra de arquitectura" })).toBeFocused();
  await expect(page.getByRole("table").getByRole("columnheader", { name: "Evidencia" })).toBeVisible();
  await expect(page.getByRole("figure")).toContainText("Portal");
  await expect(page.getByRole("figure")).toContainText("Catálogo");
  await expect(page.getByRole("region", { name: "Contenido" })).toContainText("click A");
  await expect(page.getByText("El diagrama se muestra como código de texto.")).toBeVisible();
  assert.equal(requests.some(url => url.includes("fixture.invalid")), false);
  await expect(page.getByRole("heading", { name: "Referencias" })).toBeVisible();
  await page.getByLabel("Comparar con otra versión").selectOption(id("cd2"));
  await expect(page.getByRole("region", { name: "Comparación de contenido" })).toContainText("Second snapshot");
  await page.getByLabel("Idioma de la interfaz").selectOption("en-US");
  await expect(page.getByRole("heading", { name: "Version history" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Content" })).toHaveAttribute("lang", "es-CO");
  await page.getByRole("link", { name: /^1\.1/ }).click();
  await expect(page.getByRole("heading", { name: "Synthetic ADR", level: 2 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Content" })).toHaveAttribute("lang", "en-US");
  await page.setViewportSize({ width: 320, height: 720 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  console.log("PASS safe diagrams and textual fallback, exact versions, authorized comparison, keyboard, reflow and independent locales");

  const architect = await portal("architect");
  const preview = architect.page;
  await expect(preview.getByRole("link", { name: "Previsualizar importación" })).toBeVisible();
  await preview.getByRole("link", { name: "Previsualizar importación" }).click();
  await expect(preview.getByRole("heading", { name: "Previsualizar importación" })).toBeVisible();
  await preview.getByLabel("Fuente", { exact: true }).selectOption(id("3fc"));
  await preview.getByLabel("Commit", { exact: true }).fill("e".repeat(40));
  await preview.getByLabel("Rutas Markdown, una por línea").fill("docs/guide.md\ndocs/bad.md");
  await preview.getByRole("button", { name: "Previsualizar importación" }).click();
  await expect(preview.getByRole("heading", { name: "Huella de la previsualización" })).toBeVisible();
  await expect(preview.getByText("En cuarentena")).toBeVisible();
  await expect(preview.getByText("Contenido sintético M02")).toHaveCount(0);
  await preview.getByLabel("Fuente", { exact: true }).selectOption(id("3fd"));
  await preview.getByRole("button", { name: "Previsualizar importación" }).click();
  await expect(preview.getByRole("alert")).toContainText("El servicio no está disponible");
  await expect(preview.getByRole("heading", { name: "Huella de la previsualización" })).toHaveCount(0);
  await preview.getByLabel("Organización").selectOption(id("b"));
  await expect(preview.getByRole("link", { name: "Previsualizar importación" })).toHaveCount(0);
  await expect(preview.getByRole("heading", { name: "Huella de la previsualización" })).toHaveCount(0);
  console.log("PASS authorized preview, sanitized Git failure and cleared organization context");

  const admin = await portal("admin");
  await expect(admin.page.getByRole("link", { name: "Auditoría" })).toBeVisible();
  await admin.page.getByRole("link", { name: "Auditoría" }).click();
  await admin.page.getByLabel("Operación").fill("synchronization_succeeded");
  await admin.page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(admin.page.getByText("synchronization_succeeded")).toHaveCount(2);
  await expect(admin.page.getByText("Contenido sintético M02")).toHaveCount(0);
  const documentsApi = new URL(knowledge + "/documents").pathname;
  await page.getByRole("link", { name: "Decisions (ADRs)" }).click();
  await expect(page.getByRole("link", { name: "ADR sintético" })).toBeVisible();
  await page.route(url => url.origin === origin && url.pathname === documentsApi, route => route.fulfill({
    status: 503, contentType: "application/problem+json", body: JSON.stringify({ correlation_id: "synthetic-portal-retry" }),
  }), { times: 1 });
  await page.getByRole("link", { name: "Documents" }).click();
  await expect(page.getByRole("alert")).toContainText("synthetic-portal-retry");
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("link", { name: "Ficha de agente sintética" })).toBeVisible();
  await page.getByRole("link", { name: "Agents", exact: true }).click();
  await page.getByRole("link", { name: "Ficha de agente sintética" }).click();
  await expect(page.getByRole("region", { name: "Agent profile" })).toContainText("Unverified");
  await expect(page.getByRole("region", { name: "Agent profile" })).toContainText("Unknown");
  console.log("PASS authorized audit, bounded results and recovery after a temporary read failure");
} finally {
  await browser.close();
}
