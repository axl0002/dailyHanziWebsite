import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { basename, dirname } from "node:path";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@supabase/supabase-js";

let respond;
const client = createClient("https://admin.test", "isolated-test", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: {
        fetch: async (input, init) => {
            const url = new URL(input instanceof Request ? input.url : String(input));
            if (url.hostname !== "admin.test") throw new Error("Unexpected network host");
            return respond(url, init?.method ?? "GET");
        },
    },
});
mock.module("@/lib/supabase", () => ({ supabase: client }));
let counts;
let refreshes;
mock.module("../app/admin/components/queue-counts", () => ({
    useQueueCounts: () => counts,
    refreshQueueCounts: () => { refreshes++; },
}));
const { default: SentenceReportsPage } = await import("../app/admin/sentence-reports/page");

let dom;
let root;
let alerts;
let approveDelete;
let sounds;

class TestAudio extends EventTarget {
    paused = false;
    constructor(url) {
        super();
        this.url = url;
        sounds.push(this);
    }
    pause() { this.paused = true; }
    async play() { this.paused = false; }
}

beforeEach(() => {
    dom = new JSDOM("<div id='root'></div>", { url: "https://admin.test" });
    alerts = [];
    counts = {};
    refreshes = 0;
    approveDelete = true;
    sounds = [];
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        IS_REACT_ACT_ENVIRONMENT: true,
        React,
        Audio: TestAudio,
        alert: (message) => alerts.push(message),
    });
    dom.window.confirm = () => approveDelete;
    root = createRoot(document.getElementById("root"));
});

afterEach(async () => {
    await act(async () => root.unmount());
    dom.window.close();
});

const json = (data, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
});
const pageText = () => document.body.textContent;
const control = (label) => {
    const button = [...document.querySelectorAll("button")].find(
        el => el.textContent?.trim() === label || el.title === label,
    );
    if (!button) throw new Error(`Missing button: ${label}`);
    return button;
};
const click = async (label) => {
    await act(async () => { control(label).click(); });
};
const mount = async () => {
    await act(async () => { root.render(<SentenceReportsPage />); });
};

const pgSocket = process.env.HANZI_READING_REPORT_PG_SOCKET;
const pgBin = process.env.HANZI_READING_REPORT_PSQL;

function postgres(staff, statement) {
    if (!pgSocket || !pgBin || !basename(pgSocket).startsWith("hanzi-reading-reports.")
        || !["/tmp", "/private/tmp"].includes(dirname(pgSocket)) || basename(pgBin) !== "psql") {
        throw new Error("Expected the disposable database");
    }
    return execFileSync(pgBin, ["-X", "-Aqt", "-h", pgSocket, "-d", "postgres", "-v", "ON_ERROR_STOP=1"], {
        input: staff
            ? `begin; set local role authenticated; set local request.jwt.claim.sub = '57000000-0000-0000-0000-000000000003'; ${statement}; commit;`
            : statement,
        encoding: "utf8",
    }).trim();
}

test.skipIf(!pgSocket)("both real app reports reach staff and clearing one preserves the source", async () => {
    respond = (url, method) => {
        const table = url.pathname.split("/").at(-1);
        if (table === "sentence_reports" || table === "profiles") return json([]);
        expect(table).toBe("daily_reading_reports");
        if (method === "DELETE") {
            expect(url.searchParams.get("select")).toBe("id");
            const id = url.searchParams.get("id")?.replace(/^eq\./, "");
            if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid report ID");
            const result = postgres(true, `delete from public.daily_reading_reports where id='${id}' returning row_to_json(daily_reading_reports)`);
            return json(result ? { id: JSON.parse(result).id } : null);
        }
        const kind = url.searchParams.get("kind");
        if (kind !== "eq.sentence" && kind !== "eq.story") throw new Error("Missing source filter");
        const result = postgres(true, `select coalesce(jsonb_agg(r),'[]') from public.daily_reading_reports r where kind='${kind.slice(3)}'`);
        return json(JSON.parse(result));
    };
    await mount();
    expect(pageText()).toContain("No reports found.");
    await click("Daily Sentences");
    expect(pageText()).toContain("我喜歡學習。");
    expect(pageText()).toContain("Issue with English translation");
    expect(pageText()).toContain("Slot 2");
    expect(pageText()).not.toContain("Edit Character");
    await click("Play audio");
    expect(sounds[0].url).toBe("https://example.test/sentence.mp3");

    await click("Daily Stories");
    expect(sounds[0].paused).toBe(true);
    expect(pageText()).toContain("圖書館");
    expect(pageText()).toContain("這是圖書館。");
    expect(pageText()).toContain("Audio does not match story");
    expect(control("No audio available").disabled).toBe(true);
    expect(pageText()).not.toContain("我喜歡學習。");

    approveDelete = false;
    await click("Delete Report");
    expect(pageText()).toContain("這是圖書館。");
    approveDelete = true;
    await click("Delete Report");
    expect(alerts).toEqual(["Report deleted successfully."]);
    expect(pageText()).toContain("No reports found.");
    expect(postgres(false, "select count(*) from public.daily_paragraphs where id=10;")).toBe("1");
    expect(postgres(true, "select count(*) from public.daily_reading_reports where kind='sentence' and content_id=10")).toBe("1");
    await click("Daily Sentences");
    expect(pageText()).toContain("我喜歡學習。");
});

function row(id, kind = "sentence") {
    return {
        id: `report-${id}`, user_id: "", kind, content_id: id,
        content_date: "2026-12-17", title: null, chinese: `Reading ${id}`,
        pinyin: "", english: "", audio_url: `https://example.test/${id}.mp3`,
        slot: 2, bucket_key: null, issue_type: "pinyin", created_at: "2026-12-17T00:00:00Z",
    };
}

test("paginates the queue, rejects a no-op deletion, and returns from an emptied last page", async () => {
    let rows = Array.from({ length: 51 }, (_, index) => row(index + 1));
    let deleteAvailable = false;
    const offsets = [];
    respond = (url, method) => {
        if (!url.pathname.endsWith("/daily_reading_reports")) return json([]);
        if (method === "DELETE") {
            if (!deleteAvailable) return json(null);
            const deleted = rows.pop();
            return json({ id: deleted.id });
        }
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit"));
        expect(limit).toBe(51);
        offsets.push(offset);
        return json(rows.slice(offset, offset + limit));
    };
    await mount();
    await click("Daily Sentences");
    expect(document.querySelectorAll("tbody tr").length).toBe(50);
    expect(control("Previous").disabled).toBe(true);
    await click("Next");
    expect(pageText()).toContain("Reading 51");
    expect(control("Next").disabled).toBe(true);
    await click("Delete Report");
    expect(alerts[0]).toContain("no longer available");
    expect(refreshes).toBe(0);
    expect(pageText()).toContain("Reading 51");
    deleteAvailable = true;
    await click("Delete Report");
    expect(alerts[1]).toBe("Report deleted successfully.");
    expect(refreshes).toBe(1);
    expect(document.querySelectorAll("tbody tr").length).toBe(50);
    expect(pageText()).not.toContain("Reading 51");
    expect(offsets).toEqual([0, 50, 50, 0]);
});

test("late tab responses and obsolete audio events cannot overwrite current state", async () => {
    let finishSentence;
    const slowSentence = new Promise(resolve => { finishSentence = resolve; });
    let storyRequests = 0;
    respond = (url) => {
        if (!url.pathname.endsWith("/daily_reading_reports")) return json([]);
        if (url.searchParams.get("kind") === "eq.sentence") return slowSentence;
        storyRequests++;
        return storyRequests === 1
            ? json({ message: "Temporary report query failure" }, 502)
            : json([row(21, "story"), row(22, "story")]);
    };
    await mount();
    await click("Daily Sentences");
    await click("Daily Stories");
    expect(pageText()).toContain("Temporary report query failure");
    await click("Retry");
    expect(pageText()).toContain("Reading 21");
    await act(async () => { finishSentence(json([row(99)])); });
    expect(pageText()).not.toContain("Reading 99");

    const playButtons = [...document.querySelectorAll('button[title="Play audio"]')];
    await act(async () => { playButtons[0].click(); });
    await act(async () => { playButtons[1].click(); });
    expect(sounds[0].paused).toBe(true);
    await act(async () => { sounds[0].dispatchEvent(new Event("ended")); });
    expect(sounds[1].paused).toBe(false);
    // The second button still represents the playing clip, so another tap stops it.
    await act(async () => { playButtons[1].click(); });
    expect(sounds).toHaveLength(2);
    expect(sounds[1].paused).toBe(true);
});

test("source tabs use queue totals, including zero, independently of visible rows", async () => {
    counts = { examples: 0, sentences: 127, stories: 6 };
    respond = (url, method) => {
        if (!url.pathname.endsWith("/daily_reading_reports")) return json([]);
        if (method === "DELETE") return json({ id: "report-10" });
        return json([row(10, "story")]);
    };
    await mount();
    expect(control("Example Sentences (0)").getAttribute("aria-pressed")).toBe("true");
    expect(control("Daily Sentences (127)").getAttribute("aria-pressed")).toBe("false");
    await click("Daily Stories (6)");
    approveDelete = false;
    await click("Delete Report");
    expect(refreshes).toBe(0);
    approveDelete = true;
    await click("Delete Report");
    expect(refreshes).toBe(1);
});

for (const action of ["Delete Char", "Delete Report"]) {
    test(`${action} refreshes counts only after a confirmed example deletion`, async () => {
        counts = { examples: 2 };
        let outcome = "failed";
        respond = (url, method) => {
            if (method === "DELETE") {
                expect(url.pathname.endsWith(action === "Delete Char" ? "/characters" : "/sentence_reports")).toBe(true);
                expect(url.searchParams.get("select")).toBe("id");
                if (outcome === "failed") return json({ message: "Denied" }, 403);
                if (outcome === "no-op") return json(null);
                return json({ id: action === "Delete Char" ? "12" : "report-11" });
            }
            return json([{ id: "report-11", character_id: "12", character_content: "人", issue_type: "error" }]);
        };
        await mount();
        expect(control("Example Sentences (2)")).toBeDefined();
        expect(control("Daily Stories")).toBeDefined();
        await click(action);
        expect(refreshes).toBe(0);
        outcome = "no-op";
        await click(action);
        expect(refreshes).toBe(0);
        outcome = "success";
        await click(action);
        expect(refreshes).toBe(1);
        expect(pageText()).toContain("No reports found.");
    });
}
