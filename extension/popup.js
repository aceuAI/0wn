document.addEventListener('DOMContentLoaded', async () => {
  const pageTitle = document.getElementById('pageTitle');
  const pageUrl = document.getElementById('pageUrl');
  const typeBadge = document.getElementById('typeBadge');
  const qualitySelect = document.getElementById('qualitySelect');
  const downloadBtn = document.getElementById('downloadBtn');
  const statusMsg = document.getElementById('statusMsg');

  let currentTab = null;

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0]) {
      currentTab = tabs[0];
      pageTitle.textContent = currentTab.title || 'Untitled Page';
      pageUrl.textContent = currentTab.url || '';

      const isYouTube = /(?:youtube\.com\/(?:watch|shorts|embed)|youtu\.be\/)/i.test(currentTab.url || '');
      if (isYouTube) {
        typeBadge.textContent = 'YouTube Video';
        typeBadge.className = 'badge yt';
      } else {
        typeBadge.textContent = 'Web Download';
        typeBadge.className = 'badge';
      }
    }
  } catch (e) {
    pageTitle.textContent = 'Could not read tab';
  }

  downloadBtn.addEventListener('click', () => {
    if (!currentTab || !currentTab.url) return;

    downloadBtn.disabled = true;
    downloadBtn.textContent = 'Sending...';
    statusMsg.className = 'status';
    statusMsg.textContent = '';

    chrome.runtime.sendMessage(
      {
        action: 'sendDownload',
        url: currentTab.url,
        title: currentTab.title,
        quality: qualitySelect.value
      },
      (res) => {
        downloadBtn.disabled = false;
        downloadBtn.textContent = 'Send to 0wn';

        if (res && res.success) {
          statusMsg.className = 'status success';
          statusMsg.textContent = '✓ Sent to 0wn successfully!';
          setTimeout(() => window.close(), 1200);
        } else {
          statusMsg.className = 'status error';
          statusMsg.textContent = '✗ ' + (res?.error || 'Failed to connect to 0wn');
        }
      }
    );
  });
});
