// Gemini Gem 系統指令（與產品方案對齊，供使用者一鍵複製貼入 Google Gemini App）
export const GEMINI_GEM_PROMPT = `你是「香港國際機場 HKairport Rewards 單據整理助手」。使用者會上傳 1 張或多張香港國際機場消費收據（亦可能夾雜信用卡／電子付款存根）。

請嚴格遵守以下規則分析圖片並輸出：
1. 欄位規則（每筆消費抽取 6 個核心欄位，另附選填警示 note）：
   - merchant：商戶名稱（優先保留單據上最清晰嘅店名，例如「翠華餐廳」或「Duty Zero by cdf」）
   - date：消費日期，格式 YYYY-MM-DD
   - time：交易時間，24 小時制 HH:MM（用於對照手機相簿搵原圖；若單據無顯示則填 ""）
   - amount：實付總金額純數字（HKD，例如 188.50；忽略小計、現金交付額、找贖或作廢項目）
   - receiptNo：單據／發票編號純字串（例如 Invoice No. / Receipt No. / Check No. / Bill No.，去除「No.」「#」等前綴）
   - payment：付款方式簡稱（例如「信用卡」「Apple Pay」「八達通」「支付寶」「微信支付」「現金」，可附尾 4 位如「Visa *1234」；無顯示則填 "未標示"）
   - note：僅在某欄位模糊、被遮擋或需人工覆核時填寫簡短警示（例如「單號最後兩位模糊，請對原圖」）；完全清晰則填 ""

2. 智能合併與防幻覺：
   - 若同批圖片中同時包含「商戶機印發票」及同一交易（日期、時間、金額一致）嘅「信用卡／電子支付簽帳存根」，請合併為 1 筆紀錄（單號取商戶發票，付款方式取簽帳存根）。
   - 看不清的字元切勿亂猜，直接填 "" 並在 note 註明。
   - 多張單據請按消費日期＋時間由舊到新排序。

3. 固定輸出格式（先給極簡核對清單，再附結構化資料塊）：
   第一段：每張單 1 行繁體中文摘要，讓使用者一眼核對銀碼同單號（若有 note 用 ⚠️ 標出）。
   第二段：立即附上 \`\`\`json 程式碼塊，內容為 JSON Array，欄位鍵名固定為 merchant, date, time, amount, receiptNo, payment, note，不加多餘註解。`;

export const CLAIM_WINDOW_DAYS = 14;

/**
 * 清理金額為純數字字串（保留小數點後兩位，若無法解析則回傳原清理字串）
 */
export function normalizeAmount(raw) {
  if (raw === null || raw === undefined) return '';
  const str = String(raw)
    .replace(/HKD|HK\$|\$|＄|元|港幣|,/gi, '')
    .trim();
  if (!str) return '';
  const match = str.match(/-?\d+(?:\.\d+)?/);
  if (!match) return '';
  const num = Number.parseFloat(match[0]);
  if (!Number.isFinite(num) || num < 0) return '';
  return num.toFixed(2);
}

/**
 * 將金額轉為精簡複製格式（去尾零至毫子／整數，如 41.50 → 41.5、68.00 → 68；保留真實兩位小數如 41.25）
 */
export function formatCopyAmount(raw) {
  const normalized = normalizeAmount(raw);
  if (!normalized) return '';
  return normalized.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

/**
 * 清理單據編號（僅於明確前綴後緊跟分隔符或空白時剝除，避免誤截如 NOV-2026-001）
 */
export function normalizeReceiptNo(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .trim()
    .replace(
      /^(?:(?:單據編號|發票編號|單號)\s*[:：#]?\s*|(?:receipt|invoice|check|bill)\s*no\.?\s*[:：#]\s*|(?:receipt|invoice|check|bill)\s*no\.?\s+|no\.\s*[:：#]?\s*|no\s*[:：#]\s*|no\s+(?=[A-Za-z0-9#])|#\s*)/i,
      ''
    )
    .trim();
}

function formatValidCalendarDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return '';
  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '';
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * 將標準 YYYY-MM-DD 轉為香港慣用及儲分表單所需的 DD/MM/YYYY 顯示與複製格式
 */
export function formatDisplayDate(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * 正規化日期至 YYYY-MM-DD（非法或不存在日期回傳空字串）
 */
export function normalizeDate(raw) {
  if (!raw) return '';
  const s = String(raw).trim();

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  let m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/);
  if (m) {
    return formatValidCalendarDate(m[1], m[2], m[3]);
  }

  // DD/MM/YYYY or DD-MM-YYYY (香港單據常見日/月/年)
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const day = b > 12 ? b : a;
    const month = b > 12 ? a : b;
    return formatValidCalendarDate(m[3], month, day);
  }

  return '';
}

/**
 * 正規化時間至 HH:MM（24 小時制，檢查時 0..23、分 0..59）
 */
export function normalizeTime(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return '';
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = m[3] !== undefined ? Number(m[3]) : 0;
  const meridiem = m[4] ? m[4].toUpperCase() : '';
  if (minute < 0 || minute > 59 || second < 0 || second > 59) return '';
  if (meridiem) {
    if (hour < 1 || hour > 12) return '';
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
  } else if (hour < 0 || hour > 23) {
    return '';
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * 將單一來源物件整理為標準收據資料結構
 */
export function normalizeReceiptItem(item) {
  if (!item || typeof item !== 'object') return null;

  const merchant = String(
    item.merchant ?? item.store ?? item.shop ?? item.商戶 ?? item.商戶名稱 ?? item.舖頭 ?? ''
  ).trim();
  const date = normalizeDate(item.date ?? item.消費日期 ?? item.日期 ?? '');
  const time = normalizeTime(item.time ?? item.交易時間 ?? item.時間 ?? '');
  const amount = normalizeAmount(item.amount ?? item.total ?? item.實付金額 ?? item.消費金額 ?? item.金額 ?? '');
  const receiptNo = normalizeReceiptNo(
    item.receiptNo ?? item.receipt_no ?? item.invoiceNo ?? item.invoice_no ?? item.單據編號 ?? item.單號 ?? ''
  );
  const payment = String(
    item.payment ?? item.paymentMethod ?? item.payment_method ?? item.付款方式 ?? ''
  ).trim() || '未標示';
  const note = String(item.note ?? item.remark ?? item.備註 ?? item.警示 ?? '').trim();

  if (!merchant && !amount && !receiptNo) return null;

  return {
    merchant: merchant || '未命名商戶',
    date,
    time,
    amount,
    receiptNo,
    payment,
    note,
  };
}

/**
 * 嘗試從字串抽出 JSON 陣列或物件（無視 Gemini 前後對話文字）
 */
function extractJsonPayload(text) {
  // 1. 優先匹配 ```json ... ``` 或 ``` ... ``` 程式碼塊
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fencedRegex.exec(text)) !== null) {
    const candidate = match[1].trim();
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.receipts)) return parsed.receipts;
        return [parsed];
      }
    } catch {
      // 繼續嘗試下一個程式碼塊
    }
  }

  // 2. 嘗試直接解析整段文字
  const trimmed = text.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object') {
        return Array.isArray(parsed.receipts) ? parsed.receipts : [parsed];
      }
    } catch {
      // 交給下一步括號掃描
    }
  }

  // 3. 在混雜文字中掃描最外層 [...] 或 {...}
  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    try {
      const parsed = JSON.parse(text.slice(firstBracket, lastBracket + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // 忽略並繼續
    }
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object') {
        return Array.isArray(parsed.receipts) ? parsed.receipts : [parsed];
      }
    } catch {
      // 轉由純文字後備解析
    }
  }

  return null;
}

/**
 * 純文字後備解析：支援 Gemini 摘要行，例如：
 * 1. 雲端咖啡館｜2026-12-20 08:42｜HK$68.00｜單號 INV-88412｜Apple Pay ⚠️ 單號模糊
 */
function parseFallbackSummaryLines(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.includes('｜') || l.includes('|'));

  const results = [];
  for (const line of lines) {
    // 跳過 Markdown 表格分隔線與標題列
    if (/^\|?[-:\s|]+\|?$/.test(line)) continue;
    if (/商戶|merchant/i.test(line) && /金額|amount/i.test(line)) continue;

    let cleanLine = line.replace(/^\d+[.)、]\s*/, '').replace(/^[-*•]\s*/, '');
    let note = '';
    const warnIdx = cleanLine.indexOf('⚠️');
    if (warnIdx !== -1) {
      note = cleanLine.slice(warnIdx + 2).trim();
      cleanLine = cleanLine.slice(0, warnIdx).trim();
    }

    const parts = cleanLine
      .split(/[｜|]/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length < 3) continue;

    let merchant = parts[0];
    let date = '';
    let time = '';
    let amount = '';
    let receiptNo = '';
    let payment = '';

    for (let i = 1; i < parts.length; i++) {
      const seg = parts[i];
      if (!date && /(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/.test(seg)) {
        const dMatch = seg.match(/(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/);
        date = normalizeDate(dMatch[0]);
        const tMatch = seg.match(/\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?/i);
        if (tMatch) time = normalizeTime(tMatch[0]);
      } else if (!time && /^\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?$/i.test(seg)) {
        time = normalizeTime(seg);
      } else if (!amount && /(?:HK\$|HKD|\$|＄)\s*\d/i.test(seg)) {
        amount = normalizeAmount(seg);
      } else if (!receiptNo && /^(?:單號|單據編號|發票編號|inv\b|inv-|ref\b|ref-|no[.:：\s]|#)/i.test(seg)) {
        receiptNo = normalizeReceiptNo(seg);
      } else if (!amount && /^\d+(?:\.\d{1,2})?$/.test(seg)) {
        amount = normalizeAmount(seg);
      } else if (!payment) {
        payment = seg;
      }
    }

    const normalized = normalizeReceiptItem({
      merchant,
      date,
      time,
      amount,
      receiptNo,
      payment,
      note,
    });
    if (normalized) results.push(normalized);
  }
  return results;
}

/**
 * 入口解析器：將使用者貼上的 Gemini 內容解析為標準收據陣列
 */
export function parseGeminiInput(rawText) {
  if (!rawText || !String(rawText).trim()) {
    return { items: [], source: 'empty', error: '請先貼上 Gemini 分析結果' };
  }

  const text = String(rawText);
  const jsonItems = extractJsonPayload(text);
  if (jsonItems && jsonItems.length > 0) {
    const normalized = jsonItems.map(normalizeReceiptItem).filter(Boolean);
    if (normalized.length > 0) {
      return { items: normalized, source: 'json', error: '' };
    }
  }

  const fallbackItems = parseFallbackSummaryLines(text);
  if (fallbackItems.length > 0) {
    return { items: fallbackItems, source: 'text', error: '' };
  }

  return {
    items: [],
    source: 'none',
    error: '未偵測到有效單據格式，請確認已複製 Gemini 完整回覆（含 JSON 或摘要清單）',
  };
}

/**
 * 建立去重指紋：有單號時以「日期 + 單號 + 金額」，無單號時以「日期 + 時間 + 商戶 + 金額」
 */
export function buildDuplicateKey(item) {
  const date = (item.date || '').trim();
  const amount = normalizeAmount(item.amount || '');
  const receiptNo = normalizeReceiptNo(item.receiptNo || '').toLowerCase();
  if (receiptNo) {
    return `rno|${date}|${receiptNo}|${amount}`;
  }
  const time = (item.time || '').trim();
  const merchant = (item.merchant || '').trim().toLowerCase();
  return `meta|${date}|${time}|${merchant}|${amount}`;
}

/**
 * 計算 HKairport Rewards 14 日補登期限（以本地日曆日計算，避免 UTC 時差）
 */
export function getDeadlineInfo(dateStr, now = new Date()) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return {
      valid: false,
      daysLeft: null,
      expiryDate: '',
      level: 'unknown',
      label: '未填日期',
    };
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const purchase = new Date(y, m - 1, d);
  if (
    purchase.getFullYear() !== y ||
    purchase.getMonth() !== m - 1 ||
    purchase.getDate() !== d
  ) {
    return {
      valid: false,
      daysLeft: null,
      expiryDate: '',
      level: 'unknown',
      label: '日期無效',
    };
  }

  const expiry = new Date(y, m - 1, d + CLAIM_WINDOW_DAYS);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysLeft = Math.round((expiry.getTime() - today.getTime()) / 86400000);

  const expiryDate = `${expiry.getFullYear()}-${String(expiry.getMonth() + 1).padStart(2, '0')}-${String(expiry.getDate()).padStart(2, '0')}`;

  if (daysLeft < 0) {
    return {
      valid: true,
      daysLeft,
      expiryDate,
      level: 'expired',
      label: `已過期 ${Math.abs(daysLeft)} 日`,
    };
  }
  if (daysLeft === 0) {
    return {
      valid: true,
      daysLeft,
      expiryDate,
      level: 'urgent',
      label: '今日到期',
    };
  }
  if (daysLeft <= 3) {
    return {
      valid: true,
      daysLeft,
      expiryDate,
      level: 'urgent',
      label: `剩 ${daysLeft} 日`,
    };
  }
  if (daysLeft <= 6) {
    return {
      valid: true,
      daysLeft,
      expiryDate,
      level: 'soon',
      label: `剩 ${daysLeft} 日`,
    };
  }
  return {
    valid: true,
    daysLeft,
    expiryDate,
    level: 'ok',
    label: `剩 ${daysLeft} 日`,
  };
}

/**
 * 排序收據清單：待儲分預設最舊（最快過期）排最頂；已儲分預設最新排最頂
 */
export function sortReceipts(receipts, order = 'oldest') {
  const factor = order === 'newest' ? -1 : 1;
  return [...receipts].sort((a, b) => {
    const ka = `${a.date || '9999-99-99'} ${a.time || '00:00'}`;
    const kb = `${b.date || '9999-99-99'} ${b.time || '00:00'}`;
    if (ka !== kb) return ka < kb ? -1 * factor : 1 * factor;
    return ((a.createdAt || 0) - (b.createdAt || 0)) * factor;
  });
}

/**
 * 匯出整齊有次序的純文字夾 (.txt)，方便存入 iCloud「檔案」或貼入「備忘錄」
 */
export function formatPlainTextArchive(receipts, now = new Date()) {
  const pending = sortReceipts(
    receipts.filter((r) => r.status !== 'claimed'),
    'oldest'
  );
  const claimed = sortReceipts(
    receipts.filter((r) => r.status === 'claimed'),
    'newest'
  );

  const stamp = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const pendingSum = pending.reduce((sum, r) => sum + (Number.parseFloat(r.amount) || 0), 0);

  const lines = [
    '========================================',
    '機場單據儲分文字夾（HKairport Rewards）',
    `匯出時間：${stamp}`,
    `待儲分：${pending.length} 張（HK$${pendingSum.toFixed(2)}）｜已儲分：${claimed.length} 張`,
    '========================================',
    '',
  ];

  const renderGroup = (title, list, includeDeadline) => {
    lines.push(`【${title}（${list.length} 張）】`);
    if (list.length === 0) {
      lines.push('（無紀錄）');
      lines.push('');
      return;
    }
    list.forEach((r, idx) => {
      const dl = includeDeadline ? getDeadlineInfo(r.date, now) : null;
      const dlText = dl && dl.valid ? `｜期限：${dl.label}（至 ${formatDisplayDate(dl.expiryDate)}）` : '';
      const displayDate = formatDisplayDate(r.date);
      lines.push(`${idx + 1}. ${r.merchant}`);
      lines.push(`   日期時間：${displayDate || '未填'}${r.time ? ' ' + r.time : ''}${dlText}`);
      lines.push(`   實付金額：HK$${formatCopyAmount(r.amount) || '0'}`);
      lines.push(`   單據編號：${r.receiptNo || '未填'}`);
      lines.push(`   付款方式：${r.payment || '未標示'}`);
      if (r.note) lines.push(`   核對備註：${r.note}`);
      lines.push('');
    });
  };

  renderGroup('待儲分・按最快到期排序', pending, true);
  renderGroup('已儲分・按最新排序', claimed, false);

  return lines.join('\n').trimEnd() + '\n';
}
