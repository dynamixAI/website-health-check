// Runs the check and shows the results.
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
    { key: 'urgent', title: 'Costing you customers now', tone: 'urgent' },
    { key: 'soon', title: 'Fix soon', tone: 'soon' },
    { key: 'nice', title: 'Nice to have', tone: 'nice' },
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
    const groupsEl = document.getElementById('groups');
    groupsEl.replaceChildren();
    const s = report.summary || { urgent: 0, soon: 0, nice: 0 };
    document.getElementById('results-title').textContent = `Results for ${report.site}`;
    const total = s.urgent + s.soon + s.nice;
    document.getElementById('results-summary').textContent = total === 0
      ? 'Good news: your site passed all our checks for the most common problems that cost small businesses customers.'
      : `We found ${s.urgent} urgent problem${s.urgent === 1 ? '' : 's'}, ${s.soon} to fix soon and ${s.nice} nice-to-have.`;

    // the box under the results: offer fixes, or more customers if nothing's wrong
    document.querySelector('.cta h2').textContent = total === 0
      ? 'Want more customers from your website?'
      : 'Want these fixed for you?';
    document.querySelector('.cta p').textContent = total === 0
      ? 'Your site has the basics right. We help small businesses turn their website into more calls and bookings. Tell us about your business and you\'ll get a free written plan within 48 hours.'
      : 'We build and look after websites for small businesses. Tell us what you\'d like fixed and you\'ll get a free written quote within 48 hours.';
    document.querySelector('.cta .button').textContent = total === 0 ? 'Get a free plan' : 'Get a free quote';

    for (const group of GROUPS) {
      const items = (report.findings && report.findings[group.key]) || [];
      if (!items.length) continue;
      const section = el('section', null, `group ${group.tone}`);
      section.appendChild(el('h3', group.title));
      for (const f of items) {
        const card = el('article', null, 'finding');
        card.appendChild(el('h4', f.title));
        card.appendChild(el('p', f.detail));
        const fix = el('p', null, 'fix');
        fix.appendChild(el('strong', 'How to fix: '));
        fix.appendChild(document.createTextNode(f.fix));
        card.appendChild(fix);
        section.appendChild(card);
      }
      groupsEl.appendChild(section);
    }

    if (Array.isArray(report.good) && report.good.length) {
      const section = el('section', null, 'group good');
      section.appendChild(el('h3', 'What\'s working'));
      const list = el('ul');
      report.good.forEach((g) => list.appendChild(el('li', g)));
      section.appendChild(list);
      groupsEl.appendChild(section);
    }

    results.hidden = false;
    document.getElementById('results-title').focus({ preventScroll: true });
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    setStatus('Checking your website. This usually takes 5 to 15 seconds…');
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
      resetTurnstile();
    }
  });

  document.getElementById('results-title').setAttribute('tabindex', '-1');
  setUpTurnstile();
}());
