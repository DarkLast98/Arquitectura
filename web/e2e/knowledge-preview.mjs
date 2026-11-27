import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const origin = "https://api:7240";
const id = (suffix) => "00000000-0000-4000-8000-" + suffix.padStart(12, "0");
const path = (org) => origin + "/api/v1/organizations/" + id(org) + "/knowledge/synchronizations/preview";
const { passwords } = JSON.parse(readFileSync("/state/secrets.json", "utf8"));
const browser = await chromium.launch();
const selection = { source_id: id("3fc"), commit_sha: "e".repeat(40), paths: ["docs/guide.md"] };

async function login(profile) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const sessionUrl = origin + "/api/session";
  await page.goto(origin + "/auth/login?returnUrl=/api/session");
  await page.locator("#username").fill(profile);
  await page.locator("#password").fill(passwords[profile]);
  const session = page.waitForResponse(sessionUrl);
  await page.locator("#kc-login").click();
  await expect(page).toHaveURL(sessionUrl);
  const response = await session;
  assert.equal(response.status(), 200);
  const { csrf_token } = await response.json();
  assert.ok(csrf_token);
  return { context, csrf_token };
}

async function post(actor, status, data = selection, org = "a", csrf = true) {
  const response = await actor.context.request.post(path(org), {
    data, headers: csrf && actor.csrf_token ? { "X-CSRF-TOKEN": actor.csrf_token } : {},
  });
  const body = await response.json();
  assert.equal(response.status(), status, body.code);
  assert.equal(response.headers()["cache-control"], "no-store");
  return body;
}

try {
  const anonymous = { context: await browser.newContext() };
  await post(anonymous, 401);
  const authorized = await login("architect");
  const admin = await login("admin");
  const expired = await login("reader");
  await post(authorized, 400, selection, "a", false);
  await post(admin, 403);
  await post(expired, 403);
  await post(authorized, 403, selection, "b");
  await post(authorized, 403, { ...selection, paths: ["notes/guide.md"] });
  await post(authorized, 422, { ...selection, paths: ["../guide.md"] });
  await post(authorized, 409, { ...selection, commit_sha: "a".repeat(40) });
  console.log("PASS preview with OIDC, CSRF, explicit grant, expiry, tenant and authorized Git ref/prefix");

  const single = await post(authorized, 200);
  assert.deepEqual(Object.keys(single).sort(), ["can_execute", "commit_sha", "correlation_id", "items", "preview_sha256", "source_id"]);
  assert.equal(single.source_id, selection.source_id);
  assert.equal(single.commit_sha, selection.commit_sha);
  assert.match(single.preview_sha256, /^[a-f0-9]{64}$/);
  assert.equal(single.can_execute, true);
  assert.deepEqual(Object.keys(single.items[0]).sort(), ["content_sha256", "disposition", "error_code", "path"]);
  assert.equal(single.items[0].disposition, "new");
  assert.match(single.items[0].content_sha256, /^[a-f0-9]{64}$/);
  assert.equal(single.items[0].error_code, null);
  const choices = ["docs/link.md", "docs/bad.md", "docs/conflict.md", "docs/guide.md"];
  const mixed = await post(authorized, 200, { ...selection, paths: choices });
  const repeated = await post(authorized, 200, { ...selection, paths: choices.toReversed() });
  assert.equal(mixed.preview_sha256, repeated.preview_sha256);
  assert.notEqual(mixed.correlation_id, repeated.correlation_id);
  assert.equal(mixed.can_execute, false);
  assert.deepEqual(mixed.items.map(({ path, disposition, error_code }) => [path, disposition, error_code]), [
    ["docs/bad.md", "quarantined", "KH_METADATA_INVALID"],
    ["docs/conflict.md", "conflict", "KH_VERSION_CONFLICT"],
    ["docs/guide.md", "new", null],
    ["docs/link.md", "quarantined", "KH_FILE_NOT_REGULAR"],
  ]);
  assert.ok(!JSON.stringify(mixed).includes("Guía sintética"));
  console.log("PASS preview OpenAPI response, stable digest, Git blob/hash, YAML quarantine and conflict without content");

  async function read(actor, route, status) {
    const base = origin + "/api/v1/organizations/" + id("a") + "/knowledge/documents/";
    const response = await actor.context.request.get(base + route);
    assert.equal(response.status(), status, route);
    return await response.json();
  }
  const restricted = id("1a1");
  const draft = id("1a2");
  const historical = await read(expired, restricted + "/versions?limit=1", 200);
  assert.equal(historical.total, 1);
  assert.equal(historical.items[0].version_id, id("2a1"));
  assert.equal("imported_at" in historical.items[0], false);
  const language = await read(expired, restricted + "/versions?language=en-US", 200);
  assert.deepEqual(language.items, []);
  const snapshot = await read(expired, restricted + "/versions/" + id("2a1"), 200);
  assert.equal(snapshot.status, "published");
  await read(expired, restricted + "/versions/" + id("2a2"), 404);
  await read(admin, restricted + "/versions", 404);
  await read(expired, draft + "/versions?view=management", 404);
  const edition = await read(authorized, draft + "/versions/" + id("2a2") + "?view=management", 200);
  assert.equal(edition.status, "draft");
  console.log("PASS version history and exact snapshots inherit RLS and management grants");
} finally {
  await browser.close();
}
