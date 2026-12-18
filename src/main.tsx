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
