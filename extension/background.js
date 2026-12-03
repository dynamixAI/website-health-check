// The extension's background service worker. Empty for now: this is where the
// website checks will run later (fetching sites, grading them, drafting), off the
// page and on the user's own machine. Kept as a placeholder so the skeleton loads.

chrome.runtime.onInstalled.addListener(() => {
  // a quiet marker in the service-worker console that the extension loaded
  console.log('DynamixAI Prospector installed');
});
