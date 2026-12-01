"use client";
import { useEffect, useState } from "react";
export function Runtime() {
  const [offline, setOffline] = useState(false),
    [update, setUpdate] = useState<ServiceWorker>(),
    [syncError, setSyncError] = useState(false);
  useEffect(() => {
    function network() {
      setOffline(!navigator.onLine);
      if (navigator.onLine)
        import("./offline")
          .then((m) => m.syncPacks())
          .then(() => setSyncError(false))
          .catch(() => setSyncError(true));
    }
    network();
    addEventListener("online", network);
    addEventListener("offline", network);
    if ("serviceWorker" in navigator)
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => {
          if (reg.waiting) setUpdate(reg.waiting);
          reg.addEventListener("updatefound", () => {
            const w = reg.installing;
            w?.addEventListener("statechange", () => {
              if (w.state === "installed" && navigator.serviceWorker.controller)
                setUpdate(w);
            });
          });
        })
        .catch(() => {});
    return () => {
      removeEventListener("online", network);
      removeEventListener("offline", network);
    };
  }, []);
  return (
    <>
      {offline && (
        <div className="network">
          Offline · <a href="/offline.html">Open saved practice</a>
        </div>
      )}
      {syncError && !offline && (
        <div className="network">
          Practice responses are waiting to sync. Reopen after signing in or
          ending your exam.
        </div>
      )}
      {update && (
        <button
          className="network"
          onClick={() => {
            navigator.serviceWorker.addEventListener(
              "controllerchange",
              () => location.reload(),
              { once: true },
            );
            update.postMessage("activate");
          }}
        >
          Application update ready · Reload
        </button>
      )}
    </>
  );
}
