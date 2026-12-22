import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Exercise the real adapter and server route together. All network calls are mocked.
const actor = "11111111-1111-1111-1111-111111111111";
const owner = "22222222-2222-2222-2222-222222222222";
const id = "33333333-3333-3333-3333-333333333333";
const item = {
    id, user_id: owner, state: "needs_review", revision: 8, created_at: "2026-12-22T00:05:00Z",
    image_checked: true, language_checked: true, has_safe_media: true,
};
const intent = { id, expected_actor: actor, revision: 8, approve: true, request_id: owner, note: "  Reviewed photo  " };
const url = `https://${"a".repeat(32)}.r2.cloudflarestorage.com/private/avatars/${owner}/${id}.jpg?signature=secret`;
const lease = () => ({ owner, avatar_id: id, url, expires_at: new Date(Date.now() + 55_000).toISOString() });
function load(file, context) {
    const source = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    const exports = {};
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    vm.runInNewContext(outputText, { exports, URL, Response, AbortSignal, ...context });
    return exports;
}
function mock({ sessionActor = actor, rpc, edge } = {}) {
    const calls = [], requests = [];
    let fire, unsubscribed = false;
    const session = { user: { id: sessionActor }, access_token: "staff-jwt" };
    const client = {
        auth: {
            getSession: async () => ({ data: { session } }),
            onAuthStateChange(fn) {
                fire = fn;
                return { data: { subscription: { unsubscribe() { unsubscribed = true; } } } };
            },
        },
        rpc(name, params) {
            assert.equal(name, "social_avatar_admin");
            calls.push(JSON.parse(JSON.stringify(params)));
            return rpc(params);
        },
    };
    const adapter = load("../app/admin/profile-photos/avatar-review.ts", {
        fetch(path, init) {
            assert.equal(path, "/api/admin/profile-photo");
            assert.equal(init.cache, "no-store");
            return route.POST(new Request("https://example.test" + path, init));
        },
    });
    const route = load("../app/api/admin/profile-photo/route.ts", {
        process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://backend.test", NEXT_PUBLIC_SUPABASE_ANON_KEY: "public-key" } },
        require(name) { assert.equal(name, "../../../admin/profile-photos/avatar-review"); return adapter; },
        fetch(path, init) { requests.push({ path, init }); return edge(); },
    });
    return { api: adapter.createAvatarApi(client), adapter, route, calls, requests,
        event(name, id) { fire(name, id ? { user: { id } } : null); },
        get unsubscribed() { return unsubscribed; } };
}

test("staff status and cursor pagination use the private avatar RPC", async () => {
    const cursor = { created_at: item.created_at, id };
    const f = mock({ rpc: ({ p_action }) => ({ data: p_action === "status"
        ? { actor_id: actor, can_review: true } : { items: [item], next_cursor: cursor } }) });
    assert.equal((await f.api.status()).actor_id, actor);
    assert.equal((await f.api.list("needs_review", null)).items[0].id, id);
    await f.api.list("pending", cursor);
    assert.deepEqual(f.calls, [
        { p_action: "status", p_id: null, p_args: {} },
        { p_action: "list", p_id: null, p_args: { state: "needs_review", limit: 30 } },
        { p_action: "list", p_id: null, p_args: { state: "pending", limit: 30, cursor } },
    ]);
});

test("wrong staff identity, denied staff and malformed lists fail closed", async () => {
    for (const data of [null, { actor_id: actor, can_review: false }, { actor_id: owner, can_review: true }]) {
        const { api } = mock({ rpc: () => ({ data }) });
        await assert.rejects(api.status(), /staff_required/);
        await assert.rejects(api.list("needs_review", null), /invalid_queue/);
    }
});

test("pending, unchecked and archived photos cannot be approved", async () => {
    const { adapter, api, requests } = mock();
    assert.equal(adapter.mayApprove(item), true);
    for (const state of ["approved", "pending", "rejected", "superseded", "failed"]) {
        assert.equal(adapter.mayApprove({ ...item, state }), false);
    }
    for (const key of ["image_checked", "language_checked", "has_safe_media"]) {
        const unchecked = { ...item, [key]: false };
        assert.equal(adapter.mayApprove(unchecked), false);
        await assert.rejects(api.preview(unchecked), /safety_not_ready/);
    }
    assert.equal(requests.length, 0);
});

test("checked preview only forwards the signed-in token and immutable photo ID", async () => {
    const f = mock({ edge: () => Response.json(lease()) });
    assert.equal((await f.api.preview(item)).url, url);
    const { path, init } = f.requests[0];
    assert.equal(path, "https://backend.test/functions/v1/social-avatar");
    assert.equal(init.headers.Authorization, "Bearer staff-jwt");
    assert.equal(init.headers.apikey, "public-key");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.deepEqual(JSON.parse(init.body), { action: "admin_media", avatar_id: id });
});

test("preview route denies missing bearer tokens, invalid IDs, upstream failures and mismatched media", async () => {
    const req = (token, photo = id) => new Request("https://example.test", {
        method: "POST", headers: { Authorization: token }, body: JSON.stringify({ owner, avatar_id: photo }),
    });
    const f = mock();
    assert.equal((await f.route.POST(req(""))).status, 401);
    assert.equal((await f.route.POST(req("Bearer token", "../invalid"))).status, 400);
    assert.equal(f.requests.length, 0);
    for (const edge of [
        () => Response.json({ error: url }, { status: 403 }),
        () => { throw new Error(url); },
        () => Response.json({ ...lease(), owner: actor }),
        () => Response.json({ ...lease(), avatar_id: owner }),
        () => Response.json({ ...lease(), url: url.replace(id, actor) }),
        () => Response.json({ ...lease(), url: url.replace(owner, actor) }),
        () => Response.json({ ...lease(), url: url.replace("https:", "http:") }),
        () => Response.json({ ...lease(), url: url.replace(".com", ".com.example.org") }),
        () => Response.json({ ...lease(), expires_at: new Date(0).toISOString() }),
        () => Response.json({ ...lease(), expires_at: new Date(Date.now() + 70_000).toISOString() }),
    ]) {
        const r = await mock({ edge }).route.POST(req("Bearer token"));
        assert.equal(r.ok, false);
        assert.equal(r.headers.get("cache-control"), "private, no-store");
        assert.deepEqual(await r.json(), { error: "preview_unavailable" });
    }
});

test("approval and rejection preserve actor, revision and request ID after an ambiguous reply", async () => {
    for (const approve of [true, false]) {
        let first = true;
        const f = mock({ rpc: () => {
            if (first) { first = false; throw new Error("unavailable"); }
            return { data: { updated: true, state: approve ? "approved" : "rejected", revision: 9 } };
        } });
        const decision = { ...intent, approve };
        await assert.rejects(f.api.decide(decision), /unavailable/);
        await f.api.decide(decision);
        assert.deepEqual(f.calls[0], f.calls[1]);
        assert.deepEqual(f.calls[0], { p_action: "decide", p_id: id, p_args: {
            request_id: owner, expected_actor: actor, revision: 8, approve, note: "Reviewed photo",
        } });
    }
});

test("stale replies, changed accounts and invalid notes never show success", async () => {
    const f = mock({ rpc: () => ({ data: { updated: true, state: "approved", revision: 11 } }) });
    for (const note of ["  a ", "x".repeat(1001)]) await assert.rejects(f.api.decide({ ...intent, note }), /invalid_decision/);
    await assert.rejects(f.api.decide({ ...intent, expected_actor: owner }), /account_changed/);
    assert.equal(f.calls.length, 0);
    await assert.rejects(f.api.decide(intent), /review_conflict/);
    assert.doesNotMatch(f.adapter.reviewError(new Error(url)), /secret/);
});

test("session events drop staff state on sign-out or identity switch and unsubscribe on disposal", () => {
    const f = mock();
    let changed = 0;
    const dispose = f.api.subscribe(() => changed++);
    f.event("INITIAL_SESSION", actor);
    f.event("TOKEN_REFRESHED", actor);
    assert.equal(changed, 0);
    f.event("SIGNED_IN", owner);
    f.event("SIGNED_OUT", null);
    assert.equal(changed, 2);
    dispose();
    assert.equal(f.unsubscribed, true);
});
