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
| `www-broken` | urgent | the www version (or the version without www) gives an error, has no address or has a bad certificate |
| `robots-blocked` | urgent | robots.txt has `Disallow: /` for Google or everyone, with no allow rules |
| `email-bounce` | urgent | the page shows an email on the site's own domain, but the domain has no mail servers (no MX, or a null MX) |
| `free-address` | soon | the site is on a builder's free address, such as `name.square.site` (domain expiry and email checks are skipped, because that domain isn't the owner's) |
| `holding-page` | urgent | "coming soon", "parked", "domain for sale" and similar |
| `noindex` | urgent | the page tells Google not to list it |
| `no-tap-to-call` | soon | a UK phone number is written on the page but there's no `tel:` link |
| `no-phone` | soon | no phone number and no `tel:` link (skipped when the number is only in the page code, which means JavaScript builds the page) |
| `mixed-content` | soon | images, scripts, frames or stylesheets load over `http://` on an https page |
| `old-cms` | soon | the page says it runs WordPress older than 6.4, or Drupal older than 10 |
| `no-privacy` | soon | the page has a form but no link or text mentioning a privacy policy |
| `no-https-redirect` | soon | `http://` serves the page instead of redirecting |
| `no-contact` | soon | no phone number, `tel:` link, email, form or link to a contact page |
| `free-email` | soon | a Gmail, Hotmail or similar address is shown |
| `old-copyright` | soon | copyright year is older than last year |
| `not-mobile` | soon | no viewport tag, so phones show a shrunken page |
| `needs-javascript` | nice | the homepage is almost empty before JavaScript runs, so contact checks are skipped rather than guessed |
| `no-location` | nice | no UK postcode or structured address, on a .uk site or one with a UK phone number |
| `no-share-image` | nice | no `og:image` tag |
| `missing-alt` | nice | 3 or more images and more than half have no `alt` attribute |
| `no-title` | nice | no page title |
| `no-description` | nice | no meta description |
| `slow` | nice | the homepage took over 3 seconds |
| `email-security` | nice | the domain takes email but has no SPF or DMARC |

Inconclusive follow-up checks (a timeout on the www version, say) report nothing rather than a guess.

## What we don't check

- pages other than the homepage (apart from robots.txt and the www and http versions of the address)
- anything that needs JavaScript to appear (some Wix, Square and Squarespace content). When a page is nearly empty without JavaScript, the report says so instead of claiming the contact details are missing
- search rankings or reviews

These limits are explained on the about page.
