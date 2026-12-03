// Turns raw check results into a report written in simple terms,
// grouped by how urgent each problem is.

import { registeredDomain } from './registered-domain.js';
import { pageKind } from './page-kind.js';

const DAY = 24 * 60 * 60 * 1000;

const formatDate = (iso) => new Date(iso).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

// words that show the page is a placeholder, not a real site
const HOLDING_PAGE = /(this domain (is|may be) for sale|buy this domain|domain is parked|parked free|website coming soon|site coming soon|under construction|connectyourdomain|this site can.t be reached|account suspended|default web site page|it works!)/i;

export function isHoldingPage(facts) {
  return HOLDING_PAGE.test(`${facts.title} ${facts.description}`) || HOLDING_PAGE.test(facts.sampleText || '');
}

// Free addresses from website builders and hosts. A site at name.square.site
// doesn't own square.site, so its expiry and email records aren't the owner's.
export const SHARED_HOSTS = [
  'square.site', 'wixsite.com', 'squarespace.com', 'weebly.com', 'wordpress.com', 'godaddysites.com',
  'business.site', 'webflow.io', 'carrd.co', 'github.io', 'netlify.app', 'vercel.app', 'pages.dev',
  'workers.dev', 'blogspot.com', 'myshopify.com', 'jimdosite.com', 'site123.me', 'ueniweb.com',
  'mystrikingly.com', 'yolasite.com', 'webnode.page', 'framer.website', 'hostinger.site',
];

// Returns the platform's own domain (e.g. 'square.site') or null
export function sharedPlatform(host) {
  return SHARED_HOSTS.find((p) => host.endsWith(`.${p}`)) || null;
}

// Older than this counts as out of date: WordPress 6.4 came out in November 2023,
// and Drupal 7 to 9 no longer get security fixes
const OLD_CMS = { WordPress: (v) => v.major < 6 || (v.major === 6 && v.minor < 4), Drupal: (v) => v.major < 10 };

// Below this much visible text, the page is probably built by JavaScript
// and we can't fairly judge its contact details
const THIN_TEXT = 200;

const item = (id, title, detail, fix) => ({ id, title, detail, fix });

// Where each finding comes from, shown on its card so owners know what it's based on.
// Anything not listed here comes from reading the homepage.
const FROM_RECORDS = new Set(['domain-gone', 'domain-expired', 'domain-expiring', 'no-address', 'email-bounce', 'email-security', 'free-address']);
const FROM_VISIT = new Set(['security-warning', 'no-https', 'site-error', 'site-unsafe', 'redirect-loop', 'site-down',
  'sends-elsewhere', 'www-broken', 'robots-blocked', 'no-https-redirect', 'slow']);
const SOURCE = { records: 'From official records', visit: 'From visiting your site', page: 'From reading your homepage' };

function sourceOf(id) {
  if (FROM_RECORDS.has(id)) return SOURCE.records;
  if (FROM_VISIT.has(id)) return SOURCE.visit;
  return SOURCE.page;
}

// true when the facts show some way to find or use a phone number
const hasPhone = (f) => f.telLinks > 0 || Boolean(f.phoneText) || f.phoneInCode;

// input:
//   host        the address that was checked
//   dns         { exists, noSuchDomain }
//   domain      { known, registered, expires }
//   page        { ok, status, finalUrl, timeMs } or { ok: false, problem }
//   httpPage    the plain http result, only tried when https failed
//   facts       from extractFacts, or null
//   email       { hasMx, hasSpf, hasDmarc }
//   extras      { www: { host, ok }, http: { servesPage, toHttps }, robotsBlocked, robotsOk } from the follow-up checks
//   reading     { kind, browser, raw } how the homepage was read (see page-kind.js):
//               browser is 'not-needed', 'used' or 'unavailable', raw is the facts from the page code
//   now         Date
export function buildReport({ host, dns, domain, page, httpPage, facts, email, extras = {}, reading = null, now = new Date() }) {
  const urgent = [];
  const soon = [];
  const nice = [];
  const good = [];
  const notes = [];

  // the domain itself; skipped for free builder addresses, which aren't the owner's
  const platform = sharedPlatform(host);
  const gone = !platform && ((domain && domain.known && domain.registered === false) || (dns && dns.noSuchDomain));
  if (platform) {
    soon.push(item('free-address', 'You don\'t have your own web address',
      `Your site lives at ${host}, an address belonging to ${platform}. It's harder to remember and looks less established than a name of your own.`,
      'Buy your own domain, such as a .co.uk, for around £10 a year and point it at your site.'));
  } else if (gone) {
    urgent.push(item('domain-gone', 'Your web address no longer exists',
      `${host} isn't registered to anyone at the moment, so nobody can reach your site, and emails to that address will bounce.`,
      'Re-register it as soon as you can, before someone else buys it.'));
  } else if (domain && domain.known && domain.expires) {
    const days = Math.floor((Date.parse(domain.expires) - now.getTime()) / DAY);
    if (days < 0) {
      urgent.push(item('domain-expired', 'Your web address has expired',
        `It expired on ${formatDate(domain.expires)}. Your site and emails can stop working at any moment.`,
        'Renew it today with whoever you bought it from.'));
    } else if (days <= 30) {
      urgent.push(item('domain-expiring', 'Your web address is about to expire',
        `It expires on ${formatDate(domain.expires)}, in ${days} day${days === 1 ? '' : 's'}.`,
        'Renew it now, and turn on auto-renew so this can\'t catch you out.'));
    } else if (days <= 90) {
      soon.push(item('domain-expiring', 'Your web address expires soon',
        `It expires on ${formatDate(domain.expires)}.`,
        'Check auto-renew is on, or renew it in the next few weeks.'));
    } else {
      good.push(`Your web address is registered until ${formatDate(domain.expires)}.`);
    }
  }

  // can people reach the site, and does it load securely
  if (!gone) {
    if (page && page.ok) {
      if (page.blocked) {
        // turned away by a security setting: not proof of a fault, see the note below
      } else if (page.status >= 400) {
        urgent.push(item('site-error', 'Your homepage shows an error',
          `Visitors see an error page (code ${page.status}) instead of your website.`,
          'Ask your web host or developer to look at it straight away.'));
      } else {
        good.push('Your site loads over a secure connection.');
      }
    } else if (page && page.problem === 'tls') {
      urgent.push(item('security-warning', 'Browsers show a security warning',
        'Your security certificate isn\'t valid, so browsers warn visitors your site isn\'t safe before it loads. Most people leave at that point.',
        'Renew or reinstall the certificate. Most hosts offer a free one.'));
    } else if (httpPage && httpPage.ok && httpPage.status < 400) {
      urgent.push(item('no-https', 'Your site has no secure version',
        'It only works over plain http, so browsers label it "Not secure".',
        'Ask your host to add a free security certificate and send everyone to https.'));
    } else if (page && page.problem === 'unsafe') {
      urgent.push(item('site-unsafe', 'Your site sends visitors somewhere we couldn\'t follow',
        'It redirects to an unusual or private address.',
        'Ask your developer to check where your homepage redirects.'));
    } else if (page && page.problem === 'no-address') {
      urgent.push(item('no-address', 'Your web address doesn\'t point to a website',
        platform ? `Nothing is published at ${host} at the moment.` : `${host} is registered, but it isn't connected to any website.`,
        platform ? 'Check your website builder account and republish the site.' : 'Ask whoever manages your domain to point it at your website.'));
    } else if (page && page.problem === 'redirects') {
      urgent.push(item('redirect-loop', 'Your site keeps redirecting',
        'Your homepage redirects too many times, so browsers give up.',
        'Ask your developer to check your redirect settings.'));
    } else {
      urgent.push(item('site-down', 'Your website isn\'t loading',
        page && page.problem === 'timeout' ? 'It took too long to respond.' : 'We couldn\'t connect to it.',
        'Check with your web host. If it\'s down for everyone, customers can\'t find you.'));
    }
  }

  const loaded = page && page.ok && (page.status < 400 || page.blocked);
  if (loaded && page.blocked && !facts) {
    notes.push('Your site turned our checker away, which some security settings do, so we couldn\'t read your homepage. We\'ve left out the checks that depend on it. Some search engines and AI assistants may be turned away too.');
  }

  // sent somewhere else entirely
  if (loaded && page.finalUrl) {
    const finalHost = new URL(page.finalUrl).hostname;
    if (registeredDomain(finalHost) !== registeredDomain(host)) {
      urgent.push(item('sends-elsewhere', 'Your web address sends visitors to a different website',
        `People who visit ${host} end up on ${finalHost}.`,
        'If that isn\'t your site, fix where your domain points, and check the link on your Facebook and Google profiles.'));
    }
  }

  if (loaded && facts) {
    if (isHoldingPage(facts)) {
      urgent.push(item('holding-page', 'Your site shows a holding page',
        'Visitors see a placeholder, such as "coming soon" or "domain for sale", instead of your business.',
        'Put a real homepage up, even a simple one with your services and phone number.'));
    }
    if (facts.noindex) {
      urgent.push(item('noindex', 'Your homepage tells Google not to list it',
        'It contains a setting that hides it from search results.',
        'Ask your developer to remove the "noindex" setting.'));
    }

    // how we read the page; older callers pass only the page code
    const read = reading || { kind: pageKind(facts), browser: 'not-needed', raw: facts };
    const raw = read.raw || facts;
    const rawThin = (raw.sampleText || '').length < THIN_TEXT;
    const thin = (facts.sampleText || '').length < THIN_TEXT;
    // we couldn't see the finished page, so we don't claim anything is missing from it
    const unsure = read.browser === 'unavailable' || (thin && read.kind === 'shell' && read.browser !== 'used');
    if (read.browser === 'unavailable') {
      notes.push('We couldn\'t fully read your homepage, so we\'ve left out the checks that depend on it, such as your phone number and contact details.');
    }

    // what AI assistants see: they read the page code and don't run JavaScript
    if (rawThin && read.browser === 'used' && !thin) {
      soon.push(item('hidden-from-ai', 'AI assistants can\'t read your homepage',
        'The words on your homepage only appear once it runs in a visitor\'s browser. ChatGPT and other AI assistants read the page without running it, so they see an almost empty page and can\'t recommend you.',
        'Ask your developer or website builder about "pre-rendering" or "server-side rendering", so your business name, services, area and phone number are in the page itself.'));
    } else if (rawThin) {
      soon.push(item('hidden-from-ai', 'Your homepage has almost no words for search engines and AI to read',
        'We found very little text on your homepage. Google, ChatGPT and other AI assistants judge your business by its words, so they have little to go on.',
        'Make sure your business name, what you do, your area and your phone number are written on the page. Your website builder\'s SEO settings can help.'));
    } else if (read.browser === 'used' && !hasPhone(raw) && hasPhone(facts)) {
      nice.push(item('phone-hidden-from-ai', 'AI assistants can\'t see your phone number',
        'Your number only appears once your homepage runs in a visitor\'s browser. ChatGPT and other AI assistants read the page without running it, so they can\'t pass your number on.',
        'Put your phone number in the page itself, for example in the footer, as a tap-to-call link.'));
    }

    // fix soon
    if (unsure) {
      // nothing: see the note above
    } else if (facts.telLinks === 0 && facts.phoneText) {
      soon.push(item('no-tap-to-call', 'Customers can\'t tap your number to call',
        `Your number (${facts.phoneText}) is on the page, but on a phone people can't tap it to ring you. They have to copy it, and many won't.`,
        'Make your phone number a tap-to-call link.'));
    } else if (facts.telLinks === 0 && facts.phoneInCode) {
      // the number is only in the hidden business details: Google sees it, visitors don't
      soon.push(item('phone-not-shown', 'Your phone number isn\'t shown on your homepage',
        'Your number is in your page\'s hidden business details, so Google can find it, but visitors can\'t see it or tap it to ring you.',
        'Put your number near the top of the page as a tap-to-call link.'));
    } else if (facts.telLinks === 0) {
      soon.push(item('no-phone', 'No phone number on your homepage',
        'We couldn\'t see a phone number, so customers who want to ring you have to go looking.',
        'Put your number near the top of the page as a tap-to-call link.'));
    }
    if (facts.telLinks > 0) good.push('Customers can tap your phone number to call you.');
    const canContact = facts.hasForm || facts.emails.length > 0 || facts.telLinks > 0
      || facts.contactLink || facts.phoneText || facts.phoneInCode;
    if (!unsure && !canContact) {
      soon.push(item('no-contact', 'No easy way to contact you',
        'There\'s no phone number, email address, contact form or contact page link on your homepage.',
        'Add a short contact form or a clear email address.'));
    }
    if (facts.freeEmails.length > 0) {
      soon.push(item('free-email', 'Your contact email looks less professional',
        `Your site shows ${facts.freeEmails[0]}. An address on your own domain builds more trust.`,
        platform ? 'Get your own domain, then set up an address on it, such as info@yourbusiness.co.uk.' : `Set up an address like info@${registeredDomain(host)}.`));
    }
    const year = now.getUTCFullYear();
    if (facts.copyrightYear && facts.copyrightYear < year - 1) {
      soon.push(item('old-copyright', 'Your footer looks out of date',
        `It says © ${facts.copyrightYear}, which makes the site look abandoned.`,
        'Update the year, or set it to update itself.'));
    }
    if (!facts.hasViewport) {
      soon.push(item('not-mobile', 'Your site may not fit on phones',
        'It\'s missing the setting that tells phones how to size the page.',
        'Ask your developer to make the site mobile-friendly.'));
    }

    if (facts.mixedContent > 0 && (page.finalUrl || '').startsWith('https://')) {
      soon.push(item('mixed-content', 'Your padlock is broken',
        'Some images, scripts or styles on your homepage load over an insecure connection, so browsers may show the site as "Not fully secure" or hide those parts.',
        'Ask your developer to load everything over https.'));
    }
    if (facts.cms && OLD_CMS[facts.cms.name] && OLD_CMS[facts.cms.name](facts.cms)) {
      soon.push(item('old-cms', `Your site runs an old version of ${facts.cms.name}`,
        `Your homepage says it uses ${facts.cms.name} ${facts.cms.version}. Out-of-date sites are one of the most common ways small business websites get hacked.`,
        `Ask your developer to update ${facts.cms.name}, your theme and your plugins, and to keep them updated.`));
    }
    if (!unsure && facts.hasForm && !facts.hasPrivacy) {
      soon.push(item('no-privacy', 'No privacy policy link',
        'Your site has a form that collects people\'s details, but we couldn\'t see a link to a privacy policy. UK data protection rules expect you to explain how you use those details.',
        'Add a short privacy policy page and link to it from your footer and your form.'));
    }

    // nice to have
    if (!unsure && !facts.hasAddress && (host.endsWith('.uk') || facts.phoneText)) {
      nice.push(item('no-location', 'No address or postcode on your homepage',
        'Google uses your address to decide who sees you in local "near me" searches. If you work from home, your town and the areas you cover still help.',
        'Add your address, or your town and postcode, and keep it the same as your Google Business Profile.'));
    }
    if (!facts.shareImage) {
      nice.push(item('no-share-image', 'No picture when your site is shared',
        'When someone shares your site on Facebook or WhatsApp, no picture appears with the link, so it\'s easy to scroll past.',
        'Ask your developer to add a sharing image (an og:image tag).'));
    }
    if (facts.images >= 3 && facts.missingAlt * 2 > facts.images) {
      nice.push(item('missing-alt', 'Most of your images have no description',
        'Screen readers used by blind and partially sighted visitors can\'t describe them, and Google can\'t tell what they show.',
        'Add a short description (alt text) to each image.'));
    }
    if (!facts.title) {
      nice.push(item('no-title', 'Your homepage has no title',
        'The title is the headline Google shows in search results.',
        'Add a title with your business name, what you do and where.'));
    }
    if (!facts.description) {
      nice.push(item('no-description', 'Your homepage has no description',
        'Google may pick random text from your page to show in search results.',
        'Add a one or two sentence description of your business.'));
    }
    if (page.timeMs > 3000) {
      nice.push(item('slow', 'Your homepage is slow to respond',
        `It took ${(page.timeMs / 1000).toFixed(1)} seconds for your server to send the page.`,
        'Ask your host about faster hosting or caching.'));
    }
  }

  // follow-up checks, only run when the homepage loaded
  if (loaded) {
    if (extras.www && extras.www.ok === false) {
      const what = extras.www.problem === 'tls' ? 'see a security warning'
        : extras.www.problem === 'no-address' ? 'get an error, because it isn\'t connected to your site'
          : 'get an error';
      urgent.push(item('www-broken', `${extras.www.host} doesn't work`,
        `People who type ${extras.www.host} ${what} instead of your site. Lots of people still add www, or leave it off.`,
        'Ask whoever manages your domain to make both versions work, with one sending visitors to the other.'));
    } else if (extras.www && extras.www.ok) {
      good.push(`Your site works with and without www.`);
    }
    if (extras.http && extras.http.servesPage) {
      soon.push(item('no-https-redirect', 'Your site also opens without the padlock',
        `Anyone who types http://${host} sees your site marked "Not secure", because it doesn't send them to the secure version.`,
        'Ask your host to send every http visit to https.'));
    } else if (extras.http && extras.http.toHttps) {
      good.push('Visitors who type http:// are sent to the secure version.');
    }
    if (extras.robotsBlocked) {
      urgent.push(item('robots-blocked', 'Your site tells Google to stay away',
        'Your robots.txt file blocks search engines from your whole site, so it can drop out of Google completely. This is often left behind by mistake after a site is built.',
        'Ask your developer to remove the "Disallow: /" line from robots.txt.'));
    } else if (extras.robotsOk) {
      good.push('Google is allowed to look at your site.');
    }
  }

  // emails to an address on the site's own domain will bounce if nothing receives them
  const apex = registeredDomain(host);
  const ownEmail = facts && facts.emails.find((e) => e.endsWith(`@${apex}`) || e.endsWith(`.${apex}`));
  if (!gone && !platform && ownEmail && email && email.hasMx === false) {
    urgent.push(item('email-bounce', 'Emails to your address are likely to bounce',
      `Your site shows ${ownEmail}, but ${apex} has no email service set up, so messages from customers probably never reach you.`,
      'Ask whoever set up your domain to add your email provider\'s MX records, then send yourself a test email.'));
  }

  // email security, only worth flagging if the domain receives email
  if (!gone && !platform && email && email.hasMx) {
    if (email.hasSpf === false || email.hasDmarc === false) {
      nice.push(item('email-security', 'Your emails are easier to fake',
        'Your domain is missing records that stop scammers sending emails pretending to be you, and that help your emails avoid spam folders.',
        'Ask whoever set up your email to add SPF and DMARC records.'));
    } else if (email.hasSpf && email.hasDmarc) {
      good.push('Your email has anti-spoofing records set up.');
    }
  }

  for (const f of [...urgent, ...soon, ...nice]) f.from = sourceOf(f.id);

  return {
    site: host,
    checkedAt: now.toISOString(),
    summary: { urgent: urgent.length, soon: soon.length, nice: nice.length },
    findings: { urgent, soon, nice },
    good,
    notes,
  };
}
