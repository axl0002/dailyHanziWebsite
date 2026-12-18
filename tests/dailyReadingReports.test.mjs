import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyReadingIssueLabel, dailyReadingReportContext } from "../lib/daily-reading-reports.ts";

test("report reasons match the app wording for both reading types", () => {
    assert.equal(dailyReadingIssueLabel("sentence", "chinese"), "Chinese sentence is unnatural or has an error");
    assert.equal(dailyReadingIssueLabel("story", "chinese"), "Chinese story is unnatural or has an error");
    assert.equal(dailyReadingIssueLabel("story", "mismatched_audio"), "Audio does not match story");
    assert.equal(dailyReadingIssueLabel("sentence", "english"), "Issue with English translation");
    assert.equal(dailyReadingIssueLabel("sentence", "pinyin"), "Issue with Pinyin");
    assert.equal(dailyReadingIssueLabel("story", "audio"), "Problem with audio");
    assert.equal(dailyReadingIssueLabel("story", "other"), "Other");
});

test("the reported date and source identifier survive when slot or bucket is missing", () => {
    const report = { content_date: "2026-12-18", content_id: 11, slot: null, bucket_key: null };
    assert.equal(dailyReadingReportContext(report), "2026-12-18 · #11");
    assert.equal(dailyReadingReportContext({ ...report, slot: 2 }), "2026-12-18 · Slot 2 · #11");
    assert.equal(dailyReadingReportContext({ ...report, bucket_key: "3-late" }), "2026-12-18 · 3-late · #11");
});
