// Offline support. Saves the app files; never saves AI answers.
// Also adds the night-light button (torch.js) to the app page, so index.html needs no edit.
const CACHE = "jx-v11";
const FILES = ["/", "/index.html", "/jx.webmanifest", "/jx-icon-192.png", "/jx-icon-512.png", "/jx-logo.png", "/torch.js"];
const TAG = '<script src="/torch.js" defer></script>';

// Puts the torch script into the app page. If anything goes wrong, the page is sent unchanged.
async function withTorch(res, path) {
  try {
    if (path.startsWith("/admin")) return res;
    if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
    const html = await res.clone().text();
    if (html.includes("/torch.js")) return res;
    const out = html.includes("</body>") ? html.replace("</body>", TAG + "</body>") : html + TAG;
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(out, { status: res.status, statusText: res.statusText, headers });
  } catch (err) {
    return res;
  }
}

self.addEventListener("install", (e) => {
  // A missing file must never stop the update from installing
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => c.add(f).catch(() => null)))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // Pages: try the internet first so updates show up, fall back to the saved copy
  if (req.mode === "navigate") {
    const home = url.pathname === "/" || url.pathname === "/index.html";
    e.respondWith(
      fetch(req)
        .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(home ? "/" : req, copy)); return withTorch(res, url.pathname); })
        .catch(() => caches.match(home ? "/" : req).then((r) => r || caches.match("/")).then((r) => (r ? withTorch(r, url.pathname) : r)))
    );
    return;
  }
  // Other files: saved copy first, refreshed in the background
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; }).catch(() => hit);
      return hit || net;
    })
  );
});
