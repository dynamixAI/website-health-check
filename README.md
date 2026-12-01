# Website Health Check

A free tool from [DynamixAI](https://dynamixai.co.uk) that checks a small business website and explains, in simple terms, what is costing it customers.

Type in a web address and you get a short report in three groups:

- **Costing you customers now**: the domain has lapsed, browsers show a security warning, the site is down, the www version is broken, Google is blocked, emails will bounce, or it sends visitors somewhere else
- **Fix soon**: a number customers can't tap, no way to get in touch, a broken padlock, an old WordPress, no privacy policy, a free email address, an old copyright year, a page that doesn't fit phones
- **Nice to have**: no address for local search, no picture when shared, images without descriptions, a missing page title or description, a slow page, email security records

Every problem comes with a one-line fix.

Live at **https://check.dynamixai.co.uk**

## How it works

It runs as a single Cloudflare Worker. The page is plain HTML, CSS and JavaScript with no framework and no tracking. The Worker:

1. Checks the address is a real public website (not an internal or private address)
2. Looks up the domain's expiry date and email records
3. Fetches the homepage once, following redirects carefully
4. Checks the www and http versions of the address and robots.txt
5. Works out how the homepage was built and, for pages built by JavaScript, opens it in Cloudflare's browser to see what visitors see
6. Reads a few facts from the page and turns them into a report

It never sends the website's HTML back to the visitor, and it keeps nothing. See [docs/architecture.md](docs/architecture.md).

## Project layout

```
public/          the page visitors see (HTML, CSS, JS, security headers)
src/index.js     routes requests
src/api/         the /api/check endpoint and its guards
src/lib/         small single-purpose modules (address checks, DNS, fetching, parsing, wording)
test/            tests for every module, using a fake network
docs/            architecture, checks, security, deployment, decisions
```

## Running it locally

You need Node 20 or newer.

```bash
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

Open http://localhost:8787. In development the human check and rate limits are relaxed so you can test freely.

## Tests

```bash
npm test
```

The tests never touch real websites. A fake network stands in for DNS, domain lookups and websites, so the tests are fast and the same every time. They cover:

- every way of sneaking in a private address (decimal, hex and octal IPs, IPv6, redirects, DNS tricks)
- hostile pages built to slow the parser down
- every guard on the API (wrong method, other websites, big bodies, rate limits, failed human checks)
- the wording of every finding

## Deploying

See [docs/deploy.md](docs/deploy.md). In short:

```bash
npx wrangler secret put TURNSTILE_SECRET
npm run deploy
```

`npm run deploy` runs the tests first and stops if any fail.

## Security

Security matters here because the tool fetches addresses chosen by strangers. The main defences are summarised in [docs/security.md](docs/security.md). To report a problem, see [SECURITY.md](SECURITY.md).

## Licence

MIT. See [LICENSE](LICENSE).
