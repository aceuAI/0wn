// 0wn Background Service Worker for Brave & Chromium
const SERVER_URL = 'http://127.0.0.1:6800';

// Send download request to 0wn server
async function sendTo0wn(url, title = '', quality = 'best') {
  if (!url) return;

  try {
    const res = await fetch(`${SERVER_URL}/api/extension/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, title, quality })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    const data = await res.json();
    const folder = data.saveFolder ? String(data.saveFolder).split(/[\\/]+/).filter(Boolean).pop() : '';
    chrome.notifications?.create({
      type: 'basic',
      iconUrl: 'icons/icon48.png',
      title: '0wn Download Started',
      message: folder
        ? `Downloading: ${data.title || url}\nSaving to ${folder}`
        : `Downloading: ${data.title || url}`
    });
    return data;
  } catch (err) {
    console.error('[0wn Extension] Failed to send download:', err);
    chrome.notifications?.create({
      type: 'basic',
      iconUrl: 'icons/icon48.png',
      title: '0wn Connection Error',
      message: `Could not reach 0wn at ${SERVER_URL}. Is 0wn running?`
    });
    throw err;
  }
}

// Setup context menus
chrome.runtime.onInstalled.addListener(() => {
  // Context menu for any link (direct files, torrents, etc.)
  chrome.contextMenus.create({
    id: '0wn-download-link',
    title: 'Download with 0wn',
    contexts: ['link']
  });

  // Context menu for video pages (e.g. YouTube, media pages)
  chrome.contextMenus.create({
    id: '0wn-download-page',
    title: 'Download Media with 0wn',
    contexts: ['page', 'video', 'audio']
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === '0wn-download-link' && info.linkUrl) {
    sendTo0wn(info.linkUrl, tab?.title);
  } else if (info.menuItemId === '0wn-download-page') {
    const targetUrl = info.srcUrl || info.pageUrl || tab?.url;
    if (targetUrl) {
      sendTo0wn(targetUrl, tab?.title);
    }
  }
});

// Shortcut listener: Alt+P
chrome.commands.onCommand.addListener((command) => {
  if (command === 'download-current-tab') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.url) {
        sendTo0wn(tabs[0].url, tabs[0].title);
      }
    });
  }
});

// Runtime messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'sendDownload') {
    sendTo0wn(request.url, request.title, request.quality)
      .then((data) => sendResponse({ success: true, data }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // Keep message channel open for async response
  }
});
