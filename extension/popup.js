// the toolbar button shows this small popup; its one button opens the full app in a tab
document.getElementById('open').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('app.html') });
  window.close();
});
