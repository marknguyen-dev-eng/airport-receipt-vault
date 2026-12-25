import {
  GEMINI_GEM_PROMPT,
  buildDuplicateKey,
  formatCopyAmount,
  formatDisplayDate,
  formatPlainTextArchive,
  getDeadlineInfo,
  normalizeAmount,
  normalizeDate,
  normalizeReceiptNo,
  normalizeTime,
  parseGeminiInput,
  sortReceipts,
} from './parser.js';
import {
  compressImageFile,
  deletePhotoBlob,
  getPhotoBlob,
  loadCopiedSession,
  loadReceipts,
  loadTheme,
  saveCopiedSession,
  savePhotoBlob,
  saveReceipts,
  saveTheme,
} from './storage.js';

const state = {
  receipts: loadReceipts(),
  tab: 'pending', // 'pending' | 'claimed'
  sortOrder: {
    pending: 'oldest',
    claimed: 'newest',
  },
  query: '',
  expandedIds: new Set(),
  copiedMap: loadCopiedSession(), // { [receiptId]: { merchant: true, ... } }
  attachTargetId: null,
  previewPhotoReceiptId: null,
};

const els = {
  kpiPending: document.getElementById('kpi-pending'),
  kpiUrgent: document.getElementById('kpi-urgent'),
  kpiUrgentCard: document.getElementById('kpi-urgent-card'),
  kpiAmount: document.getElementById('kpi-amount'),
  tabPending: document.getElementById('tab-pending'),
  tabClaimed: document.getElementById('tab-claimed'),
  countPending: document.getElementById('count-pending'),
  countClaimed: document.getElementById('count-claimed'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  btnSort: document.getElementById('btn-sort'),
  sortLabel: document.getElementById('sort-label'),
  receiptList: document.getElementById('receipt-list'),

  desktopImportInput: document.getElementById('desktop-import-input'),
  sheetImportInput: document.getElementById('sheet-import-input'),

  editForm: document.getElementById('edit-form'),
  editTitle: document.getElementById('modal-edit-title'),
  editId: document.getElementById('edit-id'),
  editMerchant: document.getElementById('edit-merchant'),
  editDate: document.getElementById('edit-date'),
  editTime: document.getElementById('edit-time'),
  editAmount: document.getElementById('edit-amount'),
  editReceiptNo: document.getElementById('edit-receipt-no'),
  editPayment: document.getElementById('edit-payment'),
  editNote: document.getElementById('edit-note'),

  gemPromptPreview: document.getElementById('gem-prompt-preview'),
  inputImportJson: document.getElementById('input-import-json'),
  inputAttachPhoto: document.getElementById('input-attach-photo'),
  photoPreviewImg: document.getElementById('photo-preview-img'),
  btnDownloadPhoto: document.getElementById('btn-download-photo'),

  iconThemeSun: document.getElementById('icon-theme-sun'),
  iconThemeMoon: document.getElementById('icon-theme-moon'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', isError);
  els.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 2400);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `r_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

async function copyText(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 使用後備複製方法
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* 主題控制 */
function resolveEffectiveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(pref) {
  const effective = resolveEffectiveTheme(pref);
  document.documentElement.setAttribute('data-theme', effective);
  els.iconThemeSun.toggleAttribute('hidden', effective !== 'dark');
  els.iconThemeMoon.toggleAttribute('hidden', effective === 'dark');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', effective === 'dark' ? '#0b0c0f' : '#ffffff');
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  saveTheme(next);
  applyTheme(next);
}

/* Modal 控制 */
function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = false;
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = true;
}

function closeAllModals() {
  document.querySelectorAll('.modal-backdrop').forEach((m) => {
    m.hidden = true;
  });
}

function persistReceipts(nextReceipts) {
  if (!saveReceipts(nextReceipts)) {
    showToast('儲存失敗（裝置空間可能不足），請先匯出備份', true);
    return false;
  }
  state.receipts = nextReceipts;
  return true;
}

/* 匯入與去重 */
function importFromText(rawText) {
  const parsed = parseGeminiInput(rawText);
  if (parsed.error || parsed.items.length === 0) {
    showToast(parsed.error || '未能解析單據資料', true);
    return { added: 0, skipped: 0, ok: false };
  }

  const existingKeys = new Set(state.receipts.map(buildDuplicateKey));
  const nextReceipts = [...state.receipts];
  let added = 0;
  let skipped = 0;
  const now = Date.now();
  const newlyAddedIds = [];

  for (const item of parsed.items) {
    const key = buildDuplicateKey(item);
    if (existingKeys.has(key)) {
      skipped += 1;
      continue;
    }
    existingKeys.add(key);
    const record = {
      id: generateId(),
      ...item,
      status: 'pending',
      hasPhoto: false,
      createdAt: now + added,
    };
    nextReceipts.push(record);
    newlyAddedIds.push(record.id);
    added += 1;
  }

  if (added > 0) {
    if (!persistReceipts(nextReceipts)) {
      return { added: 0, skipped, ok: false };
    }
    state.tab = 'pending';
    // 單筆匯入自動展開方便立即複製；多筆匯入維持緊湊列表
    if (added === 1) {
      state.expandedIds.add(newlyAddedIds[0]);
    }
    render();
  }

  if (added > 0 && skipped > 0) {
    showToast(`已匯入 ${added} 張，略過 ${skipped} 張重複`);
  } else if (added > 0) {
    showToast(`已匯入 ${added} 張單據`);
  } else {
    showToast(`全部 ${skipped} 張單據已存在，未重複新增`);
  }
  return { added, skipped, ok: true };
}

async function readClipboardAndImport(fallbackTextarea) {
  try {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      throw new Error('no-clipboard-read');
    }
    const text = await navigator.clipboard.readText();
    if (!text || !text.trim()) {
      showToast('剪貼板目前是空的', true);
      return;
    }
    const res = importFromText(text);
    if (res.ok) {
      if (fallbackTextarea) fallbackTextarea.value = '';
      closeModal('modal-import');
    } else if (fallbackTextarea) {
      fallbackTextarea.value = text;
    }
  } catch {
    if (fallbackTextarea) {
      fallbackTextarea.focus();
    }
    showToast('請於下方輸入框點一下「貼上」再按解析');
  }
}

/* 渲染介面 */
function render() {
  const now = new Date();
  const pendingAll = state.receipts.filter((r) => r.status !== 'claimed');
  const claimedAll = state.receipts.filter((r) => r.status === 'claimed');

  let urgentCount = 0;
  let expiredCount = 0;
  let pendingTotal = 0;

  for (const r of pendingAll) {
    pendingTotal += Number.parseFloat(r.amount) || 0;
    const dl = getDeadlineInfo(r.date, now);
    if (dl.level === 'urgent') urgentCount += 1;
    if (dl.level === 'expired') expiredCount += 1;
  }

  els.kpiPending.textContent = `${pendingAll.length} 張`;
  els.kpiUrgent.textContent = expiredCount > 0 ? `${urgentCount + expiredCount} 張` : `${urgentCount} 張`;
  els.kpiUrgentCard.classList.toggle('is-danger', expiredCount > 0);
  els.kpiUrgentCard.classList.toggle('is-warn', expiredCount === 0 && urgentCount > 0);
  els.kpiAmount.textContent = `HK$${pendingTotal.toLocaleString('en-US', {
    minimumFractionDigits: pendingTotal % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

  els.countPending.textContent = String(pendingAll.length);
  els.countClaimed.textContent = String(claimedAll.length);
  els.tabPending.setAttribute('aria-selected', state.tab === 'pending' ? 'true' : 'false');
  els.tabClaimed.setAttribute('aria-selected', state.tab === 'claimed' ? 'true' : 'false');

  const currentOrder = state.sortOrder[state.tab];
  els.sortLabel.textContent = currentOrder === 'oldest' ? '最舊優先' : '最新優先';

  const sourceList = state.tab === 'pending' ? pendingAll : claimedAll;
  const q = state.query.trim().toLowerCase();
  const filtered = q
    ? sourceList.filter((r) =>
        `${r.merchant} ${r.receiptNo} ${r.date} ${formatDisplayDate(r.date)} ${r.payment} ${r.amount} ${r.note}`
          .toLowerCase()
          .includes(q)
      )
    : sourceList;

  const sorted = sortReceipts(filtered, currentOrder);

  if (sorted.length === 0) {
    renderEmptyState(Boolean(q));
    return;
  }

  els.receiptList.innerHTML = sorted.map((r) => renderReceiptCard(r, now)).join('');
}

function renderEmptyState(isSearch) {
  if (isSearch) {
    els.receiptList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        </div>
        <p class="empty-title">搵唔到符合「${escapeHtml(state.query)}」嘅單據</p>
        <div class="empty-actions">
          <button class="btn" type="button" data-action="clear-search">清除搜尋</button>
        </div>
      </div>
    `;
    return;
  }

  if (state.tab === 'claimed') {
    els.receiptList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>
        </div>
        <p class="empty-title">暫時未有已儲分紀錄</p>
      </div>
    `;
    return;
  }

  els.receiptList.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/></svg>
      </div>
      <p class="empty-title">尚無待儲分單據</p>
      <div class="empty-actions">
        <button class="btn btn-primary" type="button" data-action="open-import">從 Gemini 貼上匯入</button>
        <button class="btn" type="button" data-action="open-add">手動新增</button>
      </div>
    </div>
  `;
}

function renderReceiptCard(r, now) {
  const expanded = state.expandedIds.has(r.id);
  const dl = getDeadlineInfo(r.date, now);
  const copiedFields = state.copiedMap[r.id] || {};

  let badgeClass = 'badge-ok';
  let badgeText = dl.label;
  if (r.status === 'claimed') {
    badgeClass = 'badge-claimed';
    badgeText = '已儲分';
  } else if (dl.level === 'expired') {
    badgeClass = 'badge-expired';
  } else if (dl.level === 'urgent' || dl.level === 'unknown') {
    badgeClass = 'badge-urgent';
  } else if (dl.level === 'soon') {
    badgeClass = 'badge-soon';
  }

  const amountCopy = formatCopyAmount(r.amount);
  const amountDisplay = amountCopy ? `HK$${amountCopy}` : 'HK$0';
  const dateDisplay = formatDisplayDate(r.date);
  const photoSearchQuery = [dateDisplay, amountCopy].filter(Boolean).join(' ');
  const cardExpiredClass = r.status !== 'claimed' && dl.level === 'expired' ? ' is-expired-card' : '';

  const copyPill = (field, label, displayVal, copyVal, options = {}) => {
    const { isMono = false, isWide = false } = options;
    const empty = !copyVal;
    const isCopied = Boolean(copiedFields[field]);
    return `
      <button
        type="button"
        class="copy-pill${isCopied ? ' is-copied' : ''}${empty ? ' is-empty' : ''}${isWide ? ' copy-pill-wide' : ''}"
        data-action="copy-field"
        data-id="${escapeHtml(r.id)}"
        data-field="${field}"
        data-value="${escapeHtml(copyVal)}"
        ${empty ? 'disabled' : ''}
      >
        <span class="copy-pill-head">
          <span class="copy-pill-label">${escapeHtml(label)}</span>
          <span class="copy-pill-state">${isCopied ? '已複製 ✓' : empty ? '未填' : '複製'}</span>
        </span>
        <span class="copy-pill-val${isMono ? ' mono' : ''}">${escapeHtml(displayVal || '—')}</span>
      </button>
    `;
  };

  return `
    <article class="receipt-card${expanded ? ' is-expanded' : ''}${cardExpiredClass}" data-card-id="${escapeHtml(r.id)}">
      <button
        type="button"
        class="receipt-summary"
        data-action="toggle-expand"
        data-id="${escapeHtml(r.id)}"
        aria-expanded="${expanded ? 'true' : 'false'}"
      >
        <div class="receipt-left">
          <div class="receipt-merchant-row">
            <span class="receipt-merchant">${escapeHtml(r.merchant)}</span>
            ${r.note ? '<span class="mini-flag" title="需人工核對">⚠️</span>' : ''}
            ${r.hasPhoto ? '<span class="mini-flag" title="已附本機相片">🖼️</span>' : ''}
          </div>
          <div class="receipt-meta tabular">
            <span>${escapeHtml(dateDisplay || '未填日期')}${r.time ? ' ' + escapeHtml(r.time) : ''}</span>
            <span>·</span>
            <span>${escapeHtml(r.payment || '未標示')}</span>
            ${r.receiptNo ? `<span>·</span><span class="mono">#${escapeHtml(r.receiptNo)}</span>` : ''}
          </div>
        </div>
        <div class="receipt-right">
          <span class="receipt-amount tabular">${escapeHtml(amountDisplay)}</span>
          <div class="receipt-right-sub">
            <span class="badge ${badgeClass} tabular">${escapeHtml(badgeText)}</span>
            <svg class="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
          </div>
        </div>
      </button>

      ${
        expanded
          ? `
        <div class="receipt-body">
          ${
            r.note
              ? `<div class="note-banner"><span>⚠️</span><span>${escapeHtml(r.note)}</span></div>`
              : ''
          }
          <div class="copy-grid">
            ${copyPill('merchant', '商戶名', r.merchant, r.merchant)}
            ${copyPill('date', '購買日期', dateDisplay, dateDisplay, { isMono: true })}
            ${copyPill('amount', '實付金額', amountCopy || '0', amountCopy, { isMono: true })}
            ${copyPill('photoSearch', '相片搜尋', photoSearchQuery, photoSearchQuery, { isMono: true })}
          </div>

          <div class="card-actions">
            <div class="card-actions-left">
              ${
                r.hasPhoto
                  ? `<button type="button" class="btn btn-sm" data-action="view-photo" data-id="${escapeHtml(r.id)}">檢視相片</button>`
                  : `<button type="button" class="btn btn-sm" data-action="attach-photo" data-id="${escapeHtml(r.id)}">附加相片</button>`
              }
              <button type="button" class="btn btn-sm" data-action="edit-receipt" data-id="${escapeHtml(r.id)}">編輯</button>
              <button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-receipt" data-id="${escapeHtml(r.id)}">刪除</button>
            </div>
            ${
              r.status === 'claimed'
                ? `<button type="button" class="btn btn-sm" data-action="toggle-status" data-id="${escapeHtml(r.id)}">移回待儲分</button>`
                : `<button type="button" class="btn btn-success btn-sm" data-action="toggle-status" data-id="${escapeHtml(r.id)}">標記已儲分 ✓</button>`
            }
          </div>
        </div>
      `
          : ''
      }
    </article>
  `;
}

/* 開啟新增／編輯表單 */
function openEditModal(receipt = null) {
  if (receipt) {
    els.editTitle.textContent = '編輯單據';
    els.editId.value = receipt.id;
    els.editMerchant.value = receipt.merchant || '';
    els.editDate.value = receipt.date || '';
    els.editTime.value = receipt.time || '';
    els.editAmount.value = receipt.amount || '';
    els.editReceiptNo.value = receipt.receiptNo || '';
    els.editPayment.value = receipt.payment || '';
    els.editNote.value = receipt.note || '';
  } else {
    els.editTitle.textContent = '手動新增單據';
    els.editId.value = '';
    els.editMerchant.value = '';
    els.editDate.value = getTodayStr();
    els.editTime.value = '';
    els.editAmount.value = '';
    els.editReceiptNo.value = '';
    els.editPayment.value = '';
    els.editNote.value = '';
  }
  openModal('modal-edit');
  setTimeout(() => els.editMerchant.focus(), 60);
}

/* 匯出與還原 */
function exportPlainTextFile() {
  if (state.receipts.length === 0) {
    showToast('目前無單據可匯出', true);
    return;
  }
  const content = formatPlainTextArchive(state.receipts, new Date());
  triggerDownload(`airport-receipts-${getTodayStr()}.txt`, content, 'text/plain;charset=utf-8');
  showToast('已下載純文字夾 (.txt)');
}

async function copyPlainTextArchive() {
  if (state.receipts.length === 0) {
    showToast('目前無單據可複製', true);
    return;
  }
  const content = formatPlainTextArchive(state.receipts, new Date());
  const ok = await copyText(content);
  showToast(ok ? '已複製整份純文字清單' : '複製失敗', !ok);
}

function exportJsonBackup() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    receipts: state.receipts.map(({ hasPhoto, ...rest }) => ({ ...rest, hasPhoto: false })),
  };
  triggerDownload(
    `airport-receipts-backup-${getTodayStr()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8'
  );
  showToast('已下載 JSON 備份檔');
}

function handleJsonRestore(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || '{}'));
      const list = Array.isArray(parsed) ? parsed : parsed.receipts;
      if (!Array.isArray(list)) {
        showToast('備份檔格式無效', true);
        return;
      }
      const existingKeys = new Set(state.receipts.map(buildDuplicateKey));
      const usedIds = new Set(state.receipts.map((r) => r.id));
      const nextReceipts = [...state.receipts];
      let added = 0;
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
        const safeId = rawId && !usedIds.has(rawId) ? rawId : generateId();
        const item = {
          id: safeId,
          merchant: String(raw.merchant || '未命名商戶').trim(),
          date: normalizeDate(raw.date || ''),
          time: normalizeTime(raw.time || ''),
          amount: normalizeAmount(raw.amount || ''),
          receiptNo: normalizeReceiptNo(raw.receiptNo || ''),
          payment: String(raw.payment || '未標示').trim(),
          note: String(raw.note || '').trim(),
          status: raw.status === 'claimed' ? 'claimed' : 'pending',
          hasPhoto: false,
          createdAt: Number(raw.createdAt) || Date.now(),
        };
        const key = buildDuplicateKey(item);
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        usedIds.add(safeId);
        nextReceipts.push(item);
        added += 1;
      }
      if (!persistReceipts(nextReceipts)) return;
      render();
      closeModal('modal-export');
      showToast(`已還原合併 ${added} 張單據`);
    } catch {
      showToast('讀取 JSON 備份失敗', true);
    }
  };
  reader.readAsText(file);
}

/* 事件綁定 */
function bindEvents() {
  // 頂部功能掣
  document.getElementById('btn-open-info').addEventListener('click', () => openModal('modal-info'));
  document.getElementById('btn-open-export').addEventListener('click', () => openModal('modal-export'));
  document.getElementById('btn-toggle-theme').addEventListener('click', toggleTheme);

  // 分頁與排序
  els.tabPending.addEventListener('click', () => {
    state.tab = 'pending';
    render();
  });
  els.tabClaimed.addEventListener('click', () => {
    state.tab = 'claimed';
    render();
  });
  els.btnSort.addEventListener('click', () => {
    const cur = state.sortOrder[state.tab];
    state.sortOrder[state.tab] = cur === 'oldest' ? 'newest' : 'oldest';
    render();
  });

  // 搜尋
  els.searchInput.addEventListener('input', () => {
    state.query = els.searchInput.value;
    els.searchClear.hidden = !state.query;
    render();
  });
  els.searchClear.addEventListener('click', () => {
    state.query = '';
    els.searchInput.value = '';
    els.searchClear.hidden = true;
    render();
  });

  // 桌面側欄操作
  document.getElementById('btn-desktop-add').addEventListener('click', () => openEditModal(null));
  document.getElementById('btn-desktop-clipboard').addEventListener('click', () =>
    readClipboardAndImport(els.desktopImportInput)
  );
  document.getElementById('btn-desktop-import').addEventListener('click', () => {
    const res = importFromText(els.desktopImportInput.value);
    if (res.ok) els.desktopImportInput.value = '';
  });
  document.getElementById('btn-desktop-txt').addEventListener('click', exportPlainTextFile);
  document.getElementById('btn-desktop-copy-gem').addEventListener('click', async () => {
    const ok = await copyText(GEMINI_GEM_PROMPT);
    showToast(ok ? '已複製 Gemini 技能指令' : '複製失敗', !ok);
  });

  // 手機底部操作列
  document.getElementById('btn-mobile-import').addEventListener('click', () => {
    openModal('modal-import');
  });
  document.getElementById('btn-mobile-add').addEventListener('click', () => openEditModal(null));

  // Modal 匯入
  document.getElementById('btn-sheet-clipboard').addEventListener('click', () =>
    readClipboardAndImport(els.sheetImportInput)
  );
  document.getElementById('btn-sheet-import').addEventListener('click', () => {
    const res = importFromText(els.sheetImportInput.value);
    if (res.ok) {
      els.sheetImportInput.value = '';
      closeModal('modal-import');
    }
  });

  // Modal 新增／編輯提交
  els.editForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = els.editId.value.trim();
    const merchant = els.editMerchant.value.trim();
    const date = normalizeDate(els.editDate.value);
    const time = normalizeTime(els.editTime.value);
    const amount = normalizeAmount(els.editAmount.value);
    const receiptNo = normalizeReceiptNo(els.editReceiptNo.value);
    const payment = els.editPayment.value.trim() || '未標示';
    const note = els.editNote.value.trim();

    if (!merchant || !date || !amount) {
      showToast('請填寫商戶名稱、日期及有效金額', true);
      return;
    }

    const nextReceipts = [...state.receipts];
    let createdId = null;

    if (id) {
      const idx = nextReceipts.findIndex((r) => r.id === id);
      if (idx !== -1) {
        nextReceipts[idx] = {
          ...nextReceipts[idx],
          merchant,
          date,
          time,
          amount,
          receiptNo,
          payment,
          note,
        };
      }
    } else {
      const newRecord = {
        id: generateId(),
        merchant,
        date,
        time,
        amount,
        receiptNo,
        payment,
        note,
        status: 'pending',
        hasPhoto: false,
        createdAt: Date.now(),
      };
      nextReceipts.push(newRecord);
      createdId = newRecord.id;
    }

    if (!persistReceipts(nextReceipts)) return;
    if (createdId) {
      state.tab = 'pending';
      state.expandedIds.add(createdId);
      showToast('已新增單據');
    } else {
      showToast('已更新單據');
    }

    closeModal('modal-edit');
    render();
  });

  // Modal 資訊：複製 Gem 指令
  document.getElementById('btn-info-copy-gem').addEventListener('click', async () => {
    const ok = await copyText(GEMINI_GEM_PROMPT);
    showToast(ok ? '已複製 Gemini 技能指令' : '複製失敗', !ok);
  });

  // Modal 匯出／還原
  document.getElementById('btn-export-txt').addEventListener('click', exportPlainTextFile);
  document.getElementById('btn-copy-txt').addEventListener('click', copyPlainTextArchive);
  document.getElementById('btn-export-json').addEventListener('click', exportJsonBackup);
  document.getElementById('btn-import-json-trigger').addEventListener('click', () => {
    els.inputImportJson.value = '';
    els.inputImportJson.click();
  });
  els.inputImportJson.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleJsonRestore(file);
  });

  // 本機附加相片
  els.inputAttachPhoto.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    const targetId = state.attachTargetId;
    if (!file || !targetId) return;
    try {
      const dataUrl = await compressImageFile(file);
      await savePhotoBlob(targetId, dataUrl);
      const nextReceipts = state.receipts.map((r) =>
        r.id === targetId ? { ...r, hasPhoto: true } : r
      );
      if (persistReceipts(nextReceipts)) {
        render();
        showToast('已附加單據相片（僅存於本機）');
      }
    } catch {
      showToast('附加相片失敗（裝置空間可能不足）', true);
    } finally {
      state.attachTargetId = null;
      els.inputAttachPhoto.value = '';
    }
  });

  // 移除相片
  document.getElementById('btn-remove-photo').addEventListener('click', async () => {
    const id = state.previewPhotoReceiptId;
    if (!id) return;
    await deletePhotoBlob(id);
    const nextReceipts = state.receipts.map((r) =>
      r.id === id ? { ...r, hasPhoto: false } : r
    );
    persistReceipts(nextReceipts);
    render();
    state.previewPhotoReceiptId = null;
    closeModal('modal-photo');
    showToast('已移除相片');
  });

  // 單據列表事件委派
  els.receiptList.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const id = target.dataset.id;

    if (action === 'clear-search') {
      state.query = '';
      els.searchInput.value = '';
      els.searchClear.hidden = true;
      render();
      return;
    }
    if (action === 'open-import') {
      if (window.innerWidth >= 960) {
        els.desktopImportInput.focus();
      } else {
        openModal('modal-import');
      }
      return;
    }
    if (action === 'open-add') {
      openEditModal(null);
      return;
    }

    const receipt = state.receipts.find((r) => r.id === id);
    if (!receipt) return;

    if (action === 'toggle-expand') {
      if (state.expandedIds.has(id)) {
        state.expandedIds.delete(id);
      } else {
        state.expandedIds.add(id);
      }
      render();
      return;
    }

    if (action === 'copy-field') {
      const field = target.dataset.field;
      const val = target.dataset.value;
      const ok = await copyText(val);
      if (ok) {
        state.copiedMap[id] = { ...(state.copiedMap[id] || {}), [field]: true };
        saveCopiedSession(state.copiedMap);
        render();
        showToast(`已複製：${val}`);
      } else {
        showToast('複製失敗', true);
      }
      return;
    }

    if (action === 'toggle-status') {
      const nextStatus = receipt.status === 'claimed' ? 'pending' : 'claimed';
      const nextReceipts = state.receipts.map((r) =>
        r.id === id ? { ...r, status: nextStatus } : r
      );
      if (!persistReceipts(nextReceipts)) return;
      state.expandedIds.delete(id);
      render();
      showToast(nextStatus === 'claimed' ? '已標記為已儲分' : '已移回待儲分');
      return;
    }

    if (action === 'edit-receipt') {
      openEditModal(receipt);
      return;
    }

    if (action === 'delete-receipt') {
      if (!window.confirm(`確定刪除「${receipt.merchant}」這張單據？`)) return;
      const nextReceipts = state.receipts.filter((r) => r.id !== id);
      if (!persistReceipts(nextReceipts)) return;
      state.expandedIds.delete(id);
      delete state.copiedMap[id];
      saveCopiedSession(state.copiedMap);
      await deletePhotoBlob(id);
      render();
      showToast('已刪除單據');
      return;
    }

    if (action === 'attach-photo') {
      state.attachTargetId = id;
      els.inputAttachPhoto.click();
      return;
    }

    if (action === 'view-photo') {
      const blobUrl = await getPhotoBlob(id);
      if (!blobUrl) {
        const nextReceipts = state.receipts.map((r) =>
          r.id === id ? { ...r, hasPhoto: false } : r
        );
        persistReceipts(nextReceipts);
        render();
        showToast('本機相片已失效，請重新附加', true);
        return;
      }
      state.previewPhotoReceiptId = id;
      els.photoPreviewImg.src = blobUrl;
      els.btnDownloadPhoto.href = blobUrl;
      els.btnDownloadPhoto.download = `receipt-${receipt.date || 'photo'}.jpg`;
      openModal('modal-photo');
    }
  });

  // Modal 關閉掣、點擊背景與 ESC 鍵
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  // 系統主題變更即時同步（若設定為跟隨系統）
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (loadTheme() === 'system') applyTheme('system');
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // 本機開發預覽（127.0.0.1 / localhost）若附帶 ?nosw=1 可跳過 SW 方便即時熱更
  if (new URLSearchParams(window.location.search).get('nosw') === '1') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // 忽略本機非安全環境錯誤
    });
  });
}

function init() {
  applyTheme(loadTheme());
  els.gemPromptPreview.textContent = GEMINI_GEM_PROMPT;
  bindEvents();
  render();
  registerServiceWorker();
}

init();
