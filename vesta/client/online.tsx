import { useEffect, useState } from "react";

/** Is there a connection, as far as the phone knows? In a tunnel it can say yes and be wrong; requests give up by themselves. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const look = () => setOnline(navigator.onLine);
    addEventListener("online", look);
    addEventListener("offline", look);
    return () => { removeEventListener("online", look); removeEventListener("offline", look); };
  }, []);
  return online;
}

export function OfflineNote() {
  return useOnline() ? null : <p className="offline" role="status"><strong>Offline.</strong> Stylist questions wait until you're back. Store search needs a connection.</p>;
}
