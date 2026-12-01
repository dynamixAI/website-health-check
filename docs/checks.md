# What gets checked

| Id | Group | When it shows |
| --- | --- | --- |
| `domain-gone` | urgent | the registry says the domain isn't registered, or DNS says it doesn't exist |
| `domain-expired` | urgent | the expiry date has passed |
| `domain-expiring` | urgent / soon | expires within 30 days (urgent) or 90 days (soon) |
| `security-warning` | urgent | the certificate is invalid, so browsers show a warning |
| `no-https` | urgent | only the `http://` version works |
| `site-error` | urgent | the homepage returns an error status (400 or above) |
| `site-down` | urgent | the site can't be reached |
| `no-address` | urgent | the domain exists but points nowhere |
| `redirect-loop` | urgent | more than 5 redirects |
| `site-unsafe` | urgent | a redirect leads to a private address |
| `sends-elsewhere` | urgent | visitors end up on a different domain |
| `www-broken` | urgent | the www version (or the version without www) gives an error, has no address or has a bad certificate. If the address typed is the broken one, we check the other version instead and report this |
| `robots-blocked` | urgent | robots.txt has `Disallow: /` for Google or everyone, with no allow rules |
| `email-bounce` | urgent | the page shows an email on the site's own domain, but the domain has no mail servers (no MX, or a null MX) |
| `free-address` | soon | the site is on a builder's free address, such as `name.square.site` (domain expiry and email checks are skipped, because that domain isn't the owner's) |
| `holding-page` | urgent | "coming soon", "parked", "domain for sale" and similar |
| `noindex` | urgent | the page tells Google not to list it |
| `no-tap-to-call` | soon | a UK phone number is written on the page but there's no `tel:` link |
| `no-phone` | soon | no phone number anywhere, and no `tel:` link |
| `phone-not-shown` | soon | the number is only in the page's hidden business details (structured data), so Google sees it but visitors don't |
| `mixed-content` | soon | images, scripts, frames or stylesheets load over `http://` on an https page |
| `old-cms` | soon | the page says it runs WordPress older than 6.4, or Drupal older than 10 |
| `no-privacy` | soon | the page has a form but no link or text mentioning a privacy policy |
| `no-https-redirect` | soon | `http://` serves the page instead of redirecting |
| `no-contact` | soon | no phone number, `tel:` link, email, form, or link to a contact, locations or find-us page |
| `free-email` | soon | a Gmail, Hotmail or similar address is shown |
| `old-copyright` | soon | copyright year is older than last year |
| `not-mobile` | soon | no viewport tag, so phones show a shrunken page |
| `hidden-from-ai` | soon | the page code has under 200 characters of text. Worded as "AI assistants can't read your homepage" when the browser shows a full page, otherwise "almost no words" |
| `phone-hidden-from-ai` | nice | the phone number only appears after JavaScript runs |
| `no-location` | nice | no UK postcode or structured address, on a .uk site or one with a UK phone number |
| `no-share-image` | nice | no `og:image` tag |
| `missing-alt` | nice | 3 or more images and more than half have no `alt` attribute |
| `no-title` | nice | no page title |
| `no-description` | nice | no meta description |
| `slow` | nice | the homepage took over 3 seconds |
| `email-security` | nice | the domain takes email but has no SPF or DMARC |

Inconclusive follow-up checks (a timeout on the www version, say) report nothing rather than a guess.

Sites that turn automated visitors away (403, 429, or a Cloudflare challenge) aren't reported as broken. We try Cloudflare's browser instead; if that's turned away too, the report says so in a note and leaves out the page checks.

Every finding carries a `from` label: "From official records" (registry and DNS), "From visiting your site" (connections, redirects, robots.txt, speed) or "From reading your homepage".

## Pages built by JavaScript

Websites are built three ways, and the page code means different things for each:

| Kind | Example | What the code shows |
| --- | --- | --- |
| finished page | static sites, WordPress, most builders | everything a visitor sees |
| app | React or Next.js sites with some content in the code | most of the page, but parts (often the footer with the phone number) are added later |
| shell | takeaway platforms, single-page apps | an empty box, filled in by JavaScript |

`page-kind.js` decides which one a homepage is, from the code alone:

- a forwarding page (meta refresh or frames) with little text: shell, because only a browser follows it
- no scripts at all: finished page, whatever else it looks like
- under 200 characters of text, or an app marker (`id="root"`, `__NEXT_DATA__`, `/_next/`, `__NUXT__`, `ng-version` and similar) with under 5 links, or a "please enable JavaScript" notice with under 15 links: shell
- an app marker otherwise: app
- anything else: finished page

A shell is always opened in Cloudflare's browser (`render.js`). An app is only opened when something would be reported missing (phone, contact, address, privacy policy), to confirm it before saying so. A finished page never is. The facts from the browser are what the report uses, and comparing them with the code gives the AI findings: AI assistants such as ChatGPT read the code without running JavaScript, while Google does run it.

If the browser is busy, out of its daily allowance or too slow, missing-detail findings are left out and the report adds a note: "We couldn't fully read your homepage, so we've left out the checks that depend on it". We'd rather say nothing than say something wrong.

## What we don't check

- pages other than the homepage (apart from robots.txt and the www and http versions of the address)
- content that only appears after a click, a cookie banner or a login
- search rankings or reviews

These limits are explained on the about page.
