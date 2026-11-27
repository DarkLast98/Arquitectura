import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const origin = "https://api:7240";
const id = (suffix) => "00000000-0000-4000-8000-" + suffix.padStart(12, "0");
const knowledge = (org) => `${origin}/api/v1/organizations/${id(org)}/knowledge`;
const source = id("3fc");
const commit = "e".repeat(40);
const { passwords } = JSON.parse(readFileSync("/state/secrets.json", "utf8"));
const browser = await chromium.launch();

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
  return { context, csrf: csrf_token };
}

async function reply(response, status, code) {
  const body = await response.json();
  assert.equal(response.status(), status, `${response.url()} ${JSON.stringify(body)}`);
  assert.equal(response.headers()["cache-control"], "no-store");
  if (code) assert.equal(body.code ?? body.error_code, code);
  return body;
}

async function preview(actor, ...files) {
  const data = { source_id: source, commit_sha: commit, paths: files.map((file) => `docs/${file}.md`) };
  const result = await reply(await actor.context.request.post(knowledge("a") + "/synchronizations/preview", {
    data, headers: { "X-CSRF-TOKEN": actor.csrf },
  }), 200);
  return { ...data, paths: result.items.map((item) => item.path), preview_sha256: result.preview_sha256, items: result.items };
}

function request(selection, approval) {
  const { items, ...body } = selection;
  return { ...body, approval_id: id(approval) };
}

async function post(actor, data, key, status, code, org = "a", csrf = true) {
  const headers = {};
  if (key) headers["Idempotency-Key"] = key;
  if (csrf && actor.csrf) headers["X-CSRF-TOKEN"] = actor.csrf;
  return reply(await actor.context.request.post(knowledge(org) + "/synchronizations", { data, headers }), status, code);
}

async function get(actor, route, status, org = "a") {
  return reply(await actor.context.request.get(knowledge(org) + route), status);
}

function outcome(result, state, imported, duplicates, error = null) {
  assert.deepEqual(Object.keys(result).sort(), ["commit_sha", "correlation_id", "duplicate_count", "error_code", "id", "imported_count", "state"]);
  assert.match(result.id, /^[a-f0-9-]{36}$/);
  assert.ok(result.correlation_id);
  assert.equal(result.commit_sha, commit);
  assert.equal(result.state, state);
  assert.equal(result.imported_count, imported);
  assert.equal(result.duplicate_count, duplicates);
  assert.equal(result.error_code, error);
}

async function execute(previews) {
  const admin = await login("admin");
  const architect = await login("architect");
  const reader = await login("reader");
  const anonymous = { context: await browser.newContext() };
  const key = id("f01");
  const success = request(previews.success, "d01");
  await post(anonymous, success, key, 401);
  await post(admin, success, key, 400, undefined, "a", false);
  await post(admin, success, null, 428, "KH_IMPORT_KEY_REQUIRED");
  await post(admin, success, "invalid", 400, "KH_IMPORT_KEY_INVALID");
  await post(admin, { ...success, paths: ["../guide.md"] }, key, 422);
  await post(architect, success, key, 403, "AUTH_ROLE");
  await post(reader, success, key, 403, "AUTH_ROLE");
  await post(admin, success, key, 403, "KH_IMPORT_NOT_GRANTED", "b");
  for (const approval of ["d04", "d05", "dfe"]) {
    await post(admin, request(previews.success, approval), key, 403, "KH_IMPORT_APPROVAL_INVALID");
  }
  const wrongDigest = { ...success, preview_sha256: "f".repeat(64) };
  await post(admin, wrongDigest, key, 403, "KH_IMPORT_APPROVAL_INVALID");
  await post(admin, { ...wrongDigest, approval_id: id("d06") }, key, 409, "KH_IMPORT_PREVIEW_CHANGED");
  await post(admin, { ...success, paths: [success.paths[0]] }, key, 403, "KH_IMPORT_APPROVAL_INVALID");
  await post(admin, request(previews.conflict, "d03"), key, 409, "KH_IMPORT_EDITION_CONFLICT");
  console.log("PASS import role, explicit source grant, CSRF, bound human approval, expiry, revocation, preview drift and edition conflict");

  const [left, right] = await Promise.all([
    admin.context.request.post(knowledge("a") + "/synchronizations", {
      data: success, headers: { "Idempotency-Key": key, "X-CSRF-TOKEN": admin.csrf },
    }),
    admin.context.request.post(knowledge("a") + "/synchronizations", {
      data: { ...success, paths: success.paths.toReversed() }, headers: { "Idempotency-Key": key, "X-CSRF-TOKEN": admin.csrf },
    }),
  ]);
  const [created, parallel] = [left, right].sort((first, second) => second.status() - first.status());
  const imported = await reply(created, 201);
  outcome(imported, "succeeded", 2, 0);
  assert.equal((await reply(parallel, 200)).id, imported.id);
  assert.deepEqual(await post(admin, success, key, 200), imported);
  await post(admin, { ...success, paths: [success.paths[0]] }, key, 409, "KH_IMPORT_IDEMPOTENCY_CONFLICT");
  await post(admin, success, id("f02"), 403, "KH_IMPORT_APPROVAL_INVALID");
  const status = `/synchronizations/${imported.id}`;
  assert.deepEqual(await get(admin, status, 200), imported);
  await get(admin, status, 404, "b");
  await get(reader, status, 403);
  console.log("PASS concurrent same-key retry, previous result, single-use approval and isolated run status");

  const quarantine = request(previews.quarantine, "d02");
  const quarantined = await post(admin, quarantine, id("f03"), 201);
  outcome(quarantined, "failed", 0, 0, "KH_IMPORT_QUARANTINED");
  assert.deepEqual(await post(admin, quarantine, id("f03"), 200), quarantined);
  await post(admin, quarantine, id("f04"), 403, "KH_IMPORT_APPROVAL_INVALID");
  const rollback = request(previews.rollback, "d07");
  await post(admin, rollback, id("f05"), 409, "KH_IMPORT_EDITION_CONFLICT");
  const failed = await post(admin, rollback, id("f05"), 200);
  outcome(failed, "failed", 0, 0, "KH_IMPORT_EDITION_CONFLICT");
  assert.deepEqual(await get(admin, `/synchronizations/${failed.id}`, 200), failed);
  console.log("PASS quarantined batch and controlled failure during the second edition preserve terminal results");

  const document = `/documents/${id("1a1")}`;
  const published = await get(reader, document, 200);
  assert.equal(published.version_label, "1.0");
  assert.equal(published.status, "published");
  const history = await get(architect, document + "/versions?view=management", 200);
  assert.deepEqual(history.items.map(({ version_label, status }) => [version_label, status]), [["2.0", "draft"], ["1.0", "published"]]);
  const edition = `${document}/versions/${history.items[0].version_id}`;
  const draft = await get(architect, edition + "?view=management", 200);
  assert.equal(draft.source.repository, "https://github.com/aip-test/knowledge-demo");
  assert.equal(draft.source.commit_sha, commit);
  assert.equal(draft.source.path, "docs/newer.md");
  assert.equal(draft.source.sha256, createHash("sha256").update(draft.markdown).digest("hex"));
  await get(reader, edition, 404);
  await get(architect, edition + "?view=management", 404, "b");
  console.log("PASS imported edition retains exact Git provenance and remains a draft behind ACL and tenant isolation");
}

try {
  const mode = process.argv[2];
  if (mode === "--prepare") {
    const actor = await login("architect");
    console.log(JSON.stringify({
      success: await preview(actor, "guide", "newer"),
      quarantine: await preview(actor, "bad", "other"),
      conflict: await preview(actor, "conflict"),
      rollback: await preview(actor, "rollback-first", "rollback-second"),
    }));
  } else if (mode === "--prepare-duplicate") {
    console.log(JSON.stringify(await preview(await login("architect"), "guide")));
  } else if (mode === "--duplicate") {
    const selection = JSON.parse(readFileSync("/state/import-duplicate.json", "utf8"));
    assert.equal(selection.items[0].disposition, "duplicate");
    const result = await post(await login("admin"), request(selection, "d08"), id("f06"), 201);
    outcome(result, "succeeded", 0, 1);
    console.log("PASS a fresh approval/key for an identical Git blob and hash creates no extra snapshot");
  } else {
    await execute(JSON.parse(readFileSync("/state/import-previews.json", "utf8")));
  }
} finally {
  await browser.close();
}
