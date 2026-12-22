import { checkedLease, isPhotoId } from "../../../admin/profile-photos/avatar-review";

const headers = { "Cache-Control": "private, no-store" };
const failure = (status: number) => Response.json({ error: "preview_unavailable" }, { status, headers });

// The native Edge endpoint has no browser CORS. Forward only the reviewer's
// bearer token to the fixed admin_media action. Edge authenticates the token,
// checks staff permissions and verifies that the photo is still reviewable.
export async function POST(request: Request) {
    const authorization = request.headers.get("authorization");
    if (!authorization || !/^Bearer \S+$/i.test(authorization)) return failure(401);
    const input = await request.json().catch(() => null);
    if (!isPhotoId(input?.owner) || !isPhotoId(input?.avatar_id)) return failure(400);

    try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/social-avatar`, {
            method: "POST",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
            headers: { Authorization: authorization, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "admin_media", avatar_id: input.avatar_id }),
        });
        if (!response.ok) return failure(response.status === 401 ? 401 : 403);
        const data = await response.json();
        if (data?.owner !== input.owner || data.avatar_id !== input.avatar_id) return failure(403);
        return Response.json(checkedLease(data, input.owner, input.avatar_id), { headers });
    } catch {
        return failure(502);
    }
}
