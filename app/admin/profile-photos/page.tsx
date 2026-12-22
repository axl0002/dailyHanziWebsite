"use client";

import { supabase } from "@/lib/supabase";
import { createAvatarApi } from "./avatar-review";
import ProfilePhotoPanel from "./ProfilePhotoPanel";

const api = createAvatarApi(supabase);

export default function ProfilePhotosPage() {
  return <ProfilePhotoPanel api={api} />;
}
