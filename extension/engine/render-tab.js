// Renders a JavaScript-built page by opening it in a background tab, reading the
// finished DOM, then closing the tab. This is the extension's stand-in for the live
// tool's cloud browser. Needs site access (host permission) and the scripting
// permission. Returns the rendered HTML, or '' if it couldn't.

// resolves once the tab finishes loading, or after timeoutMs
function waitForLoad(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    };
    const onUpd = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
    chrome.tabs.onUpdated.addListener(onUpd);
    setTimeout(finish, timeoutMs);
  });
}

export async function renderInTab(url, { timeoutMs = 12000, settleMs = 1200 } = {}) {
  let tab;
  try {
    tab = await chrome.tabs.create({ url, active: false });
  } catch {
    return '';
  }
  const tabId = tab.id;
  try {
    await waitForLoad(tabId, timeoutMs);
    // give client-side JavaScript a moment to fill the page in after load
    await new Promise((r) => setTimeout(r, settleMs));
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.documentElement.outerHTML,
    });
    return (res && res.result) || '';
  } catch {
    return '';
  } finally {
    chrome.tabs.remove(tabId).catch(() => {});
  }
}
