// Runs the check and shows the report.
// Everything from the server is added with textContent, never innerHTML,
// so nothing a checked website contains can run as code on this page.

(function () {
  'use strict';

  const form = document.getElementById('check-form');
  const input = document.getElementById('url');
  const button = document.getElementById('go');
  const statusEl = document.getElementById('status');
  const results = document.getElementById('results');
  let turnstileWidget = null;
  let siteKey = null;

  const GROUPS = [
    { key: 'urgent', title: 'Costing you customers now', tally: 'Urgent' },
    { key: 'soon', title: 'Fix soon', tally: 'Fix soon' },
    { key: 'nice', title: 'Nice to have', tally: 'Nice to have' },
  ];

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function setStatus(text, isError) {
    statusEl.textContent = text || '';
    statusEl.classList.toggle('error', Boolean(isError));
  }

  // load the human test only if a site key is set up
  async function setUpTurnstile() {
    try {
      const res = await fetch('/api/config', { headers: { accept: 'application/json' } });
      const data = await res.json();
      siteKey = typeof data.turnstileSiteKey === 'string' && data.turnstileSiteKey ? data.turnstileSiteKey : null;
    } catch {
      siteKey = null;
    }
    if (!siteKey) return;
    window.onTurnstileLoad = function () {
      turnstileWidget = window.turnstile.render('#turnstile', { sitekey: siteKey, theme: 'dark' });
    };
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad';
    script.async = true;
    // an ad blocker or a bad connection can stop it loading; say so rather than leave a missing box
    script.onerror = () => setStatus('The "I\'m human" check didn\'t load. Please refresh the page, or allow challenges.cloudflare.com if you use a blocker.', true);
    document.head.appendChild(script);
  }

  function currentToken() {
    if (!siteKey || !window.turnstile || turnstileWidget === null) return '';
    return window.turnstile.getResponse(turnstileWidget) || '';
  }

  function resetTurnstile() {
    if (siteKey && window.turnstile && turnstileWidget !== null) window.turnstile.reset(turnstileWidget);
  }

  function render(report) {
    const s = report.summary || { urgent: 0, soon: 0, nice: 0 };
    const total = s.urgent + s.soon + s.nice;
    document.getElementById('results-title').textContent = `Results for ${report.site}`;
    document.getElementById('results-summary').textContent = total === 0
      ? 'Good news: your site passed all our checks for the most common problems that cost small businesses customers.'
      : `We found ${total} thing${total === 1 ? '' : 's'} to look at. Start with anything under "Costing you customers now".`;

    // three counts at the top
    const tally = document.getElementById('tally');
    tally.replaceChildren();
    GROUPS.forEach((g, i) => {
      const box = el('div', null, `${g.key} pop`);
      box.style.setProperty('--i', i);
      box.appendChild(el('b', String(s[g.key] || 0)));
      box.appendChild(el('span', g.tally));
      tally.appendChild(box);
    });

    // the findings, grouped, each with its fix
    const groupsEl = document.getElementById('groups');
    groupsEl.replaceChildren();
    let n = 3;
    for (const g of GROUPS) {
      const items = (report.findings && report.findings[g.key]) || [];
      if (!items.length) continue;
      const section = el('section', null, `group ${g.key}`);
      section.appendChild(el('span', g.title, 'label'));
      const list = el('div', null, 'findings');
      for (const f of items) {
        const card = el('article', null, 'finding pop');
        card.style.setProperty('--i', n);
        n += 1;
        if (f.from) card.appendChild(el('span', f.from, 'from'));
        card.appendChild(el('h3', f.title));
        card.appendChild(el('p', f.detail));
        const fix = el('p', null, 'fix');
        fix.appendChild(el('b', 'How to fix'));
        fix.appendChild(document.createTextNode(f.fix));
        card.appendChild(fix);
        list.appendChild(card);
      }
      section.appendChild(list);
      groupsEl.appendChild(section);
    }

    // anything we couldn't check, said plainly
    if (Array.isArray(report.notes) && report.notes.length) {
      const section = el('section', null, 'group note');
      section.appendChild(el('span', 'Worth knowing', 'label'));
      report.notes.forEach((t) => section.appendChild(el('p', t, 'note-text')));
      groupsEl.appendChild(section);
    }

    if (Array.isArray(report.good) && report.good.length) {
      const section = el('section', null, 'group good');
      section.appendChild(el('span', 'What\'s working', 'label'));
      const list = el('ul', null, 'good-list');
      report.good.forEach((g) => list.appendChild(el('li', g)));
      section.appendChild(list);
      groupsEl.appendChild(section);
    }

    // the box under the report: offer fixes, or more customers if nothing's wrong
    document.querySelector('.results .cta h2').textContent = total === 0
      ? 'Want more customers from your website?'
      : 'Want these fixed for you?';
    document.querySelector('.results .cta p').textContent = total === 0
      ? 'Your site has the basics right. We help small businesses turn their website into more calls and bookings. Tell us about your business and you\'ll get a free written plan within 48 hours.'
      : 'We build and look after websites for small businesses. Tell us what you\'d like fixed and you\'ll get a free written quote within 48 hours.';
    document.querySelector('.results .cta .tlink').textContent = total === 0 ? 'Get a free plan' : 'Get a free quote';

    results.hidden = false;
    document.getElementById('results-title').focus({ preventScroll: true });
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    results.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) {
      setStatus('Please enter your website address.', true);
      input.focus();
      return;
    }
    if (siteKey && !currentToken()) {
      setStatus('Please tick the "I\'m human" box first.', true);
      return;
    }
    button.disabled = true;
    button.textContent = 'Checking…';
    form.classList.add('busy');
    setStatus('Checking your website. This usually takes 5 to 15 seconds.');
    try {
      const res = await fetch('/api/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ url: value, token: currentToken() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(typeof data.error === 'string' ? data.error : 'Something went wrong. Please try again.', true);
        return;
      }
      setStatus('');
      render(data);
    } catch {
      setStatus('We couldn\'t reach the checker. Please check your connection and try again.', true);
    } finally {
      button.disabled = false;
      button.textContent = 'Check my website';
      form.classList.remove('busy');
      resetTurnstile();
    }
  });

  setUpTurnstile();
}());
