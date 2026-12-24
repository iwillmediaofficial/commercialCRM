import { useEffect } from "react";
import { Link, isRouteErrorResponse, useRouteError } from "react-router";
import { reportError } from "../lib/errors";

// The browser may have kept a broken copy of the missing file (the app page
// served in its place during an update). Fetch it again from the server so the
// cache holds the real file, then reload.
async function reloadFresh(detail: string) {
  const urls = new Set<string>();
  const failed = detail.match(/https?:\/\/\S+?\.js/)?.[0];
  if (failed) urls.add(failed);
  // Files it depends on may have been kept broken too.
  for (const e of performance.getEntriesByType("resource")) {
    if (/\/assets\/[^/]+\.js$/.test(e.name) && e.name.startsWith(location.origin)) urls.add(e.name);
  }
  await Promise.allSettled([...urls].map((u) => fetch(u, { cache: "reload" })));
  window.location.reload();
}

// Shown instead of a blank crash page when a screen fails.
export default function RouteError() {
  const error = useRouteError();
  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : String(error);
  const isUpdate = /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(detail);
  useEffect(() => {
    // After a new deploy, an open tab may ask for page files that no longer
    // exist. Reload once to pick up the new version instead of showing an error.
    if (isUpdate) {
      try {
        // Once every 15 seconds at most, so a broken build can't loop, but a
        // second try (for example while an update is still going live) still happens.
        const last = Number(sessionStorage.getItem("reloaded-for-update")) || 0;
        if (Date.now() - last > 15_000) {
          sessionStorage.setItem("reloaded-for-update", String(Date.now()));
          reloadFresh(detail);
          return;
        }
      } catch {
        /* storage blocked: fall through and show the error */
      }
    }
    // A missing page (404) isn't a crash; report everything else.
    if (isRouteErrorResponse(error) && error.status === 404) return;
    reportError(error);
  }, [error, detail, isUpdate]);
  if (isUpdate) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="max-w-md space-y-3 rounded-lg bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
          <h1 className="text-lg font-semibold">IWILLCRM has been updated</h1>
          <p className="text-sm text-slate-600">Reload the page to get the latest version. Your data is safe.</p>
          <button
            type="button"
            onClick={() => reloadFresh(detail)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="max-w-md space-y-3 rounded-lg bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
        <h1 className="text-lg font-semibold">Something went wrong on this page</h1>
        <p className="text-sm text-slate-600">Your data is safe. Go back and try again; if it keeps happening, send this message to support:</p>
        <pre className="whitespace-pre-wrap rounded bg-slate-100 p-2 text-left text-xs text-slate-700">{detail}</pre>
        <Link className="text-sm text-brand-600" to="/">Back to start</Link>
      </div>
    </div>
  );
}
