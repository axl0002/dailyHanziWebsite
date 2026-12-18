export type DailyReadingKind = "sentence" | "story";

export type DailyReadingReport = {
    id: string;
    user_id: string;
    kind: DailyReadingKind;
    content_id: number;
    content_date: string;
    title: string | null;
    chinese: string;
    pinyin: string;
    english: string;
    audio_url: string | null;
    slot: number | null;
    bucket_key: string | null;
    issue_type: string;
    created_at: string;
};

export const dailyReadingReportColumns =
    "id,user_id,kind,content_id,content_date,title,chinese,pinyin,english,audio_url,slot,bucket_key,issue_type,created_at";

export function dailyReadingIssueLabel(kind: DailyReadingKind, issue: string): string {
    switch (issue) {
        case "chinese":
            return `Chinese ${kind} is unnatural or has an error`;
        case "english":
            return "Issue with English translation";
        case "pinyin":
            return "Issue with Pinyin";
        case "mismatched_audio":
            return `Audio does not match ${kind}`;
        case "audio":
            return "Problem with audio";
        case "other":
            return "Other";
        default:
            return issue;
    }
}

export function dailyReadingReportContext(report: DailyReadingReport): string {
    return [
        report.content_date,
        report.slot == null ? report.bucket_key : `Slot ${report.slot}`,
        `#${report.content_id}`,
    ].filter(Boolean).join(" · ");
}
