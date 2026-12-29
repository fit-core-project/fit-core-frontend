// No precache or runtime storage. Only top-level app navigations get an offline fallback.
// Leave token-bearing OAuth returns, API calls, and Next.js router requests to the browser.
self.addEventListener("fetch", (event) => {
    const request = event.request
    if (request.mode !== "navigate" || request.method !== "GET") return
    const url = new URL(request.url)
    if (url.origin !== self.location.origin || /^\/(oauth2|api)(\/|$)/.test(url.pathname)) return

    event.respondWith(
        fetch(request, { cache: "no-store" }).catch(() => new Response(
            `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
            <title>연결 확인 · Fit Core</title>
            <style>body{margin:15vh auto;padding:24px;max-width:420px;color:#101a30;font:16px/1.6 system-ui,sans-serif}b,a{color:#264fe4}a{display:inline-block;padding:14px 0}</style>
            <b>FIT CORE</b><h1>인터넷 연결을 확인해 주세요</h1><p>연결된 뒤 다시 열어 주세요. 저장하지 않은 내용은 남아 있지 않을 수 있으니, 기록이 있는지 꼭 확인해 주세요.</p><a href="/">홈 다시 열기</a></html>`,
            { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
        ))
    )
})
