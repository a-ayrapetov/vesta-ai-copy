import { useRef, type ReactNode } from "react";
import { Icon } from "./icons";

/**
 * A photo from this phone. An iPhone and a computer ask by themselves where it should come from. Chrome on Android 14 and
 * later does not: "image/*" alone opens a small picker without the camera and without folders. So there the question is ours.
 * A second, made-up kind of file is what makes Android open its real file browser.
 */
const ANDROID = /Android/.test(navigator.userAgent);
const WAYS = [
  { label: "Photos on this phone", icon: "photo", accept: "image/*" },
  { label: "Files and folders", icon: "folder", accept: "image/*,application/octet-stream" },
  { label: "Take a photo now", icon: "camera", accept: "image/*", capture: "environment" },
] as const;

interface Props { className: string; children: ReactNode; onFiles: (files: File[]) => void; title?: string; multiple?: boolean; disabled?: boolean; privacy?: string }

export function PhotoButton({ className, children, onFiles, title, multiple, disabled, privacy = "Your photo is used once, for this answer, and never stored on a server." }: Props) {
  const sheet = useRef<HTMLDialogElement>(null);
  const input = (accept: string, capture?: "environment") => (
    <input type="file" accept={accept} capture={capture} multiple={multiple && !capture} className="unseen" disabled={disabled}
      onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; sheet.current?.close(); if (files.length) onFiles(files); }} />
  );
  if (!ANDROID) return <label className={className} title={title} aria-disabled={disabled}>{children}{input("image/*")}</label>;
  return (
    <>
      <button type="button" className={className} title={title} disabled={disabled} onClick={() => sheet.current!.showModal()}>{children}</button>
      <dialog ref={sheet} className="sheet narrow" aria-label="Where is the photo?" onClick={(e) => e.target === sheet.current && sheet.current!.close()}>
        <div className="sheet-in ways">
          <button type="button" className="round sheet-close" aria-label="Close" onClick={() => sheet.current!.close()}><Icon name="close" /></button>
          <h2>Where is the photo?</h2>
          {WAYS.map((w) => <label key={w.label} className="button"><Icon name={w.icon} />{w.label}{input(w.accept, "capture" in w ? w.capture : undefined)}</label>)}
          <p className="quiet small-print">{privacy}</p>
        </div>
      </dialog>
    </>
  );
}
