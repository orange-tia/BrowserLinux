// The upstream page's bootstrap (unkernel web/index.html), trimmed to what
// does not depend on its splash markup: window.KW before any module runs,
// the theme for first paint, error reporting, and the watchdog. Served as a
// file so the app's content security policy allows it.
(() => {
  const KW = (window.KW = { t0: Date.now(), errors: [], ui: null, started: false });
  const root = document.documentElement;
  try {
    const p = localStorage.getItem("kw.theme");
    const theme = p === "light" || (p !== "dark" && matchMedia("(prefers-color-scheme: light)").matches) ? "light" : "dark";
    root.setAttribute("data-theme", theme);
    document.querySelector('meta[name="theme-color"]').setAttribute("content", theme === "light" ? "#ffffff" : "#000000");
    document.querySelector('meta[name="color-scheme"]').setAttribute("content", theme);
    const d = new URLSearchParams(location.search).get("desktop") || localStorage.getItem("kw.desktop-theme") || "kde";
    if (/^[a-z0-9-]+$/.test(d)) root.setAttribute("data-desktop", d);
    const t = localStorage.getItem("kw.termtheme");
    root.setAttribute("data-term-theme", t === "light" || t === "dark" ? t : theme);
    root.setAttribute("data-term-glass", localStorage.getItem("kw.termglass") === "off" ? "off" : "on");
  } catch {}
  KW.early = () => {};
  KW.report = (kind, message, detail, fatal) => {
    const e = { t: Date.now() - KW.t0, kind, message: String(message), detail: detail ? String(detail) : "", fatal: !!fatal };
    KW.errors.push(e);
    try { if (KW.ui) KW.ui.onError(e); } catch { console.error(`[${kind}]`, message, detail); }
    return e;
  };
  addEventListener("error", (ev) => {
    const t = ev.target;
    if (t && t !== window && t.tagName) {
      KW.report("resource", "Failed to load " + (t.src || t.href || ""), "<" + t.tagName.toLowerCase() + "> load error", t.tagName === "SCRIPT");
      return;
    }
    if (!ev.error && /^ResizeObserver loop/.test(ev.message || "")) return;
    KW.report("exception", ev.message || "Script error", ev.error?.stack || "", !KW.started);
  }, true);
  addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    KW.report("rejection", "Unhandled promise rejection: " + (r?.message ?? String(r)), r?.stack ?? "", !KW.started);
  });
  setTimeout(() => {
    if (!KW.ui) KW.report("watchdog", "The page script did not run", "Check the app logs.", true);
  }, 8000);
})();
