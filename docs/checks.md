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
| `free-address` | soon | the site is on a builder's free address, such as `name.square.site` (domain expiry and email checks are skipped, because that domain isn't the owner's) |
| `holding-page` | urgent | "coming soon", "parked", "domain for sale" and similar |
| `noindex` | urgent | the page tells Google not to list it |
| `no-tap-to-call` | soon | no `tel:` link |
| `no-contact` | soon | no form, email or phone link |
| `free-email` | soon | a Gmail, Hotmail or similar address is shown |
| `old-copyright` | soon | copyright year is older than last year |
| `not-mobile` | soon | no viewport tag, so phones show a shrunken page |
| `needs-javascript` | nice | the homepage is almost empty before JavaScript runs, so contact checks are skipped rather than guessed |
| `no-title` | nice | no page title |
| `no-description` | nice | no meta description |
| `slow` | nice | the homepage took over 3 seconds |
| `email-security` | nice | the domain takes email but has no SPF or DMARC |

## What we don't check

- pages other than the homepage
- anything that needs JavaScript to appear (some Wix, Square and Squarespace content). When a page is nearly empty without JavaScript, the report says so instead of claiming the contact details are missing
- search rankings or reviews

These limits are explained on the about page.
