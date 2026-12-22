import type { SupabaseClient } from "@supabase/supabase-js";

export type Cursor = { created_at: string; id: string };
export type AvatarItem = Cursor & {
    user_id: string;
    revision: number;
    state: string;
    profile_snapshot: { display_name: string; username: string };
    has_safe_media: boolean;
    image_checked: boolean;
    language_checked: boolean;
    safety_evidence?: unknown;
};
export type Decision = {
    id: string;
    approve: boolean;
    revision: number;
    note: string;
    request_id: string;
    expected_actor: string;
};
type Lease = { url: string; expires_at: string };
export type AvatarApi = {
    status(): Promise<{ actor_id: string; can_review: boolean }>;
    list(state: string, cursor: Cursor | null): Promise<{ items: AvatarItem[]; next_cursor: Cursor | null }>;
    preview(item: AvatarItem): Promise<Lease>;
    decide(intent: Decision): Promise<unknown>;
    subscribe(changed: () => void): () => void;
};

export function isPhotoId(value: unknown): value is string {
    return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}

function checked(item: AvatarItem) {
    return item.language_checked === true && item.image_checked === true && item.has_safe_media === true;
}

export function mayPreview(item: AvatarItem) {
    return ["needs_review", "approved", "rejected"].includes(item.state) && checked(item);
}

export function mayApprove(item: AvatarItem) {
    return item.state === "needs_review" && checked(item);
}

// Every decision needs an audit entry. Show the exact entry before saving.
export function reviewNote(approve: boolean, raw: string): string | null {
    const note = raw.trim();
    if (!note && approve) return "Profile photo approved.";
    const length = Array.from(note).length;
    return length >= 3 && length <= 1000 ? note : null;
}

// The Edge function signs exactly one immutable JPEG for 60 seconds.
export function checkedLease(value: unknown, owner: string, id: string): Lease {
    const lease = value as Partial<Lease> | null;
    if (!isPhotoId(owner) || !isPhotoId(id) || typeof lease?.url !== "string" ||
        typeof lease.expires_at !== "string") throw new Error("preview_unavailable");
    const url = new URL(lease.url);
    const remaining = Date.parse(lease.expires_at) - Date.now();
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash ||
        !/^[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/.test(url.hostname) ||
        !new RegExp(`^/[^/]+/avatars/${owner}/${id}\\.jpg$`).test(url.pathname) ||
        !(remaining > 0 && remaining <= 61_000)) throw new Error("preview_unavailable");
    return { url: lease.url, expires_at: lease.expires_at };
}

export function reviewError(error: unknown): string {
    // Signed URLs, JWTs and raw database errors must never be rendered.
    const code = error && typeof error === "object" && "message" in error ? error.message : null;
    switch (code) {
        case "account_changed":
        case "staff_required":
            return "Staff access is required. Sign in again and refresh the queue.";
        case "review_conflict":
        case "avatar_conflict":
        case "action_unavailable":
        case "avatar_not_found":
            return "This photo has changed. Refresh the queue before reviewing it.";
        case "safety_not_ready":
            return "The safety checks are incomplete.";
        case "preview_unavailable":
            return "The checked photo is unavailable. Refresh the queue and try again.";
        case "invalid_decision":
            return "Add a review note of 3–1,000 characters.";
        default:
            return "Could not complete the request. Check your connection and try again.";
    }
}

export function createAvatarApi(client: SupabaseClient): AvatarApi {
    async function rpc(action: string, id: string | null = null, args: object = {}) {
        const { data, error } = await client.rpc("social_avatar_admin", {
            p_action: action, p_id: id, p_args: args,
        });
        if (error) throw error;
        return data;
    }

    async function session() {
        const { data, error } = await client.auth.getSession();
        if (error || !data.session) throw new Error("staff_required");
        return data.session;
    }

    return {
        async status() {
            const result = await rpc("status");
            if (!isPhotoId(result?.actor_id) || result.can_review !== true ||
                (await session()).user.id !== result.actor_id) throw new Error("staff_required");
            return result;
        },
        async list(state, cursor) {
            const result = await rpc("list", null, { state, limit: 30, ...(cursor ? { cursor } : {}) });
            if (!Array.isArray(result?.items)) throw new Error("invalid_queue");
            return result;
        },
        async preview(item) {
            if (!mayPreview(item)) throw new Error("safety_not_ready");
            const current = await session();
            const response = await fetch("/api/admin/profile-photo", {
                method: "POST",
                redirect: "error",
                cache: "no-store",
                headers: { Authorization: `Bearer ${current.access_token}`, "Content-Type": "application/json" },
                body: JSON.stringify({ avatar_id: item.id, owner: item.user_id }),
            });
            if (!response.ok) throw new Error("preview_unavailable");
            return checkedLease(await response.json(), item.user_id, item.id);
        },
        async decide(intent) {
            const { id, expected_actor, revision, request_id, approve } = intent;
            const note = intent.note.trim();
            if (!isPhotoId(id) || !isPhotoId(request_id) || !Number.isInteger(revision) || revision < 0 ||
                typeof approve !== "boolean" || Array.from(note).length < 3 || Array.from(note).length > 1000) {
                throw new Error("invalid_decision");
            }
            if ((await session()).user.id !== expected_actor) throw new Error("account_changed");
            const result = await rpc("decide", id, { expected_actor, revision, request_id, approve, note });
            if (result?.updated !== true || result.revision !== revision + 1 ||
                result.state !== (approve ? "approved" : "rejected")) throw new Error("review_conflict");
            return result;
        },
        subscribe(changed) {
            let owner: string | null | undefined;
            const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
                const next = session?.user.id ?? null;
                const reset = event === "SIGNED_OUT" || (owner !== undefined && owner !== next);
                owner = next;
                if (reset) changed();
            });
            return () => subscription.unsubscribe();
        },
    };
}
