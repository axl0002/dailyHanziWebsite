"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { mayApprove, mayPreview, reviewError, reviewNote, type AvatarApi, type AvatarItem, type Cursor, type Decision } from "./avatar-review";

const states = {
  needs_review: "Needs review", pending: "Pending checks", approved: "Approved",
  rejected: "Rejected", failed: "Failed", superseded: "Superseded",
};
const button = "rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50";
const primary = "rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50";

export default function ProfilePhotoPanel({ api }: { api: AvatarApi }) {
  const [actor, setActor] = useState<string>();
  const [error, setError] = useState("");
  const [session, setSession] = useState(0);

  useEffect(() => {
    let active = true;
    // Discard all prior rows, previews and unconfirmed decisions on an account change.
    const reset = () => {
      active = false;
      setActor(undefined);
      setError("");
      setSession(previous => previous + 1);
    };
    const unsubscribe = api.subscribe(reset);
    api.status().then(status => {
      if (status.can_review !== true || !status.actor_id) throw new Error("staff_required");
      if (active) setActor(status.actor_id);
    }).catch(reason => { if (active) setError(reviewError(reason)); });
    return () => { active = false; unsubscribe(); };
  }, [api, session]);

  return <div className="space-y-5 text-gray-900">
    <div>
      <h1 className="text-2xl font-semibold">Profile photos</h1>
      <p className="mt-1 text-sm text-gray-600">Review profile photos uploaded in the last 30 days.</p>
    </div>
    {error ? <div role="alert" className="space-x-3 text-red-800">
      <span>{error}</span><button className={button} onClick={() => { setError(""); setSession(session + 1); }}>Retry</button>
    </div> : actor ? <PhotoQueue key={session} api={api} actor={actor} /> : <p>Checking staff access…</p>}
  </div>;
}

function PhotoQueue({ api, actor }: { api: AvatarApi; actor: string }) {
  const [state, setState] = useState("needs_review");
  const [items, setItems] = useState<AvatarItem[]>([]);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [selected, setSelected] = useState<AvatarItem>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const generation = useRef(0);

  const load = useCallback(async (after: Cursor | null = null) => {
    const request = ++generation.current;
    if (!after) { setItems([]); setSelected(undefined); setCursor(null); }
    setLoading(true);
    setError("");
    try {
      const page = await api.list(state, after);
      if (request !== generation.current) return;
      setItems(previous => after ? [...previous, ...page.items] : page.items);
      setCursor(page.next_cursor);
    } catch (reason) {
      if (request === generation.current) setError(reviewError(reason));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [api, state]);

  useEffect(() => {
    void load();
    const invalidate = () => { generation.current++; };
    return invalidate;
  }, [load]);

  const save = async (decision: Decision) => {
    const request = generation.current;
    setSaving(true);
    try {
      await api.decide(decision);
      if (request !== generation.current) return;
      setNotice(decision.approve ? "Profile photo approved." : "Profile photo rejected.");
      void load();
    } finally { setSaving(false); }
  };

  return <>
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm font-medium">Queue state
        <select className="rounded-lg border border-gray-300 bg-white p-2" disabled={saving} value={state}
          onChange={event => { setSelected(undefined); setNotice(""); setState(event.target.value); }}>
          {Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <button className={button} disabled={loading || saving} onClick={() => { setNotice(""); void load(); }}>Refresh queue</button>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-green-800">{notice}</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(15rem,2fr)_minmax(0,3fr)]">
      <section aria-label="Photo queue" className="space-y-2">
        {items.map(item => <button key={item.id} disabled={saving || loading} aria-pressed={selected?.id === item.id}
          className="block w-full break-words rounded-lg border border-gray-200 bg-white p-4 text-left hover:bg-gray-50 aria-pressed:border-primary aria-pressed:bg-primary/5"
          onClick={() => { setNotice(""); setSelected(item); }}>
          <strong>{item.profile_snapshot.display_name}</strong>
          <span className="ml-2 text-sm text-gray-600">@{item.profile_snapshot.username}</span>
          <span className="mt-1 block text-xs text-gray-500">{new Date(item.created_at).toLocaleString()}</span>
        </button>)}
        {loading && <p role="status">Loading photos…</p>}
        {!loading && !error && !items.length && <p>No photos in this queue.</p>}
        {cursor && <button className={button} disabled={loading || saving} onClick={() => void load(cursor)}>Load more photos</button>}
      </section>
      {selected && <PhotoReview key={selected.id} api={api} item={selected} actor={actor}
        disabled={loading || saving} save={save} />}
    </div>
  </>;
}

function PhotoReview({ api, item, actor, disabled, save }: {
  api: AvatarApi; item: AvatarItem; actor: string; disabled: boolean;
  save: (decision: Decision) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState<Decision>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(false);
  const [stale, setStale] = useState(false);
  const canDecide = item.state === "needs_review";
  const ready = mayApprove(item);
  const approvalNote = reviewNote(true, note);
  const rejectionNote = reviewNote(false, note);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const [reasonRequired, setReasonRequired] = useState(false);
  const invalidNote = approvalNote === null || (reasonRequired && !rejectionNote);

  const prepare = (approve: boolean) => {
    const entry = approve ? approvalNote : rejectionNote;
    if (disabled || !canDecide || (approve && !ready)) return;
    if (!entry) {
      setReasonRequired(!approve);
      noteField.current?.focus();
      return;
    }
    setReasonRequired(false);
    setError("");
    setDecision({ id: item.id, approve, note: entry, revision: item.revision,
      expected_actor: actor, request_id: crypto.randomUUID() });
  };

  return <section aria-label="Photo review" className="min-w-0 space-y-4 rounded-lg border border-gray-200 bg-white p-5">
    <div className="break-words">
      <h2 className="text-lg font-semibold">{item.profile_snapshot.display_name}</h2>
      <p className="text-sm text-gray-600">@{item.profile_snapshot.username}</p>
    </div>
    <p className="text-sm">Image {item.image_checked ? "checked" : "check pending"} · Language {item.language_checked ? "checked" : "check pending"}</p>
    {item.safety_evidence != null && <details>
      <summary className="cursor-pointer text-sm font-medium">Safety check evidence</summary>
      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(item.safety_evidence, null, 2)}</pre>
    </details>}
    {mayPreview(item) && <CheckedPreview api={api} item={item} />}
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {canDecide && !stale && (decision ? <div className="space-y-3 rounded-lg bg-gray-50 p-4" role="group" aria-label="Confirm photo review">
      <h3 className="font-semibold">{decision.approve ? "Approve" : "Reject"} this profile photo?</h3>
      <p className="whitespace-pre-wrap break-words text-sm">{decision.note}</p>
      <p className="text-sm text-gray-600">{decision.approve ? "This will publish the new profile photo." : "This will reject the upload."} The note above will be saved in the moderation log.</p>
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={disabled} onClick={async () => {
          setError("");
          // An ambiguous network failure must retry the same audited request.
          try { await save(decision); }
          catch (reason) {
            setError(reviewError(reason));
            const code = reason && typeof reason === "object" && "message" in reason ? reason.message : "";
            if (["review_conflict", "avatar_conflict", "account_changed", "action_unavailable",
              "avatar_not_found", "staff_required", "safety_not_ready"].includes(String(code))) setStale(true);
            else setRetry(true);
          }
        }}>{retry ? "Retry decision" : "Confirm decision"}</button>
        <button className={button} disabled={disabled} onClick={() => { setDecision(undefined); setError(""); setRetry(false); }}>Cancel</button>
      </div>
    </div> : <>
      {!ready && <p className="text-sm text-amber-800">Approval is unavailable until both safety checks finish.</p>}
      <label className="block text-sm font-medium">Review note
        <textarea ref={noteField} className="mt-1 block w-full rounded-lg border border-gray-300 p-2" value={note} rows={3}
          maxLength={1000} disabled={disabled} placeholder="Add a note or reason for rejection"
          aria-describedby="review-note-help" aria-invalid={invalidNote}
          onChange={event => setNote(event.target.value)} />
      </label>
      <p id="review-note-help" aria-live="polite" className={invalidNote ? "text-sm text-red-800" : "text-sm text-gray-600"}>
        {reasonRequired && !rejectionNote ? "Enter a reason of at least 3 characters to reject this photo." :
          invalidNote ? "Enter at least 3 characters or clear the note to approve." :
          "Optional for approval. To reject, enter a reason of at least 3 characters."}
      </p>
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={disabled || !ready} onClick={() => prepare(true)}>Approve profile photo</button>
        <button className={button + " text-red-800"} disabled={disabled} onClick={() => prepare(false)}>Reject profile photo</button>
      </div>
    </>)}
  </section>;
}

function CheckedPreview({ api, item }: { api: AvatarApi; item: AvatarItem }) {
  const [preview, setPreview] = useState<Awaited<ReturnType<AvatarApi["preview"]>>>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => {
      setPreview(undefined);
      setError("Preview expired. Open a fresh copy to continue.");
    }, Math.max(0, Date.parse(preview.expires_at) - Date.now()));
    return () => clearTimeout(timer);
  }, [preview]);

  const open = async () => {
    setLoading(true);
    setError("");
    try { setPreview(await api.preview(item)); }
    catch (reason) { setError(reviewError(reason)); }
    finally { setLoading(false); }
  };

  return <div className="space-y-2">
    <p className="text-sm text-gray-600">Photos may be sensitive. Previews expire after one minute.</p>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {preview ?
      // eslint-disable-next-line @next/next/no-img-element -- Never cache private previews in the Next image optimizer.
      <img src={preview.url} referrerPolicy="no-referrer" alt="Checked profile photo" className="max-h-80 max-w-full rounded-lg"
        onError={() => { setPreview(undefined); setError("Preview unavailable. Open a fresh copy to retry."); }} />
      : <button className={button} disabled={loading} onClick={() => void open()}>{loading ? "Opening…" : "Open checked preview"}</button>}
  </div>;
}
