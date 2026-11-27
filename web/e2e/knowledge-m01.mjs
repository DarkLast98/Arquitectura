import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const origin = "https://api:7240";
const fixture = JSON.parse(readFileSync("/state/secrets.json", "utf8"));
const id = (suffix) => "00000000-0000-4000-8000-" + suffix.padStart(12, "0");
const path = (org, document = "") =>
  "/api/v1/organizations/" + id(org) + "/knowledge/documents" + (document ? "/" + id(document) : "");
const browser = await chromium.launch();
console.log("Chromium " + browser.version());

async function login(profile) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(origin + "/auth/login?returnUrl=/knowledge");
  await page.locator("#username").fill(profile);
  await page.locator("#password").fill(fixture.passwords[profile]);
  await page.locator("#kc-login").click();
  await expect(page).toHaveURL(origin + "/knowledge");
  const session = await context.request.get(origin + "/api/session");
  assert.equal(session.status(), 200);
  assert.ok((await session.json()).username.toLowerCase().includes(profile));
  const cookie = (await context.cookies()).find((item) => item.name === "__Host-aip.session");
  assert.ok(cookie?.secure && cookie.httpOnly && cookie.sameSite === "Lax");
  return { context, page };
}

async function get(context, resource, status = 200) {
  const response = await context.request.get(origin + resource);
  assert.equal(response.status(), status, resource);
  assert.equal(response.headers()["cache-control"], "no-store");
  return { body: await response.json(), headers: response.headers() };
}

function fields(value, expected) {
  assert.deepEqual(Object.keys(value).sort(), expected.split(" ").sort());
}

try {
  const summaryFields = "id title category_id language version_id version_label classification status";
  if (process.argv.includes("--revoked")) {
    const { context } = await login("reader");
    await get(context, path("a", "1a1"), 404);
    assert.equal((await get(context, path("a"))).body.total, 0);
    console.log("PASS revocation removes restricted detail and list count");
  } else {
    const anonymous = await browser.newContext();
    const denied = await get(anonymous, path("a", "1a1"), 401);
    fields(denied.body, "type title status code correlation_id");
    await anonymous.close();
    console.log("PASS unauthenticated response");

    const { context: reader, page } = await login("reader");
    const listed = (await get(reader, path("a"))).body;
    fields(listed, "items total limit offset");
    assert.equal(listed.total, 1);
    assert.equal(listed.offset, 0);
    assert.equal(listed.limit, 20);
    fields(listed.items[0], summaryFields);
    assert.equal(listed.items[0].id, id("1a1"));
    assert.equal(listed.items[0].classification, "restricted");
    const { body: detail, headers } = await get(reader, path("a", "1a1") + "?language=en-US");
    fields(detail, summaryFields + " markdown source revision fallback_language");
    fields(detail.source, "repository commit_sha path sha256");
    assert.equal(detail.language, "es-CO");
    assert.equal(detail.fallback_language, "es-CO");
    assert.equal(detail.version_label, "1.0");
    assert.equal(detail.revision, 1);
    assert.equal(detail.status, "published");
    assert.equal(headers.etag, '"1"');
    assert.equal(detail.source.commit_sha, "a".repeat(40));
    assert.equal(detail.source.path, "docs/a1.md");
    assert.equal(detail.source.repository, "https://fixture.invalid/a1");
    assert.equal(detail.source.sha256, createHash("sha256").update(detail.markdown, "utf8").digest("hex"));
    assert.ok(detail.markdown.includes("\r\n"));
    console.log("PASS document DTO, ETag, language fallback and byte-exact provenance");

    assert.equal((await get(reader, path("a") + "?q=manual&limit=1")).body.total, 1);
    assert.equal((await get(reader, path("a") + "?q=borrador")).body.total, 0);
    assert.equal((await get(reader, path("a") + "?offset=1")).body.items.length, 0);
    assert.equal((await get(reader, path("a") + "?collection_id=" + id("c1"))).body.total, 1);
    assert.equal((await get(reader, path("a") + "?category_id=" + id("4b1"))).body.total, 0);
    await get(reader, path("a") + "?limit=101", 400);
    console.log("PASS authorized search, category, collection, pagination and query validation");

    const missing = await get(reader, path("a", "00ff"), 404);
    for (const resource of [path("a", "1b1"), path("a", "1a2"), path("b", "1b1")]) {
      const hidden = await get(reader, resource, 404);
      assert.equal(hidden.body.title, missing.body.title);
      assert.equal(hidden.body.code, missing.body.code);
    }
    const { context: outsider } = await login("outsider");
    await get(outsider, path("a"), 403);
    assert.equal((await get(outsider, path("b", "1b1"))).body.language, "en-US");
    const { context: admin } = await login("admin");
    await get(admin, path("a", "1a1"), 404);
    assert.equal((await get(admin, path("a"))).body.total, 0);
    console.log("PASS tenant isolation, unpublished resource protection and admin without exact grant");

    const { context: architect } = await login("architect");
    assert.equal((await get(architect, path("a", "1a2") + "?view=management")).body.status, "draft");
    await get(reader, path("a", "1a2") + "?view=management", 404);
    console.log("PASS management mode requires a separate governance grant");

    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    const detailPage = page.waitForResponse((response) =>
      response.url().includes("/org/") && response.request().resourceType() === "document");
    await page.getByRole("link", { name: "Manual sintético A" }).click();
    assert.match((await detailPage).headers()["content-security-policy"], /script-src 'self'/);
    await expect(page.getByRole("heading", { name: "Manual sintético A", level: 2 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Contenido" })).toContainText("HTML literal");
    await expect(page.locator("[data-fixture]")).toHaveCount(0);
    await expect(page.locator("img[src*='fixture.invalid']")).toHaveCount(0);
    assert.equal(requests.some((url) => url.includes("fixture.invalid")), false);
    await expect(page.getByText(detail.source.sha256)).toBeVisible();
    await page.getByLabel("Idioma de la interfaz").selectOption("en-US");
    await expect(page.getByRole("heading", { name: "Provenance" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await expect(page.getByRole("region", { name: "Content" })).toHaveAttribute("lang", "es-CO");
    await expect(page.getByText(detail.source.sha256)).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole("link", { name: "Documents", exact: true }).click();
    await expect(page.getByRole("link", { name: "Manual sintético A" })).toBeVisible();
    const started = page.waitForRequest((request) => request.url().includes(path("a") + "?") && request.method() === "GET");
    const cancelled = page.waitForEvent("requestfailed", (request) => request.url().includes(path("a") + "?"));
    await page.route("**/knowledge/documents?*", async (route) => {
      if (route.request().url().includes(path("a"))) await new Promise((resolve) => setTimeout(resolve, 800));
      await route.continue().catch((failure) => {
        if (!route.request().failure()) throw failure;
      });
    });
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await started;
    await page.getByLabel("Organization").selectOption(id("b"));
    await expect(page.getByText("No documents available")).toBeVisible();
    assert.ok((await cancelled).failure());
    await expect(page.getByRole("link", { name: "Manual sintético A" })).toHaveCount(0);
    console.log("PASS Angular detail, inert Markdown, ES/EN, 320 px and stale tenant response");

    const contract = await reader.request.get(origin + "/openapi.json");
    assert.equal(contract.status(), 200);
    assert.deepEqual(await contract.body(), readFileSync("/workspace/contracts/openapi/catalog.v1.json"));
    await get(reader, "/api/v1/organizations/" + id("a") + "/catalog/types");
    console.log("PASS existing I1 contract bytes and authenticated catalog");

    await reader.clearCookies();
    await page.getByLabel("Organization").selectOption(id("a"));
    await expect(page.getByRole("alert")).toContainText("Your session has expired.");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Manual sintético A" })).toHaveCount(0);
    console.log("PASS expired session clears the portal and offers reauthentication");
  }
} finally {
  await browser.close();
}
