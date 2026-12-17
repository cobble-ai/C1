# P9 research: hosted HTTPS editor -> local companion at 127.0.0.1

Researched 2026-12-18. Not tested in real browsers; sources were read through a fetch tool that summarises pages. "UNCONFIRMED" marks anything not verified.

## Short answer

- Chrome: yes, behind a one-time permission prompt, for fetch and WebSocket. The page must be HTTPS.
- Firefox: likely yes. Gated by a prompt being rolled out (default-on from 151 per Mozilla). Localhost mixed-content handling is UNCONFIRMED from current docs.
- Safari (macOS): UNCONFIRMED and risky. Loopback is still not treated as potentially trustworthy, so expect mixed-content blocks for fetch and ws.

## Chrome

- Local Network Access (LNA) replaces Private Network Access (PNA). It gates access on a permission instead of preflights. Source: WICG spec, Draft CG Report, 7 Aug 2026, https://wicg.github.io/local-network-access/
- Version: opt-in testing from Chrome 138 (flag `local-network-access-check`). A note on the blog says the prompt launches in Chrome 142. A blink-dev Intent to Ship names 141 (unresolved discrepancy). Source: https://developer.chrome.com/blog/local-network-access (published 2025-06-09, with updates). Intent to Ship: https://groups.google.com/a/chromium.org/g/blink-dev/c/cwu_RUmBpzY/m/JWenvGViCAAJ (date not read). By Dec 2026, treat the prompt as shipped.
- Coverage: fetch, subresources and subframe navigation first. The blog (June 2025) listed WebSocket as not yet gated. The current guide says WebSocket is gated. Sources: blog above, and the blink-dev thread "Ready for Developer Testing: Local network access restrictions for WebSockets" https://groups.google.com/a/chromium.org/g/blink-dev/c/4gx2y5jPGbU (date not read). The guide is https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access (no date on page). The guide's wording on shipping version for WebSocket is UNCONFIRMED.
- Permissions are now split. `loopback-network` covers 127.0.0.0/8, ::1 and localhost. `local-network` covers private LAN addresses. `local-network-access` is the old combined name, kept as an alias in the spec. The Chrome guide says not to query the legacy name via `navigator.permissions.query()` because older Chrome crashes. Query `loopback-network`, and treat an unknown name as `prompt`.
- Rule: a public origin reaching loopback needs `loopback-network`. The check applies only when going from a less private to a more private address space.
- `targetAddressSpace`: `fetch(url, { targetAddressSpace: 'loopback' })`, or `'local'` for LAN. It exempts an http URL from mixed-content blocking once permission is granted. If the resolved IP is not in that space, the request fails with TypeError. The WICG spec text I read only described `public` and `local`; `loopback` comes from the Chrome guide.
- WebSocket: the constructor has no options. Passing `{ targetAddressSpace }` as the second argument throws SyntaxError. `ws://` from an HTTPS page is exempt from mixed content when the host is an IP literal, `localhost` or `.local`, and is still gated by the prompt. So use `ws://127.0.0.1:<port>`.
- Permissions-Policy: `local-network` and `loopback-network` (not `local-network-access`), default allowlist `'self'`. For a cross-origin iframe, the embedding page sets `allow="local-network; loopback-network"` on the iframe. It also sends a matching header such as `loopback-network=(self "https://frame.example")`. Delegation is by the top-level document.
- PNA preflight: the Chrome guide calls `Access-Control-Request-Private-Network` and `Access-Control-Allow-Private-Network` deprecated and never enforced as blocking. Sending `Access-Control-Allow-Private-Network: true` is harmless. Do not build new code around it. The earlier blog said PNA was put on hold.
- Other: the page must be a secure context, or permission is auto-denied. Trigger the first request from a user gesture, not from a service worker or shared worker. Enterprise policy can pre-grant sites (planned per the blog; exact policy name UNCONFIRMED).
- Headless or automation: UNCONFIRMED.

## Firefox

- Mozilla support article "Control personal device and local network permissions in Firefox" https://support.mozilla.org/en-US/kb/control-personal-device-local-network-permissions-firefox (page failed to load directly; details came from search snippets, no date).
- Two permissions: "Device apps and services" (apps on this computer, which includes localhost) and "Local network devices". Prompt appears near the address bar.
- Rollout, per snippets: Firefox 149 enables it for Enhanced Tracking Protection Strict. Mozilla says a gradual rollout to all users begins with Firefox 151, default on. By Dec 2026 assume it is on or being rolled out. Exact current status is UNCONFIRMED.
- about:config: `network.lna.enabled`, `network.lna.skip-domains` (from Firefox 147 per a Bugzilla item, https://bugzilla.mozilla.org/show_bug.cgi?id=2011186). Enterprise policy page: https://firefox-admin-docs.mozilla.org/reference/policies/localnetworkaccess/ (policy keys EnablePrompting and SkipDomains).
- Mixed content: a WebKit bug (173161) says Firefox 55 fixed ws://localhost from https pages. Other search snippets say Firefox does not upgrade insecure requests to trustworthy localhost. Both are second-hand. Treat http and ws to 127.0.0.1 as allowed, but UNCONFIRMED against current Firefox.
- Whether the prompt covers fetch and WebSocket both: UNCONFIRMED. The console shows messages for blocked requests per Mozilla.

## Safari / WebKit

- Safari 17.5 allowed http://127.0.0.1 subresources from HTTPS pages. Safari 18 beta regressed this. Source: https://bugs.webkit.org/show_bug.cgi?id=279249 (filed 2024-09-06, last modified 2025-06-06).
- The `<img>` case was fixed in March 2025 (commit 291988, 2025-03-11, also on safari-7621 branch 2025-03-18).
- Bugs 171934 and 218623 (treat loopback as potentially trustworthy, per spec) are NOT fixed as of 2025-03-24 comment. https://bugs.webkit.org/show_bug.cgi?id=171934
- Bug 173161: Safari rejects ws:// and requests to localhost from https pages. https://bugs.webkit.org/show_bug.cgi?id=173161 (closed as duplicate of 171934; date not read).
- Bug 250776: Safari may upgrade localhost to https, which breaks local daemons. https://bugs.webkit.org/show_bug.cgi?id=250776 (status and date not read).
- June 2025: privacy researchers (Gunes Acar and others) raised concerns in 279249 about letting web content hit local ports.
- Exact behaviour today for fetch and ws on current macOS Safari (26.x): UNCONFIRMED. I found no WebKit blog post or release note announcing LNA or a permission prompt. Assume fetch and ws from https to http://127.0.0.1 are blocked as mixed content. Test on a real Mac before promising anything.
- `wss://` to 127.0.0.1 would need a certificate the browser trusts for the IP or localhost. Not researched.

## Companion server must send

- Standard CORS. For fetch with `Authorization`, the browser sends an OPTIONS preflight. Answer it with `Access-Control-Allow-Origin: https://app.cobble.example` (exact origin, never `*`, since the header is not allowed with `*`), `Access-Control-Allow-Headers: authorization, content-type`, `Access-Control-Allow-Methods`, and optionally `Access-Control-Max-Age` and `Vary: Origin`. Standard CORS behaviour, not from a new source.
- Chrome's LNA prompt happens before or around the request, not inside the preflight. Optionally also send `Access-Control-Allow-Private-Network: true` on preflights for older Chrome. Harmless.
- Origin checks: WebSocket has no CORS. Check the `Origin` header on the upgrade against an allowlist. Check Origin and Host on HTTP too, to resist DNS rebinding. Keep the pairing token. Cobble's existing token rule (commit 3d2907c6) already requires it.
- Never reflect an arbitrary Origin.

## Recommendation for Cobble

1. Keep local-editor as the supported default. It works in every browser with no prompt, and Safari is the weak point.
2. Offer hosted editor as an opt-in path for Chrome (and Firefox once verified). Use `fetch(url, { targetAddressSpace: 'loopback', headers })`, `new WebSocket('ws://127.0.0.1:<port>')`, and a pairing token. Do not rely on mixed-content exemptions without it.
3. Do not offer the hosted editor on Safari unless a real-Mac test passes. Show "Open the local editor" there.
4. Do not embed the editor in a cross-origin iframe, so no delegation is needed. If you must, use the iframe `allow` attribute plus header above.

User-visible steps:

- Chrome: open app.cobble.example, press "Connect to Cobble on this computer", click Allow on "Look for and connect to any device on your local network" style prompt (exact wording UNCONFIRMED). Remembered per site. Revoke in Site settings.
- Firefox: same click, Allow on the address-bar prompt for "Device apps and services". Revoke in Settings, Permissions. If never prompted on older builds, the request just works.
- Safari: no prompt expected. If blocked, the page shows "Open the local editor at http://localhost:<port>". UNCONFIRMED.

Next step: write a 20-line test page (fetch with Authorization, plus ws) and run it on Chrome stable, Firefox stable and Safari on macOS to settle the UNCONFIRMED items.
