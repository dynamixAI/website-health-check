# Architecture

## One Worker, two jobs

A single Cloudflare Worker serves the static page from `public/` and answers `/api/*`. `wrangler.toml` sets `run_worker_first = ["/api/*"]`, so only API calls run code. Every other request is served straight from Cloudflare's static assets.

```
browser ──► /            static files (public/)
        ──► /api/config  public Turnstile site key
        ──► /api/check   guards ─► checks ─► report
```

## What happens on a check

`src/api/check.js` runs the guards in this order, cheapest first, so bad requests cost almost nothing:

1. POST only
2. same-origin only
3. JSON only, body under 4KB
4. per-visitor rate limit (5 a minute)
5. Turnstile human check
6. address rules (`url-guard.js`)
7. per-website rate limit (10 a minute)

Then three lookups run at the same time:

- `dns.js` resolves the host over DNS-over-HTTPS and refuses it if any address is private
- `rdap.js` asks the domain registry when the domain expires
- `dns.js` checks for MX, SPF and DMARC records

If the host exists, `safe-fetch.js` fetches the homepage. If that fails because of the certificate or a refused connection, it tries plain `http://` once, so the report can say "your site only works without the padlock".

Once the homepage has loaded, `extraChecks` in `check.js` fetches the www version, the plain http version and `robots.txt` side by side. `robots.js` reads robots.txt.

`html-facts.js` pulls a handful of facts out of the HTML. `page-kind.js` works out whether the page is finished, an app or an empty shell, and if needed `render.js` opens it in Cloudflare's browser at the same time as the follow-up checks (see [checks.md](checks.md#pages-built-by-javascript)). `findings.js` turns facts into wording. The whole check has a 25 second limit, and the browser is given whatever is left, minus 5 seconds, up to 12 seconds.

## Modules

| File | Job |
| --- | --- |
| `ip.js` | decides if an IP address is private or reserved |
| `url-guard.js` | cleans what the visitor typed and refuses unsafe addresses |
| `dns.js` | DNS-over-HTTPS lookups |
| `safe-fetch.js` | fetches a page with redirect, time and size limits |
| `rdap.js` | domain expiry from the registry |
| `html-facts.js` | reads facts from HTML without slow patterns |
| `robots.js` | reads robots.txt and says whether Google is blocked from the whole site |
| `page-kind.js` | decides how a homepage was built, and whether it needs a browser |
| `render.js` | opens a homepage in Cloudflare's browser (Browser Run) and returns the finished HTML, or null |
| `findings.js` | turns facts into the report |
| `http.js` | JSON responses with strict headers |
| `turnstile.js` | checks the Turnstile token |

Each module takes its network functions as arguments (`fetchImpl`, `resolveImpl`), which is how the tests swap in a fake network.

## Front end

`public/app.js` builds the results with `textContent` only. Nothing from the API is ever inserted as HTML, so even a website with a malicious title can't inject script into the page.
