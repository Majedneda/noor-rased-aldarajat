// عند النقر على أيقونة الإضافة: افتح/أغلق اللوحة داخل صفحة نور.
// إن كانت الصفحة مفتوحة قبل تثبيت الإضافة، تُحقن الملفات هنا تلقائياً.
const NOOR = /^https:\/\/noor\.moe\.gov\.sa\/Noor\/EduWaveEducational\//;

function flagBadge(tabId, text) {
  chrome.action.setBadgeBackgroundColor({ color: '#b3261e' });
  chrome.action.setBadgeText({ tabId, text });
  setTimeout(() => chrome.action.setBadgeText({ tabId, text: '' }), 3500);
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;
  if (!tab.url || !NOOR.test(tab.url)) { flagBadge(tab.id, '!'); return; }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'nge-toggle' });
  } catch (e) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/xlsx.full.min.js', 'content.js'] });
      await new Promise((r) => setTimeout(r, 400));
      await chrome.tabs.sendMessage(tab.id, { type: 'nge-toggle' });
    } catch (e2) {
      flagBadge(tab.id, 'خطأ');
    }
  }
});

// فتح نافذة صغيرة لربط ملف إكسل متزامن (OneDrive) أو قراءته؛ اختيار الملف يحتاج صفحة تابعة للإضافة.
chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
  if (!m || m.type !== 'nge-open-link') return;
  if (!sender || sender.id !== chrome.runtime.id || !sender.tab || !NOOR.test(sender.tab.url || '')) return;
  const mode = m.mode === 'pick' ? 'pick' : 'read';
  const req = String(m.req || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
  const url = chrome.runtime.getURL('link.html') + `?req=${req}&mode=${mode}`;
  chrome.windows.create({ url, type: 'popup', width: 480, height: 380 }, () => {
    sendResponse({ ok: !chrome.runtime.lastError });
  });
  return true;
});
