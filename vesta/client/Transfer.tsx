import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { offerName } from "./Offers";
import { ANDROID_APP } from "./api";
import { additions, makeTransfer, MAX_BYTES, readTransfer, type Local, type TransferFile } from "../shared/transfer";
import { useMine } from "./Mine";
import { FIT_EDIT, FitConflict, forgotten, opened, RESET, revision, reviewedFit, sameFit, withFit } from "./store";
import "./Transfer.css";

type Approval = { fit: NonNullable<Local["fit"]>; stamp?: string };
type Preview = { kind: "export"; data: TransferFile; skipped: number } |
  { kind: "import"; data: Local; skipped: number; source: TransferFile };

const count = (s: Local) => s.saved.length + s.looks.length + Number(!!s.fit);
const changed = "Your saved pieces or settings changed. Choose the file again to check what will be added.";

// Read only the records that can travel. Never enumerate notes, which may contain photos or pending chats.
// Recheck the preview and add the missing records in the same transaction, even with another tab open.
async function snapshot({ apply, approval, issue }: {
  apply?: Extract<Preview, { kind: "import" }>;
  approval?: Approval;
  issue?: (local: Local) => void;
}): Promise<Local> {
  const original = await revision;
  const database = await opened;
  if (!database) throw Error();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(["saved", "notes"], apply ? "readwrite" : "readonly", { durability: "strict" });
    const saved = tx.objectStore("saved"), notes = tx.objectStore("notes");
    // Deletion and import must never pass each other between validation and commit.
    const marker = notes.get(RESET);
    const edit = approval && notes.get(FIT_EDIT);
    const records = saved.getAll(), looks = notes.get("saved-looks"), fit = notes.get("fit");
    let local: Local;
    tx.onabort = () => reject(Error());
    tx.oncomplete = () => resolve(local);
    // Requests finish in order. Queue all writes before returning from the final success callback.
    fit.onsuccess = () => {
      if (forgotten || marker.result !== original) {
        reject(Error(changed));
        tx.abort();
        return;
      }
      if (approval && (edit?.result !== approval.stamp || !sameFit(approval.fit, fit.result))) {
        reject(new FitConflict());
        tx.abort();
        return;
      }
      const rows: { item: Local["saved"][number]; at: number }[] = records.result;
      local = { saved: rows.sort((a, b) => b.at - a.at).map(r => r.item), looks: looks.result ?? [], fit: fit.result ?? null };
      if (!apply) {
        // Start the download before another tab can change the records we just checked.
        try { issue?.(local); }
        catch (error) { reject(error); tx.abort(); }
        return;
      }
      const plan = additions(local, apply.source);
      if (JSON.stringify(plan) !== JSON.stringify(apply.data)) {
        reject(Error(changed));
        tx.abort();
        return;
      }
      const now = Date.now();
      plan.saved.forEach((item, i) => saved.add({ item, at: now - i }, item.id));
      if (plan.looks.length) notes.put([...plan.looks, ...local.looks], "saved-looks");
      if (plan.fit) notes.add(plan.fit, "fit");
    };
  });
}

export function Transfer({ stale, onConflict }: { stale: boolean; onConflict: (error: FitConflict) => void }) {
  const { ready, temporary, fit } = useMine();
  const [approval, approve] = useState<Approval>();
  const [preview, show] = useState<Preview>();
  const [message, tell] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const downloadUrl = useRef<string | null>(null);
  const revoke = () => {
    if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current);
    downloadUrl.current = null;
  };
  useLayoutEffect(() => () => { generation.current++; revoke(); }, []);

  const cancel = () => {
    generation.current++;
    revoke();
    approve(undefined);
    tell(""); show(undefined); setBusy(false);
  };

  const invalidate = (error: FitConflict) => {
    cancel();
    onConflict(error);
    tell("My fit changed. Reload my fit and choose again before including measurements.");
  };

  useLayoutEffect(() => {
    if (!approval || (!stale && approval.fit === fit)) return;
    cancel();
    tell(stale ? "Reload my fit before including measurements." : "My fit changed. Choose again to include it.");
  }, [stale, fit, approval]);

  // Clearing and re-entering the same numbers still invalidates an earlier choice.
  useEffect(() => {
    if (!approval || stale || busy) return;
    const id = generation.current;
    const check = () => {
      if (!document.hidden) void reviewedFit(approval.fit, approval.stamp, null).catch(() => {
        if (generation.current === id) invalidate(new FitConflict());
      });
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [approval, stale, busy]);

  const include = async (checked: boolean) => {
    cancel();
    if (!checked || !fit || stale) return;
    const id = generation.current;
    approve({ fit });
    setBusy(true);
    try {
      await withFit(fit, async stamp => {
        if (id === generation.current) approve({ fit, stamp });
      });
    } catch {
      if (id === generation.current) invalidate(new FitConflict());
    } finally {
      if (id === generation.current) setBusy(false);
    }
  };

  const prepare = async (file?: File) => {
    const id = ++generation.current;
    show(undefined); tell(""); setBusy(true);
    try {
      if (file && file.size > MAX_BYTES) { tell("Choose a Vesta file under 5 MB."); return; }
      if (file) approve(undefined);
      const text = file && await file.text();
      if (id !== generation.current) return;
      const source = text === undefined ? undefined : readTransfer(text);
      const local = await snapshot({ approval: file ? undefined : approval });
      if (id !== generation.current) return;
      if (source) {
        const data = additions(local, source);
        if (!count(data)) { tell("Nothing to add. Your existing items and settings stay as they are."); return; }
        show({ kind: "import", source, data, skipped: count(source) - count(data) });
      } else {
        const { file: data, skipped } = makeTransfer(local, !!approval);
        if (!count(data)) { tell(skipped ? "These items can’t be copied. Only store pieces with supported photos and complete looks can travel." :
          "Save a store piece or choose to include your fit settings first."); return; }
        const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
        if (blob.size > MAX_BYTES) { tell("This collection is too large for a 5 MB file."); return; }
        show({ kind: "export", data, skipped });
      }
    } catch (error) {
      if (id !== generation.current) return;
      if (error instanceof FitConflict) invalidate(error);
      else tell(file ? "This file couldn’t be read. Choose a backup made in Vesta." : "Couldn’t prepare the file. Try again.");
    } finally {
      if (id === generation.current) setBusy(false);
    }
  };
  const download = async () => {
    if (busy || preview?.kind !== "export") return;
    const id = generation.current;
    setBusy(true);
    try {
      // No usable file URL until this explicit tap. An old preview can outlive
      // a reset, a profile update or the removal of a piece in a different tab.
      await snapshot({ approval, issue: local => {
        if (generation.current !== id || forgotten) return;
        const fresh = makeTransfer(local, !!approval);
        if (JSON.stringify(fresh.file) !== JSON.stringify(preview.data)) throw Error(changed);
        const link = document.createElement("a");
        link.download = `Vesta-${new Date().toISOString().slice(0, 10)}.json`;
        revoke();
        const url = URL.createObjectURL(new Blob([JSON.stringify(fresh.file)], { type: "application/json" }));
        downloadUrl.current = link.href = url;
        try { link.click(); }
        finally { setTimeout(() => { if (downloadUrl.current === url) revoke(); }, 1000); }
      } });
    } catch (error) {
      if (generation.current !== id) return;
      if (error instanceof FitConflict) invalidate(error);
      else { cancel(); tell(changed); }
    } finally {
      if (generation.current === id) setBusy(false);
    }
  };

  const add = async () => {
    if (busy || preview?.kind !== "import") return;
    setBusy(true);
    try {
      await snapshot({ apply: preview });
    } catch (error) {
      show(undefined); setBusy(false);
      tell(error instanceof Error && error.message === changed ? changed : "Nothing was added. Check the space on this phone and try again.");
      return;
    }
    // Reopen the app after commit so Saved and My fit use the imported records.
    location.assign("/saved");
  };

  return (
    <details className="transfer" onToggle={e => {
      // Closing discards preparation. An approved import must finish atomically.
      if (e.currentTarget.open || (busy && preview?.kind === "import")) return;
      cancel();
    }}>
      <summary>{ANDROID_APP ? "Import a backup" : "Move to another phone"}</summary>
      <p>{ANDROID_APP ? "In your original browser, open My fit and choose Move to another phone. Download your backup there, then choose it here." : "Download a copy of Saved and your outfits. On your new phone, come back here and choose the file."}</p>
      <p className="quiet small-print">Chats, your photos and Closet stay here. Anyone with the file can read it. Keep it private and only open your own copy.</p>
      {!ready || temporary ? <p role="status">{temporary ? "Allow storage in this browser to move your things." : "Opening your saved pieces…"}</p> :
        !preview && <>
          {!ANDROID_APP && fit && <label className="keep"><input type="checkbox" checked={!!approval && !stale} disabled={busy || stale}
            onChange={e => void include(e.target.checked)} />Include my measurements and fit preferences</label>}
          <div className="actions">
            {!ANDROID_APP && <button type="button" className="button" disabled={busy} onClick={() => void prepare()}>Prepare a copy</button>}
            <button type="button" className="button" disabled={busy} onClick={() => input.current?.click()}>Choose a backup</button>
            <input ref={input} hidden type="file" accept=".json,application/json" onChange={e => {
              const file = e.target.files?.[0]; e.target.value = "";
              if (file) void prepare(file);
            }} />
          </div>
        </>}
      {preview && <section aria-label="Review your backup" className="transfer-check">
        <h3>{preview.kind === "export" ? "In your copy" : "To add on this phone"}</h3>
        <p role="status">{preview.data.saved.length} saved {preview.data.saved.length === 1 ? "piece" : "pieces"}, {preview.data.looks.length} {preview.data.looks.length === 1 ? "outfit" : "outfits"}{preview.data.fit && ", plus fit settings and any measurements"}</p>
        {preview.data.saved.length + preview.data.looks.length > 0 &&
          <ul>{preview.data.looks.map(l => <li key={l.id}>{l.name}</li>)}
            {preview.data.saved.map(s => <li key={s.id}>{offerName(s)} · {new URL(s.url!).hostname}</li>)}</ul>}
        {preview.skipped > 0 && <p>{preview.skipped} skipped. {preview.kind === "export" ?
          "Only supported store items and complete outfits are included." : "Existing pieces, outfits and fit settings stay unchanged."}</p>}
        <div className="actions">
          {preview.kind === "export" ?
            <button type="button" className="button main" disabled={busy} onClick={() => void download()}>Download copy</button> :
            <button type="button" className="button main" disabled={busy} onClick={() => void add()}>Add and open Saved</button>}
          <button type="button" className="link" disabled={busy} onClick={cancel}>{preview.kind === "export" ? "Done" : "Cancel"}</button>
        </div>
      </section>}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
