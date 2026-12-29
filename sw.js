// Keep navigation network-first. Never store account pages, tokens or PDFs.
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET" ||
      !request.url.startsWith(self.registration.scope)) return;

  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
    <html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Offline | NotePilot</title>
    <style>
      @font-face { font-family: Poppins; src: url("./assets/fonts/Poppins-Regular.ttf"); font-display: swap; }
      :root { color-scheme: light dark; font: 17px/1.5 Poppins, system-ui, sans-serif; }
      body { min-height: 100vh; margin: 0; display: grid; place-items: center; }
      main { max-width: 26rem; padding: 2rem; }
      h1 { letter-spacing: -.04em; }
      a { display: inline-block; padding: .7rem 1.3rem; border-radius: 2rem;
          background: #0088FF; color: #000; text-decoration: none; }
    </style></head>
    <body><main><strong>NotePilot</strong><h1>You're offline</h1>
      <p>Reconnect to the internet to open the library and your notes.</p>
      <a href="">Try again</a>
    </main></body></html>`, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  })));
});
