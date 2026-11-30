// Turns raw check results into a report written in simple terms,
// grouped by how urgent each problem is.

import { registeredDomain } from './rdap.js';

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

// Below this much visible text, the page is probably built by JavaScript
// and we can't fairly judge its contact details
const THIN_TEXT = 200;

const item = (id, title, detail, fix) => ({ id, title, detail, fix });

// input:
//   host        the address that was checked
//   dns         { exists, noSuchDomain }
//   domain      { known, registered, expires }
//   page        { ok, status, finalUrl, timeMs } or { ok: false, problem }
//   httpPage    the plain http result, only tried when https failed
//   facts       from extractFacts, or null
//   email       { hasMx, hasSpf, hasDmarc }
//   now         Date
export function buildReport({ host, dns, domain, page, httpPage, facts, email, now = new Date() }) {
  const urgent = [];
  const soon = [];
  const nice = [];
  const good = [];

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
      if (page.status >= 400) {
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

  const loaded = page && page.ok && page.status < 400;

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

    // fix soon
    // a page built by JavaScript looks empty to us, so we don't claim missing contact details
    const thin = (facts.sampleText || '').length < THIN_TEXT;
    if (thin) {
      nice.push(item('needs-javascript', 'Most of your homepage needs JavaScript to appear',
        'Before JavaScript runs, your homepage is almost empty, so we couldn\'t check your phone number or contact details. Some search engines see it the same way.',
        'Make sure your business name, what you do, your area and your phone number are in the page text. Your website builder\'s SEO settings can help.'));
    } else if (facts.telLinks === 0) {
      soon.push(item('no-tap-to-call', 'No tap-to-call phone number',
        'On a phone, customers can\'t tap your number to ring you.',
        'Make your phone number a tap-to-call link.'));
    }
    if (facts.telLinks > 0) good.push('Customers can tap your phone number to call you.');
    if (!thin && !facts.hasForm && facts.emails.length === 0) {
      soon.push(item('no-contact', 'No easy way to contact you',
        'There\'s no contact form or email address on your homepage.',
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

    // nice to have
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

  return {
    site: host,
    checkedAt: now.toISOString(),
    summary: { urgent: urgent.length, soon: soon.length, nice: nice.length },
    findings: { urgent, soon, nice },
    good,
  };
}
