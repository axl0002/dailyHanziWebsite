"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const keys = ["examples", "sentences", "stories", "words", "photos", "deletions", "levels"] as const;
type Counts = Partial<Record<typeof keys[number], number>>;
const QueueContext = createContext<Counts>({});
const changed = "admin-queue-changed";

export function refreshQueueCounts() {
    window.dispatchEvent(new Event(changed));
}

export function useQueueCounts() {
    return useContext(QueueContext);
}

export function countForTab(href: string, counts: Counts) {
    switch (href) {
        case "/admin/sentence-reports": {
            const { examples, sentences, stories } = counts;
            return examples === undefined || sentences === undefined || stories === undefined
                ? undefined : examples + sentences + stories;
        }
        case "/admin/character-reports": return counts.words;
        case "/admin/profile-photos": return counts.photos;
        case "/admin/deletion-requests": return counts.deletions;
        case "/admin/level-proposals": return counts.levels;
    }
}

// Do not interpret an unavailable queue as an empty one.
export function parseCounts(data: unknown): Counts {
    const counts: Counts = {};
    if (!data || typeof data !== "object") return counts;
    for (const key of keys) {
        const n = (data as Record<string, unknown>)[key];
        if (typeof n === "number" && Number.isSafeInteger(n) && n >= 0) counts[key] = n;
    }
    return counts;
}

export function QueueCountsProvider({ staffId, children }: { staffId: string | null; children: React.ReactNode }) {
    const [snapshot, setSnapshot] = useState<{ owner: string; counts: Counts }>();
    useEffect(() => {
        if (!staffId) return;
        let enabled = true;
        let request = 0;
        const refresh = async () => {
            if (!enabled || document.hidden) return;
            const current = ++request;
            try {
                const { data, error } = await supabase.rpc("admin_queue_counts");
                if (current !== request) return;
                if (error) throw error;
                setSnapshot({ owner: staffId, counts: parseCounts(data) });
            } catch {
                if (current === request) setSnapshot(undefined);
            }
        };
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            if (session?.user.id !== staffId) {
                enabled = false;
                request++;
                setSnapshot(undefined);
            } else if (!enabled) {
                enabled = true;
                queueMicrotask(refresh);
            }
        });
        void refresh();
        const timer = window.setInterval(refresh, 60_000);
        window.addEventListener(changed, refresh);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            enabled = false;
            request++;
            subscription.unsubscribe();
            window.clearInterval(timer);
            window.removeEventListener(changed, refresh);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [staffId]);
    return <QueueContext.Provider value={snapshot?.owner === staffId ? snapshot.counts : {}}>
        {children}
    </QueueContext.Provider>;
}
