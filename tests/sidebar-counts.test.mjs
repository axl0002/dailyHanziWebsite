import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { window } = new JSDOM("<main></main>", { url: "https://isolated.test", pretendToBeVisual: true });
Object.assign(globalThis, { window, document: window.document, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
function load(path, imports) {
    const source = readFileSync(new URL("../app/admin/" + path, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, { fileName: path, compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } });
    const exports = {};
    new Function("exports", "require", outputText)(exports, name => imports[name] ?? require(name));
    return exports;
}

test("staff sidebar shows exact counts, refreshes safely, and clears on sign-out", async () => {
    let authChange;
    const requests = [];
    const router = {};
    const supabase = {
        auth: {
            getSession: async () => ({data: {session: {user: {id: "staff"}}}}),
            onAuthStateChange: callback => {
                authChange = callback;
                return {data: {subscription: {unsubscribe() { authChange = null; }}}};
            },
        },
        from(table) {
            assert.equal(table, "user_roles");
            return { select() { return this; }, eq() { return this; }, in: async () => ({data: [{role: "moderator"}]}) };
        },
        rpc(name) {
            assert.equal(name, "admin_queue_counts");
            const request = Promise.withResolvers();
            requests.push(request);
            return request.promise;
        },
    };
    const imports = {
        "@/lib/supabase": {supabase},
        "@/lib/adminAccess": {isAdminOnlyPath: () => false},
        "next/navigation": {useRouter: () => router, usePathname: () => "/admin/profile-photos"},
        "next/link": {default: "a"},
    };
    const counts = load("components/queue-counts.tsx", imports);
    const Layout = load("layout.tsx", {...imports, "./components/queue-counts": counts}).default;
    const root = createRoot(document.querySelector("main"));
    const link = tab => document.querySelector('a[href="/admin/' + tab + '"]');
    const badge = tab => link(tab).querySelector("span[aria-hidden]")?.textContent;
    const data = {examples: 7, sentences: 21, stories: 2, words: 1234, photos: 1, deletions: 0, levels: 607};
    try {
        await act(async () => root.render(React.createElement(Layout)));
        assert.equal(requests.length, 1);
        assert.equal(badge("profile-photos"), undefined);
        await act(async () => requests[0].resolve({data}));
        assert.equal(badge("sentence-reports"), "30");
        assert.equal(badge("character-reports"), "1234");
        assert.equal(badge("profile-photos"), "1");
        assert.equal(badge("deletion-requests"), "0");
        assert.equal(badge("feedback"), undefined);
        if (link("level-proposals")) assert.equal(badge("level-proposals"), "607");
        await act(async () => document.querySelector('button[title="Collapse"]').click());
        assert.equal(badge("character-reports"), "1234");
        assert.match(link("profile-photos").getAttribute("aria-label"), /Profile photos, 1 open/);
        await act(async () => window.dispatchEvent(new Event("focus")));
        await act(async () => counts.refreshQueueCounts());
        await act(async () => requests[2].resolve({data: {...data, photos: 0}}));
        await act(async () => requests[1].resolve({data}));
        assert.equal(badge("profile-photos"), "0");
        await act(async () => counts.refreshQueueCounts());
        await act(async () => requests[3].resolve({error: {code: "42501"}}));
        assert.equal(badge("profile-photos"), undefined);
        await act(async () => counts.refreshQueueCounts());
        await act(async () => authChange("SIGNED_OUT", null));
        await act(async () => requests[4].resolve({data}));
        assert.equal(badge("profile-photos"), undefined);
    } finally {
        await act(async () => root.unmount());
        assert.equal(authChange, null);
        window.close();
    }
});
