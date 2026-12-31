import fallbackChangelog from './changelog.json';

const DISMISSED_KEY = 'zhhf.notice.dismissedVersion';

function readStorage(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

async function loadChangelog() {
  try {
    const res = await fetch('/changelog.json', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data && data.version && Array.isArray(data.items)) return data;
    }
  } catch {}
  return fallbackChangelog;
}

export async function initNotice() {
  if (document.getElementById('zhhfNoticeOverlay')) return;
  const changelog = await loadChangelog();
  if (!changelog || !changelog.version || document.getElementById('zhhfNoticeOverlay')) return;

  const style = document.createElement('style');
  style.textContent = `
    #zhhfNoticeOverlay {
      position: fixed;
      inset: 0;
      z-index: 9;
      display: grid;
      place-items: center;
      padding: 16px;
      background: rgba(16, 40, 48, 0.36);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      font: 14px/1.6 "Microsoft YaHei UI", "PingFang SC", sans-serif;
      color: #17343e;
    }
    #zhhfNoticeOverlay[hidden] { display: none !important; }
    #zhhfNoticeCard {
      width: min(400px, 100%);
      max-height: calc(100dvh - 32px);
      overflow: auto;
      background: #fffffffa;
      border: 1px solid #cce2dc;
      border-radius: 16px;
      box-shadow: 0 18px 48px rgba(8, 32, 40, 0.26);
      padding: 18px 20px 16px;
      animation: zhhfNoticeIn 0.2s ease-out;
    }
    @keyframes zhhfNoticeIn {
      from { opacity: 0; transform: translateY(8px) scale(0.98); }
      to   { opacity: 1; transform: translateY(0) scale(1); }
    }
    .zn-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 12px;
    }
    .zn-title-wrap {
      display: flex;
      align-items: baseline;
      gap: 8px;
    }
    .zn-title {
      font-size: 18px;
      font-weight: 700;
      color: #12333d;
      margin: 0;
    }
    .zn-date {
      font-size: 12px;
      color: #627c84;
    }
    .zn-close {
      width: 30px;
      height: 30px;
      padding: 0;
      border-radius: 8px;
      font-size: 19px;
      line-height: 1;
      color: #627c84;
      display: grid;
      place-items: center;
      flex: none;
    }
    .zn-close:hover { background: #e8f3f1; color: #005f59; }
    .zn-list {
      margin: 0;
      padding: 11px 14px 11px 28px;
      background: #f3f9f8;
      border: 1px solid #d9ebe6;
      border-radius: 10px;
      color: #1c3d47;
      font-size: 14px;
    }
    .zn-list li { margin: 5px 0; }
    .zn-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-top: 15px;
    }
    .zn-check {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      color: #4f6b73;
      cursor: pointer;
      user-select: none;
    }
    .zn-check input {
      width: 15px;
      height: 15px;
      margin: 0;
      accent-color: #006c60;
      cursor: pointer;
    }
    .zn-ok {
      padding: 8px 24px;
      border-radius: 9px;
      font-size: 14px;
      font-weight: 600;
      background: #006c60;
      color: #fff;
      cursor: pointer;
    }
    .zn-ok:hover { background: #00564c; }
    #zhhfNoticeReopen {
      padding: 2px 6px;
      margin-left: 4px;
      border-radius: 5px;
      color: #006861;
      font-weight: 600;
    }
    #zhhfNoticeReopen:hover { background: #dff3ee; }
  `;
  document.head.appendChild(style);

  const itemsHtml = (changelog.items || [])
    .map((line) => `<li>${esc(line)}</li>`)
    .join('');

  const overlay = document.createElement('div');
  overlay.id = 'zhhfNoticeOverlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'zhhfNoticeTitle');
  overlay.hidden = true;
  overlay.innerHTML = `
    <div id="zhhfNoticeCard">
      <div class="zn-head">
        <div class="zn-title-wrap">
          <h2 class="zn-title" id="zhhfNoticeTitle">最近更新</h2>
          ${changelog.date ? `<span class="zn-date">${esc(changelog.date)}</span>` : ''}
        </div>
        <button type="button" class="zn-close" id="znCloseX" aria-label="关闭">×</button>
      </div>
      ${itemsHtml ? `<ul class="zn-list">${itemsHtml}</ul>` : ''}
      <div class="zn-bar">
        <label class="zn-check">
          <input type="checkbox" id="znDontShow">
          <span>本次更新不再弹出</span>
        </label>
        <button type="button" class="zn-ok" id="znOk">知道了</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const checkbox = overlay.querySelector('#znDontShow');
  const show = () => {
    checkbox.checked = readStorage(DISMISSED_KEY) === String(changelog.version);
    overlay.hidden = false;
  };
  const closeSimple = () => {
    overlay.hidden = true;
  };
  const closeConfirm = () => {
    if (checkbox.checked) {
      writeStorage(DISMISSED_KEY, String(changelog.version));
    } else if (readStorage(DISMISSED_KEY) === String(changelog.version)) {
      writeStorage(DISMISSED_KEY, '');
    }
    overlay.hidden = true;
  };

  overlay.querySelector('#znCloseX').onclick = closeSimple;
  overlay.querySelector('#znOk').onclick = closeConfirm;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeSimple();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !overlay.hidden) closeSimple();
  });

  const credit = document.getElementById('credit');
  if (credit && !document.getElementById('zhhfNoticeReopen')) {
    const reopen = document.createElement('button');
    reopen.type = 'button';
    reopen.id = 'zhhfNoticeReopen';
    reopen.textContent = '更新公告';
    reopen.onclick = show;
    credit.appendChild(reopen);
  }

  if (readStorage(DISMISSED_KEY) === String(changelog.version)) return;

  const cover = document.getElementById('cover');
  if (!cover || cover.hidden || getComputedStyle(cover).display === 'none' || getComputedStyle(cover).opacity === '0') {
    setTimeout(show, 250);
    return;
  }
  const timer = setInterval(() => {
    const styleNow = getComputedStyle(cover);
    if (!cover.isConnected || cover.hidden || styleNow.display === 'none' || styleNow.opacity === '0') {
      clearInterval(timer);
      setTimeout(show, 250);
    }
  }, 200);
}
