// Runs inside the DynamixAI page (and on localhost while testing). Its only job for
// now is to tell the page the extension is installed, two ways:
//   1. a flag on the <html> tag the page can read straight away
//   2. a reply to a "ping" message, for a page that loaded before the extension did
// No fetching or checking yet; that comes when we move the engine in.

(() => {
  // the version is handy for the page to show, and proves the reply is really ours
  const version = chrome.runtime.getManifest().version;

  // synchronous flag: the page can check document.documentElement for this at any time
  document.documentElement.setAttribute('data-dynamix-extension', version);

  // live check: the page posts a ping, we post back a pong
  window.addEventListener('message', (e) => {
    if (e.source !== window) return;                 // only our own page, not other frames
    if (!e.data || e.data.type !== 'DYNAMIX_PING') return;
    window.postMessage({ type: 'DYNAMIX_PONG', version }, '*');
  });
})();
