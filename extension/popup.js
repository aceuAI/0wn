const SERVER_URL = 'http://127.0.0.1:6800';

document.addEventListener('DOMContentLoaded', async () => {
  const pageTitle = document.getElementById('pageTitle');
  const pageUrl = document.getElementById('pageUrl');
  const typeBadge = document.getElementById('typeBadge');
  const qualitySelect = document.getElementById('qualitySelect');
  const downloadBtn = document.getElementById('downloadBtn');
  const statusMsg = document.getElementById('statusMsg');
  const connState = document.getElementById('connState');
  const destFolder = document.getElementById('destFolder');

  let currentTab = null;
  let settings = null;
  let isYouTube = false;

  const shortPath = (target) => {
    if (!target) return '—';
    const parts = String(target).split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : target;
  };

  const updateDestination = () => {
    if (!settings) return;
    const quality = qualitySelect.value;
    const target =
      isYouTube && quality === 'audio'
        ? settings.folders.audio
        : isYouTube
          ? settings.folders.video
          : /^magnet:|\.torrent(\?|$)/i.test(currentTab?.url || '')
            ? settings.folders.torrents
            : settings.folders.files;

    destFolder.textContent = `Saves to: ${shortPath(target)}`;
    destFolder.title = target;
  };

  const loadSettings = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    try {
      const res = await fetch(`${SERVER_URL}/api/settings`, { signal: controller.signal });
      if (!res.ok) throw new Error('offline');
      settings = await res.json();

      connState.textContent = 'Connected';
      connState.className = 'conn on';

      if (settings.preferredQuality) {
        qualitySelect.value = settings.preferredQuality;
      }
      updateDestination();
    } catch {
      connState.textContent = 'Offline';
      connState.className = 'conn off';
      destFolder.textContent = 'Saves to: start 0wn to see the folder';
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0]) {
      currentTab = tabs[0];
      pageTitle.textContent = currentTab.title || 'Untitled Page';
      pageUrl.textContent = currentTab.url || '';

      isYouTube = /(?:youtube\.com\/(?:watch|shorts|embed)|youtu\.be\/)/i.test(currentTab.url || '');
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

  await loadSettings();

  qualitySelect.addEventListener('change', updateDestination);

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
          const folder = res.data?.saveFolder ? ` → ${shortPath(res.data.saveFolder)}` : '';
          statusMsg.className = 'status success';
          statusMsg.textContent = `✓ Sent to 0wn${folder}`;
          setTimeout(() => window.close(), 1400);
        } else {
          statusMsg.className = 'status error';
          statusMsg.textContent = '✗ ' + (res?.error || 'Failed to connect to 0wn');
        }
      }
    );
  });
});
