import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const origin = "https://api:7240";
const id = (suffix) => "00000000-0000-4000-8000-" + suffix.padStart(12, "0");
const root = (org = "a") => origin + "/api/v1/organizations/" + id(org) + "/knowledge";
const fixtures = JSON.parse(readFileSync("/state/governance-editions.json", "utf8"));
const { passwords } = JSON.parse(readFileSync("/state/secrets.json", "utf8"));
const browser = await chromium.launch();
const candidate = fixtures["docs/newer.md"];
const guide = fixtures["docs/guide.md"];
const versionPath = (edition) => "/documents/" + edition.document + "/versions/" + edition.version;
const accepted = { verdict: "accepted", evidence_ref: "fixture:review" };
const approval = (review) => ({ review_id: review.id, evidence_ref: "fixture:approval" });
const publication = (approved) => ({ approval_id: approved.id, audience: "internal" });

async function login(profile) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(origin + "/auth/login?returnUrl=/api/session");
  await page.locator("#username").fill(profile);
  await page.locator("#password").fill(passwords[profile]);
  const session = page.waitForResponse(origin + "/api/session");
  await page.locator("#kc-login").click();
  const { csrf_token: csrf } = await (await session).json();
  assert.ok(csrf);
  return { request: context.request, csrf };
}

async function post(actor, edition, path, revision, data, status, code, org = "a") {
  const headers = {};
  if (actor.csrf) headers["X-CSRF-TOKEN"] = actor.csrf;
  if (revision) headers["If-Match"] = '"' + revision + '"';
  const response = await actor.request.post(root(org) + versionPath(edition) + path, { data, headers });
  const body = await response.json();
  assert.equal(response.status(), status, JSON.stringify(body));
  assert.equal(response.headers()["cache-control"], "no-store");
  if (code) assert.equal(body.code, code);
  if (status === 201) {
    assert.equal(response.headers().etag, '"' + (revision + 1) + '"');
    assert.deepEqual(Object.keys(body).sort(), ["id", "revision", "state", "version_id"]);
    assert.equal(body.revision, revision + 1);
    assert.equal(body.version_id, edition.version);
  }
  return body;
}

async function get(actor, path, status, org = "a") {
  const response = await actor.request.get(root(org) + path);
  const body = await response.json();
  assert.equal(response.status(), status, JSON.stringify(body));
  assert.equal(response.headers()["cache-control"], "no-store");
  return body;
}

try {
  const architect = await login("architect");
  const admin = await login("admin");
  const reader = await login("reader");
  const anonymous = { request: (await browser.newContext()).request };
  await post(anonymous, candidate, "/reviews", 1, accepted, 401);
  await post({ request: architect.request }, candidate, "/reviews", 1, accepted, 400);
  await post(architect, candidate, "/reviews", null, accepted, 428);
  await post(reader, candidate, "/reviews", 1, accepted, 403);
  await post(architect, candidate, "/reviews", 1, accepted, 404, "KH_DOCUMENT_NOT_FOUND", "b");
  await post(architect, candidate, "/reviews", 2, accepted, 412, "KH_GOVERNANCE_STALE");
  await post(architect, candidate, "/reviews", 1, { ...accepted, evidence_ref: "fixture:unverified" },
    403, "KH_GOVERNANCE_EVIDENCE_REQUIRED");

  const negative = await post(architect, candidate, "/reviews", 1, { ...accepted, verdict: "rejected" }, 201);
  assert.equal(negative.state, "in_review");
  await post(admin, candidate, "/approvals", 2, approval(negative), 409, "KH_GOVERNANCE_REVIEW_REQUIRED");
  const own = await post(admin, candidate, "/reviews", 2, accepted, 201);
  await post(admin, candidate, "/approvals", 3, approval(own), 403, "KH_GOVERNANCE_SEPARATION");
  const reviewed = await post(architect, candidate, "/reviews", 3, accepted, 201);
  await post(admin, candidate, "/approvals", 4, approval(own), 409, "KH_GOVERNANCE_REVIEW_REQUIRED");
  const approved = await post(admin, candidate, "/approvals", 4, approval(reviewed), 201);
  assert.equal(approved.state, "approved");
  await get(reader, versionPath(candidate), 404);
  await post(admin, candidate, "/publications", 5, publication(approved), 403, "KH_GOVERNANCE_DENIED");
  const published = await post(architect, candidate, "/publications", 5, publication(approved), 201);
  assert.equal(published.state, "published");
  assert.equal((await get(reader, "/documents/" + candidate.document, 200)).version_label, "2.0");
  console.log("PASS OIDC, CSRF, ETag, grants, review evidence, actor separation and explicit publication");

  const refs = "/documents/" + candidate.document + "/references";
  assert.deepEqual((await get(reader, refs, 200)).items, []);
  assert.deepEqual((await get(architect, refs + "?view=management", 200)).items, [
    { relation_type: "REFERENCES", target_kind: "document_version", target_id: guide.version },
    { relation_type: "SUPERSEDES", target_kind: "document_version", target_id: id("2a1") },
  ]);
  await get(architect, refs + "?view=management", 404, "b");
  console.log("PASS resolved reference requires visibility of both versions and preserves the publication predecessor");

  const filter = "/audit-events?operation=document_published&resource_id=" + candidate.version +
    "&actor_id=" + id("2") + "&limit=1&from=2020-01-01T00%3A00%3A00Z&to=2100-01-01T00%3A00%3A00Z";
  const audit = await get(admin, filter, 200);
  assert.equal(audit.total, 1);
  assert.equal(audit.items[0].resource_id, candidate.version);
  assert.deepEqual(Object.keys(audit.items[0]).sort(), [
    "actor_id", "changed_fields", "correlation_id", "id", "occurred_at", "operation", "resource_id", "resource_kind",
  ]);
  await get(architect, filter, 403);
  await get(admin, filter, 403, "b");
  const hidden = await get(admin, "/audit-events?resource_id=" + id("2b1"), 200);
  assert.equal(hidden.total, 0);
  console.log("PASS audit needs a separate grant, filters authorized rows and exposes only event metadata");

  await post(architect, candidate, "/publications/" + published.id + "/revoke", 6, { reason: "Synthetic suspension" }, 201);
  await get(reader, versionPath(candidate), 404);
  await get(architect, versionPath(candidate) + "?view=management", 404);
  assert.equal((await get(admin, filter, 200)).total, 0);

  const guideReview = await post(admin, guide, "/reviews", 1, accepted, 201);
  const guideApproval = await post(architect, guide, "/approvals", 2, approval(guideReview), 201);
  await post(architect, guide, "/approvals/" + guideApproval.id + "/revoke", 3, { reason: "Synthetic suspension" }, 201);
  await get(architect, versionPath(guide) + "?view=management", 404);
  console.log("PASS revocation of publication and approval immediately hides exact snapshots and private audit entries");
} finally {
  await browser.close();
}
