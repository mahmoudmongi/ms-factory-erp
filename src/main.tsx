import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installDateInputLocale } from "./lib/dateInputLocale";
import { installGlobalErrorLogging, logAppError } from "./lib/errorLog";
import { installSearchableSelects } from "./lib/searchableSelect";
import "./styles.css";
import "./mobile-ux-overrides.css";
import "./ux-polish.css";

// The service worker caches only the public application shell and versioned assets.
// Authenticated data and Supabase requests are intentionally never cached.
// A deployment can replace hashed lazy chunks while an already-open tab still
// holds the previous module graph. Recover once by fetching the newest HTML/assets.
const CHUNK_RELOAD_KEY = "ms-factory-chunk-reload-at";
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  try {
    const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    if (Date.now() - lastReload > 20_000) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
      window.location.reload();
    }
  } catch {
    // If session storage is unavailable, leave recovery to the workspace boundary.
  }
});

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.error("MS Factory offline shell registration failed", error);
      void logAppError(error, "service-worker");
    });
  });
}

installDateInputLocale();
installGlobalErrorLogging();
installSearchableSelects();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
