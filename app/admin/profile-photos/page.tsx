"use client";

import { refreshQueueCounts } from "../components/queue-counts";
import { supabase } from "@/lib/supabase";
import { createAvatarApi, type AvatarApi } from "./avatar-review";
import ProfilePhotoPanel from "./ProfilePhotoPanel";

const client = createAvatarApi(supabase);
const api: AvatarApi = {
    ...client,
    async decide(decision) {
        const result = await client.decide(decision);
        refreshQueueCounts();
        return result;
    },
};

export default function ProfilePhotosPage() {
  return <ProfilePhotoPanel api={api} />;
}
