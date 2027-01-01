import { useState } from "react";
import { ANDROID_APP } from "./api";

// Android's embedded browser has a single window. Never navigate away from a pending photo.
export function PhotoPrivacy({ short = false }: { short?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!ANDROID_APP) return <a tabIndex={0} href="/privacy" target="_blank" rel="noopener noreferrer">
    {short ? "Privacy" : "Photos and privacy (new tab)"}
  </a>;
  return <>
    <button className="link" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {short ? "Privacy" : "Photos and privacy"}
    </button>
    {open && <span> Only use a photo you have permission to share. Vesta uses Cloudflare AI to process the image you confirm. Choosing Pruna AI also allows Pruna to process that photo. Providers may retain copies for up to 30 days. Stores may get a clothing description. They never get your photo. Cancel if the preview includes someone else.</span>}
  </>;
}
