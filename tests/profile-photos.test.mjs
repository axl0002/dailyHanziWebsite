import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import ts from "typescript";

const require = createRequire(import.meta.url);
const dom = new JSDOM('<main id="root"></main>', { url: "https://isolated.test" });
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
  fetch: async () => { throw new Error("Unexpected network request"); },
});
const { createRoot } = await import("react-dom/client");
function load(file, imports = {}) {
  const source = readFileSync(new URL("../app/admin/profile-photos/" + file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { fileName: file, compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const exports = {};
  new Function("exports", "require", outputText)(exports, name => imports[name] ?? require(name));
  return exports;
}
const { default: Panel } = load("ProfilePhotoPanel.tsx", { "./avatar-review": load("avatar-review.ts") });
const actor = "c0000000-0000-4000-8000-000000000001";
const item = {
  id: "c0000000-0000-4000-8000-000000000002", user_id: "c0000000-0000-4000-8000-000000000003",
  revision: 3, created_at: "2026-12-21T09:00:00Z", state: "needs_review",
  profile_snapshot: { username: "learner", display_name: "Learner" },
  image_checked: true, language_checked: true, has_safe_media: true,
};
const lease = { url: "https://isolated.test/checked.jpg", expires_at: new Date(Date.now() + 60_000).toISOString() };
let root, decisions, lists, notify;
beforeEach(() => {
  root = createRoot(document.querySelector("main"));
  decisions = []; lists = [];
});
afterEach(async () => { await act(() => root.unmount()); });
async function show(overrides = {}) {
  const api = {
    subscribe: cb => { notify = cb; return () => {}; },
    status: async () => ({ can_review: true, actor_id: actor }),
    list: async (state, cursor) => {
      lists.push({ state, cursor });
      return { items: [{ ...item, state }], next_cursor: null };
    },
    preview: async () => lease,
    decide: async decision => decisions.push(decision),
    ...overrides,
  };
  await act(async () => root.render(React.createElement(Panel, { api })));
}
const button = name => [...document.querySelectorAll("button")].find(b => b.textContent.startsWith(name));
const click = name => act(async () => { assert.ok(button(name), name); button(name).click(); });
const change = (selector, value) => act(async () => {
  const field = document.querySelector(selector);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, value);
  field.dispatchEvent(new dom.window.Event(selector === "select" ? "change" : "input", { bubbles: true }));
});

for (const approve of [true, false]) {
  const label = approve ? "Approve profile photo" : "Reject profile photo";
  test(label + " validates a custom note and requires confirmation", async () => {
    await show();
    assert.deepEqual(lists, [{ state: "needs_review", cursor: null }]);
    await click("Learner");
    await change("textarea", " x ");
    await click(label);
    assert.equal(button("Confirm decision"), undefined);
    assert.equal(document.activeElement, document.querySelector("textarea"));
    assert.equal(decisions.length, 0);
    await change("textarea", "  Reviewed by staff  ");
    await click(label);
    assert.equal(decisions.length, 0);
    await click("Cancel");
    assert.equal(decisions.length, 0);
    await click(label);
    await click("Confirm decision");
    assert.equal(decisions.length, 1);
    const { request_id, ...payload } = decisions[0];
    assert.match(request_id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(payload, { id: item.id, expected_actor: actor, revision: 3, approve, note: "Reviewed by staff" });
    assert.equal(lists.length, 2);
    assert.equal(document.querySelector("textarea"), null);
    assert.match(document.body.textContent, approve ? /Profile photo approved/ : /Profile photo rejected/);
  });
}

test("denied staff access never opens the queue", async () => {
  await show({ status: async () => ({ actor_id: actor, can_review: false }) });
  assert.match(document.querySelector('[role="alert"]').textContent, /Staff access/);
  assert.deepEqual(lists, []);
});

test("unchecked photos cannot be previewed or approved", async () => {
  await show({ list: async () => ({ items: [{ ...item, image_checked: false }], next_cursor: null }) });
  await click("Learner");
  await change("textarea", "Review performed");
  assert.equal(button("Approve profile photo").disabled, true);
  assert.equal(button("Open checked preview"), undefined);
});

test("previews are opt-in, expire, and disappear on selection changes", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  await show({ preview: async () => ({ ...lease, expires_at: new Date(Date.now() + 60_000).toISOString() }) });
  await click("Learner");
  assert.equal(document.querySelector("img"), null);
  await click("Open checked preview");
  assert.equal(document.querySelector("img").src, lease.url);
  await act(async () => t.mock.timers.tick(60_000));
  assert.equal(document.querySelector("img"), null);
  await click("Open checked preview");
  await change("select", "pending");
  assert.equal(document.querySelector("img"), null);
  for (const state of ["pending", "approved", "rejected", "failed", "superseded"]) {
    await change("select", state);
    await click("Learner");
    assert.equal(document.querySelector("textarea"), null);
    assert.equal(button("Approve profile photo"), undefined);
    assert.equal(button("Reject profile photo"), undefined);
  }
});

test("switching accounts discards a delayed signed URL and resets private details", async () => {
  let denied = false;
  const preview = Promise.withResolvers();
  await show({ preview: () => preview.promise, status: async () => ({ actor_id: actor, can_review: !denied }) });
  await click("Learner");
  await click("Open checked preview");
  await change("textarea", "Private reviewer note");
  await act(async () => { denied = true; notify(); });
  await act(async () => preview.resolve(lease));
  assert.doesNotMatch(document.body.innerHTML, /Learner|checked.jpg|textarea/);
});

test("lost replies reuse the same request, actor and revision", async () => {
  await show({ decide: async decision => {
    decisions.push(structuredClone(decision));
    if (decisions.length === 1) throw new Error("hidden DB error");
  } });
  await click("Learner");
  await change("textarea", "No issues");
  await click("Approve profile photo");
  await click("Confirm decision");
  assert.doesNotMatch(document.body.innerHTML, /hidden DB error/);
  await click("Retry decision");
  assert.equal(decisions.length, 2);
  assert.deepEqual(decisions[0], decisions[1]);
});

test("pagination preserves the selected queue and drops stale list results", async () => {
  const cursor = { id: item.id, created_at: item.created_at };
  const late = Promise.withResolvers();
  await show({ list: async (state, after) => {
    if (state === "pending") return late.promise;
    if (state === "failed") return { items: [], next_cursor: null };
    if (!after) return { items: [item], next_cursor: cursor };
    assert.deepEqual(after, cursor);
    return { items: [{ ...item, id: "second", profile_snapshot: { display_name: "Second" } }], next_cursor: null };
  } });
  await click("Load more photos");
  assert.ok(button("Learner") && button("Second"));
  await change("select", "pending");
  await change("select", "failed");
  await act(async () => late.resolve({ items: [item], next_cursor: null }));
  assert.equal(button("Learner"), undefined);
  assert.match(document.body.textContent, /No photos/);
});

test("a stale revision blocks further decisions until refresh", async () => {
  await show({ decide: async () => { throw new Error("review_conflict"); } });
  await click("Learner");
  await change("textarea", "Checked for suitability");
  await click("Approve profile photo");
  await click("Confirm decision");
  assert.match(document.querySelector('[role="alert"]').textContent, /Refresh/);
  assert.equal(button("Retry decision"), undefined);
  assert.equal(button("Reject profile photo"), undefined);
  await click("Refresh queue");
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("queue and preview failures are recoverable without exposing internal details", async () => {
  let attempts = 0;
  await show({
    list: async () => {
      if (++attempts === 1) throw new Error("private error");
      return { items: [item], next_cursor: null };
    },
    preview: async () => { throw new Error("private error"); },
  });
  assert.ok(document.querySelector('[role="alert"]'));
  assert.doesNotMatch(document.body.textContent, /private error/);
  await click("Refresh queue");
  await click("Learner");
  await click("Open checked preview");
  assert.ok(document.querySelector('[role="alert"]'));
  assert.doesNotMatch(document.body.textContent, /private error/);
  assert.equal(document.querySelector("img"), null);
  assert.deepEqual(decisions, []);
});

test("approval can use the displayed default and a blank rejection asks for a reason", async () => {
  await show();
  await click("Learner");
  await click("Reject profile photo");
  assert.equal(document.activeElement, document.querySelector("textarea"));
  assert.match(document.body.textContent, /Enter a reason of at least 3 characters/);
  assert.equal(button("Confirm decision"), undefined);
  await click("Approve profile photo");
  assert.match(document.querySelector('[role="group"]').textContent, /Profile photo approved\./);
  assert.equal(decisions.length, 0);
  await click("Cancel");
  await change("textarea", "   ");
  await click("Approve profile photo");
  await click("Confirm decision");
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].approve, true);
  assert.equal(decisions[0].note, "Profile photo approved.");
});
