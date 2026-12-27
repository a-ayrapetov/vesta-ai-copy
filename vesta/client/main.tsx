import { visitorScope } from "./workspace";
import "@fontsource-variable/sofia-sans";
import "@fontsource-variable/sofia-sans-extra-condensed";
import "./style.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);

// The app without a connection. Not while developing: it would keep showing yesterday's files
if (!visitorScope && "serviceWorker" in navigator && import.meta.env.PROD) addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch((e) => console.error("Offline use is off:", e)));
