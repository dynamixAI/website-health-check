// The extension's background service worker. Mostly a placeholder for now: this is
// where the website checks will run later (fetching sites, grading them, drafting),
// off the page and on the user's own machine.
// On install it also injects the content script into any of our pages that are
// already open, so they notice the extension without the user having to reload.

const SITE_MATCHES = ['http://localhost/*', 'http://127.0.0.1/*', 'https://*.dynamixai.co.uk/*'];

chrome.runtime.onInstalled.addListener(async () => {
  console.log('DynamixAI Prospector installed');
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: SITE_MATCHES });
  } catch {
    tabs = [];
  }
  for (const tab of tabs) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    } catch {
      // some tabs can't be scripted (e.g. still loading); skip them quietly
    }
  }
});
