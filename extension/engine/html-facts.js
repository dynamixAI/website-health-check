// Pulls simple facts out of a page's HTML.
// The HTML is never sent back to the visitor, only these facts.
// Every pattern here is simple and bounded, so a hostile page can't make it slow.

const FREE_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'live.com',
  'live.co.uk', 'icloud.com', 'me.com', 'yahoo.com', 'yahoo.co.uk', 'aol.com', 'btinternet.com',
  'sky.com', 'talktalk.net', 'virginmedia.com', 'ntlworld.com', 'mail.com', 'gmx.com', 'gmx.co.uk',
];

const decodeEntities = (s) => s
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&copy;|&#169;|&#xa9;/gi, '©');

const clean = (s, max = 300) => decodeEntities(s).replace(/\s+/g, ' ').trim().slice(0, max);

// Reads one attribute's value from a single tag's text
function attr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]{0,2000})"|'([^']{0,2000})'|([^\\s>]{1,2000}))`, 'i');
  const m = tag.match(re);
  if (!m) return null;
  return m[2] ?? m[3] ?? m[4] ?? null;
}

// Every opening tag of one kind, capped so a huge page can't run forever
function tags(html, name, limit = 500) {
  // [^<>] stops at the next tag, so each match is short and the whole scan stays linear
  const re = new RegExp(`<${name}\\b[^<>]{0,4000}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(html)) && out.length < limit) out.push(m[0]);
  return out;
}

// Removes <script> and <style> blocks with indexOf, which is always linear
function stripBlocks(html, name) {
  const lower = html.toLowerCase();
  const open = `<${name}`;
  const close = `</${name}`;
  let out = '';
  let pos = 0;
  for (;;) {
    const start = lower.indexOf(open, pos);
    if (start === -1) { out += html.slice(pos); break; }
    out += html.slice(pos, start) + ' ';
    const end = lower.indexOf(close, start + open.length);
    if (end === -1) break; // unclosed block: drop the rest
    const gt = lower.indexOf('>', end);
    pos = gt === -1 ? html.length : gt + 1;
  }
  return out;
}

// Finds email addresses by looking only around @ signs, so the work stays small
const DOMAIN_AFTER = /^@([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4})/i;
function findEmails(text, limit = 50) {
  const found = [];
  let at = text.indexOf('@');
  let seen = 0;
  while (at !== -1 && seen < 200 && found.length < limit) {
    seen += 1;
    const before = text.slice(Math.max(0, at - 64), at);
    const local = before.match(/[a-z0-9._%+-]{1,64}$/i);
    const after = text.slice(at, at + 260).match(DOMAIN_AFTER);
    if (local && after) found.push(`${local[0]}@${after[1]}`.toLowerCase());
    at = text.indexOf('@', at + 1);
  }
  return found;
}

// UK phone numbers written as text, e.g. 01942 123456, 07700 900123, +44 7700 900123
const PHONE_RE = /(?:\+44\s?(?:\(0\)\s?)?|\b0)\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}\b/;
// UK postcodes, e.g. WN1 1AA, M1 4BT. Capitals only, to avoid matching ordinary words
const POSTCODE_RE = /\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/;

// The site builder and version, when the page announces it
export function parseCms(generator) {
  const wp = (generator || '').match(/wordpress\s+(\d{1,2})\.(\d{1,2})/i);
  if (wp) return { name: 'WordPress', major: Number(wp[1]), minor: Number(wp[2]), version: `${wp[1]}.${wp[2]}` };
  const drupal = (generator || '').match(/drupal\s+(\d{1,2})/i);
  if (drupal) return { name: 'Drupal', major: Number(drupal[1]), minor: 0, version: drupal[1] };
  return null;
}

// Phone numbers in the page's hidden business details (structured data), which Google reads
// but visitors don't see. Only looks next to the word "telephone", so the work stays small.
function phoneInDetails(html, limit = 50) {
  const lower = html.toLowerCase();
  let at = lower.indexOf('telephone');
  let seen = 0;
  while (at !== -1 && seen < limit) {
    seen += 1;
    const near = html.slice(at + 9, at + 90);
    // "telephone": "01942 123456", or itemprop="telephone" content="01942 123456"
    if (/^["']?\s{0,5}[:=]/.test(near) || /^["'][^<>]{0,30}content=/.test(near)) {
      if (PHONE_RE.test(near)) return true;
    }
    at = lower.indexOf('telephone', at + 9);
  }
  return false;
}

// Big pages: keep the top (head and header) and the bottom (footer), where the facts live.
// This runs after scripts, styles and drawings are taken out, so it rarely cuts anything.
export const ANALYSE_HEAD = 120_000;
export const ANALYSE_TAIL = 60_000;
function trimForAnalysis(html) {
  if (html.length <= ANALYSE_HEAD + ANALYSE_TAIL) return html;
  return `${html.slice(0, ANALYSE_HEAD)} ${html.slice(-ANALYSE_TAIL)}`;
}

export function extractFacts(html, { now = new Date() } = {}) {
  const full = typeof html === 'string' ? html : '';
  // scripts, styles and drawings make up most of a big page, and none of it is what visitors read
  const page = trimForAnalysis(stripBlocks(stripBlocks(stripBlocks(full, 'script'), 'style'), 'svg'));

  const titleMatch = page.match(/<title\b[^<>]{0,500}>([^<]{0,1000})<\/title>/i);
  const title = titleMatch ? clean(titleMatch[1], 200) : '';

  const metas = tags(page, 'meta');
  const metaByName = (n) => {
    const tag = metas.find((t) => (attr(t, 'name') || attr(t, 'property') || '').toLowerCase() === n);
    return tag ? clean(attr(tag, 'content') || '', 400) : '';
  };
  const description = metaByName('description');
  const viewport = metaByName('viewport');
  const robots = metaByName('robots').toLowerCase();
  const generator = metaByName('generator');

  const links = tags(page, 'a', 2000).map((t) => (attr(t, 'href') || '').trim());
  const telLinks = links.filter((h) => /^tel:/i.test(h)).length;
  const mailtoEmails = links
    .filter((h) => /^mailto:/i.test(h))
    .map((h) => decodeEntities(h.slice(7).split('?')[0]).toLowerCase().trim());

  const hasForm = /<form\b/i.test(page);

  // signs the page is a JavaScript app: an empty box the app fills in, or a framework's own markers
  const appMarkers = /id=["'](?:root|app|__next|__nuxt|___gatsby)["']|__NEXT_DATA__|\/_next\/|__NUXT__|ng-version|data-v-app/i.test(full);
  // a page that sends the browser on to another address after loading
  const forwards = /<meta\b[^<>]{0,200}http-equiv=["']?refresh/i.test(page) || /<frameset\b|<frame\b/i.test(page);
  // "please turn on JavaScript" messages only matter on pages that need it
  const jsNotice = /<noscript\b[^<>]{0,200}>[^<]{0,400}(?:enable|turn on|requires?)\s{1,3}javascript/i.test(page);

  // one pass over images, scripts, frames and stylesheets:
  // anything loaded over plain http breaks the padlock
  const insecure = (url) => /^http:\/\//i.test(url || '');
  let mixedContent = 0;
  let images = 0;
  let missingAlt = 0; // alt="" is fine, it marks decoration
  let scripts = 0; // only real code, not data blocks such as business details
  const scriptTags = tags(full, 'script', 1000);
  for (const t of [...tags(page, '(?:img|iframe|link)', 1000), ...scriptTags]) {
    const name = t.slice(1, 4).toLowerCase();
    if (name === 'lin') {
      if (/stylesheet/i.test(attr(t, 'rel') || '') && insecure(attr(t, 'href'))) mixedContent += 1;
      continue;
    }
    if (name === 'scr' && !/json/i.test(attr(t, 'type') || '')) scripts += 1;
    if (insecure(attr(t, 'src'))) mixedContent += 1;
    if (name === 'img') {
      images += 1;
      if (attr(t, 'alt') === null) missingAlt += 1;
    }
  }

  // address details in structured data count as an address
  const hasSchemaAddress = /PostalAddress|streetAddress/.test(full);

  // visible text, roughly: drop scripts, styles and tags
  // tags become spaces; we don't tidy the whole text because that's slow on big pages
  const text = page.replace(/<[^<>]{0,4000}>/g, ' ');

  const textEmails = findEmails(text);
  const emails = [...new Set([...mailtoEmails, ...textEmails])].filter((e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e)).slice(0, 20);
  const freeEmails = emails.filter((e) => FREE_EMAIL_DOMAINS.includes(e.split('@')[1]));

  const phoneMatch = text.match(PHONE_RE);
  const phoneText = phoneMatch ? clean(phoneMatch[0], 30) : '';
  const phoneInCode = !phoneText && phoneInDetails(full);
  // a contact page, or a page listing where to find them, such as /locations or /find-us
  const contactLink = links.some((h) => /contact|get-in-touch|enquir|find-us|visit-us|our-stores|(?:^|[/#])(?:locations?|stores?)(?:[/?#]|$)/i.test(h));
  const hasAddress = hasSchemaAddress || POSTCODE_RE.test(text);
  const hasPrivacy = links.some((h) => /privacy|cookie/i.test(h)) || /privacy (policy|notice)/i.test(text);

  // copyright year: the latest year written next to © or "copyright"
  const yearNow = now.getUTCFullYear();
  const copyrightYears = [];
  const cre = /(?:©|&copy;|&#169;|&#xa9;|\(c\)|copyright)[^0-9<]{0,40}((?:19|20)\d\d)(?:\s{0,3}(?:-|–|&ndash;)\s{0,3}((?:19|20)\d\d))?/gi;
  let cm;
  while ((cm = cre.exec(text)) && copyrightYears.length < 20) {
    const years = [cm[1], cm[2]].filter(Boolean).map(Number).filter((y) => y <= yearNow + 1);
    copyrightYears.push(...years);
  }
  const copyrightYear = copyrightYears.length ? Math.max(...copyrightYears) : null;

  return {
    title,
    description,
    hasViewport: Boolean(viewport),
    noindex: robots.includes('noindex'),
    generator,
    telLinks,
    emails,
    freeEmails,
    hasForm,
    copyrightYear,
    linkCount: links.length,
    scripts,
    appMarkers,
    jsNotice,
    forwards,
    phoneText,
    phoneInCode,
    contactLink,
    hasAddress,
    hasPrivacy,
    mixedContent,
    images,
    missingAlt,
    shareImage: Boolean(metaByName('og:image')),
    cms: parseCms(generator),
    sampleText: clean(text.slice(0, 6000), 3000), // used to spot holding pages, never sent to the visitor
  };
}
