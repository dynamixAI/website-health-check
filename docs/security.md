# Security

The tool fetches addresses typed by strangers. The main risk is someone using it to reach things they shouldn't (SSRF), or to attack other websites. These are the layers that stop that.

## Address rules (`url-guard.js`)

- only `http` and `https`
- only ports 80 and 443
- no usernames or passwords in the address
- no IP addresses of any kind, including decimal (`2130706433`), hex, octal and IPv6
- no reserved names like `localhost`, `.internal`, `.local`, `.test`, `.onion`
- no spaces, control characters or backslashes
- only the homepage is checked, whatever path was typed

## DNS checks (`dns.js`, `ip.js`)

Before each connection the host is looked up over DNS-over-HTTPS. If **any** address is private, reserved, loopback, link-local, multicast, NAT64, 6to4 or Teredo, the check stops. One public address and one private one is still refused.

## Redirects (`safe-fetch.js`)

Redirects are never followed automatically. Each one is checked against the same address and DNS rules before it's followed. At most 5 are allowed. This blocks the trick of a public site redirecting to `169.254.169.254`.

## Follow-up requests

After the homepage loads, three small requests run side by side: the www (or non-www) version, the plain `http://` version and `robots.txt`. Each goes through the same address rules, DNS checks and redirect checks as the homepage, with a 5 second limit and a small size cap. The http request never follows its redirect; we only need to see where it points.

Cloudflare allows 50 outside requests per check on the free plan. The worst case is 44: the human check, DNS, the registry lookup, email records, a homepage with 5 redirects, and every follow-up request redirecting as far as it's allowed. A test fails if this ever goes over 44. When the address typed fails and we try the www (or non-www) version instead, that version gets at most 2 redirects, and the www follow-up isn't repeated; a second test keeps that path under 44 too (it's 43).

## The browser (`render.js`)

Some homepages are opened in Cloudflare's browser (Browser Run) so content built by JavaScript can be read. Cloudflare warns against turning this into an open rendering service, so:

- it only runs after every guard above has passed, and only on the homepage address our own fetch ended up at, which has already passed the address, DNS and redirect checks
- it only runs for pages that need it (see [checks.md](checks.md#pages-built-by-javascript)); most sites never touch it
- images, video, fonts and stylesheets are blocked, so it only loads the page and its scripts
- the browser runs on Cloudflare's network, not ours, so it can't reach anything private of ours
- what it returns is only read for facts, cut to 1MB, and never sent back to the visitor
- any failure, slowness or empty answer means "couldn't read", never a finding

The browser makes its own requests for the page's scripts, which don't count towards the 50 outside requests per check.

## Limits

| Limit | Value |
| --- | --- |
| request body | 4KB |
| typed address | 273 characters |
| page fetched | 1MB, HTML and text only |
| time per fetch | 8 seconds |
| whole check | 25 seconds |
| browser | at most 12 seconds, one page, only when needed |
| checks per visitor | 5 a minute |
| checks per target website | 10 a minute |
| follow-up requests | 5 seconds each; www up to 2 redirects, robots.txt 1, http none |
| robots.txt read | 50KB, first 1000 lines |

## Parsing hostile pages (`html-facts.js`)

The free Workers plan gives 10ms of CPU per request. A page built to trigger slow regular expressions could push past that. So the parser:

- only uses patterns that can't backtrack (`[^<>]` with fixed upper limits)
- removes `<script>` and `<style>` with `indexOf`, not regex
- only looks at the first 120KB and last 60KB of the page
- finds emails by looking around `@` signs, not by scanning the whole text

The tests include hostile pages and fail if any takes more than 50ms.

## What the visitor gets back

Only the report: short strings written by us, plus the page title and a few facts, all limited in length. The page HTML, response headers and cookies are never sent back. The front end inserts everything with `textContent`, never `innerHTML`.

## Stopping abuse

- Cloudflare Turnstile checks every request is from a person
- two rate limiters: one per visitor IP, one per target website
- the tool identifies itself honestly with its user agent and a link to the about page
- the API refuses calls from other websites (origin check)

## Failing closed

If the Turnstile secret or the rate limiters are missing in production, the API refuses to run (503 or 429) rather than running without protection.

## Headers

- static pages: strict CSP, HSTS, `nosniff`, `X-Frame-Options: DENY`, Permissions-Policy, COOP (`public/_headers`)
- API: `default-src 'none'`, `no-store`, `nosniff`, `no-referrer`, CORP same-origin (`src/lib/http.js`)

## Errors

Internal errors return a plain "something went wrong". Only the error type is logged, never the address checked or the message.

## Known limit: DNS rebinding

We check DNS, then the Worker connects. In theory a host could answer our DNS check with a public address and the Worker's own lookup with a private one. The risk is low because Cloudflare Workers can't reach private networks or Cloudflare's own internal services, and the address rules and redirect checks still apply. This is noted so nobody assumes the DNS check alone is the defence.

## Data and privacy

- nothing is stored: no database, no cookies, no analytics
- Cloudflare keeps short request logs for operating the service
- no visitor emails are collected
