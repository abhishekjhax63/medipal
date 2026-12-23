import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "@/App";
import "@/index.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root container #root was not found in index.html");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// PWA installability and an offline shell (spec §9, §14). Registered only in a
// production build so local development never serves a stale cached bundle. A
// failed registration is non-fatal — the app works without offline support.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* Non-fatal: MEDIPAL still runs, just without offline caching. */
    });
  });
}
