// Test helpers: a fake internet so tests never touch real websites.

export function html(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
}

export function redirect(location, status = 301) {
  return new Response(null, { status, headers: { location } });
}

export function dohAnswer(type, records, status = 0) {
  const code = { A: 1, AAAA: 28, MX: 15, TXT: 16 }[type];
  return new Response(JSON.stringify({
    Status: status,
    Answer: records.map((data) => ({ type: code, data })),
  }), { headers: { 'content-type': 'application/dns-json' } });
}

// routes: { 'https://example.co.uk/': () => html('...') }
// dns:    { 'example.co.uk': { A: ['93.184.216.34'], AAAA: [], MX: [], TXT: [] } }
// rdap:   { 'example.co.uk': { status: 200, expires: '2027-06-01T00:00:00Z' } }
export function fakeNet({ routes = {}, dns = {}, rdap = {}, onRequest } = {}) {
  const calls = [];
  const impl = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push({ url, init });
    if (onRequest) onRequest(url, init);

    if (url.startsWith('https://cloudflare-dns.com/dns-query')) {
      const q = new URL(url).searchParams;
      const name = q.get('name');
      const type = q.get('type');
      const zone = dns[name];
      if (zone === undefined) return dohAnswer(type, [], 3); // no such domain
      return dohAnswer(type, zone[type] || []);
    }

    if (url.startsWith('https://rdap.nominet.uk/uk/domain/') || url.startsWith('https://rdap.org/domain/')) {
      const domain = decodeURIComponent(url.split('/').pop());
      const entry = rdap[domain];
      if (!entry) return new Response('{}', { status: 404 });
      if (entry.status && entry.status !== 200) return new Response('{}', { status: entry.status });
      return new Response(JSON.stringify({
        events: entry.expires ? [{ eventAction: 'expiration', eventDate: entry.expires }] : [],
      }), { headers: { 'content-type': 'application/rdap+json' } });
    }

    if (url.startsWith('https://challenges.cloudflare.com/turnstile/')) {
      const token = init.body && init.body.get ? init.body.get('response') : '';
      return new Response(JSON.stringify({ success: token === 'good-token' }));
    }

    const route = routes[url];
    if (!route) throw new TypeError(`fetch failed: no route for ${url}`);
    return route(init);
  };
  impl.calls = calls;
  return impl;
}

// a public site with sensible defaults: www redirects to the main address,
// http redirects to https, and robots.txt allows everything
export function publicSite(host, page, extra = {}) {
  return {
    routes: {
      [`https://${host}/`]: () => html(page),
      [`https://www.${host}/`]: () => redirect(`https://${host}/`),
      [`http://${host}/`]: () => redirect(`https://${host}/`),
      [`https://${host}/robots.txt`]: () => new Response('User-agent: *\nDisallow: /admin/', { headers: { 'content-type': 'text/plain' } }),
      ...(extra.routes || {}),
    },
    dns: {
      [host]: { A: ['93.184.216.34'], AAAA: [] },
      [`www.${host}`]: { A: ['93.184.216.34'], AAAA: [] },
      ...(extra.dns || {}),
    },
    rdap: extra.rdap || { [host]: { expires: '2028-01-01T00:00:00Z' } },
  };
}
