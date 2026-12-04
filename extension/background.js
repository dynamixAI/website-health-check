// The extension's background service worker. Mostly a placeholder for now: this is
// where the batch checks and drafting will run later, off the page and on the user's
// own machine. The app page is opened from the toolbar popup, not from here.

const SITE_MATCHES = ['http://localhost/*', 'http://127.0.0.1/*', 'https://*.dynamixai.co.uk/*'];

// on install, inject the content script into any of our pages that are already open,
// so they notice the extension without the user having to reload
chrome.runtime.onInstalled.addListener(async () => {
  console.log('DynamixAI Prospector installed');
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: SITE_MATCHES });
  } catch {
    // no open tabs to notice us, or we can't query them; nothing to do
  }
  for (const tab of tabs) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    } catch {
      // some tabs can't be scripted (e.g. still loading); skip them quietly
    }
  }
});
