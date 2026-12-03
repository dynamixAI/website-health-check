// Runs inside the DynamixAI page (and on localhost while testing). Its only job for
// now is to tell the page the extension is installed, three ways:
//   1. a flag on the <html> tag the page can read straight away
//   2. a reply to a "ping" message, for a page that asks
//   3. one unprompted "pong" on load, so a page that was already open when the
//      extension was just installed notices us without a manual reload
// No fetching or checking yet; that comes when we move the engine in.

(() => {
  // the version is handy for the page to show, and proves the reply is really ours
  const version = chrome.runtime.getManifest().version;

  // synchronous flag: the page can check document.documentElement for this at any time
  document.documentElement.setAttribute('data-dynamix-extension', version);

  // reply to a ping from the page
  window.addEventListener('message', (e) => {
    if (e.source !== window) return;                 // only our own page, not other frames
    if (!e.data || e.data.type !== 'DYNAMIX_PING') return;
    window.postMessage({ type: 'DYNAMIX_PONG', version }, '*');
  });

  // announce ourselves once, unprompted (covers the just-installed, already-open tab)
  window.postMessage({ type: 'DYNAMIX_PONG', version }, '*');
})();
