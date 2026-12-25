const STORAGE_KEY = 'arv_receipts_v1';
const THEME_KEY = 'arv_theme_v1';
const COPIED_SESSION_KEY = 'arv_copied_fields_v1';
const PHOTO_DB_NAME = 'arv_photos_db_v1';
const PHOTO_STORE_NAME = 'photos';

export function loadReceipts() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    throw new Error('Stored receipts payload is not an array');
  } catch {
    if (raw) {
      try {
        localStorage.setItem(`${STORAGE_KEY}_corrupt_${Date.now()}`, raw);
      } catch {
        // 無法備份損壞資料時略過
      }
    }
    return [];
  }
}

export function saveReceipts(receipts) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(receipts));
    return true;
  } catch {
    return false;
  }
}

export function loadTheme() {
  try {
    return localStorage.getItem(THEME_KEY) || 'system';
  } catch {
    return 'system';
  }
}

export function saveTheme(theme) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // 忽略私密瀏覽限制
  }
}

export function loadCopiedSession() {
  try {
    const raw = sessionStorage.getItem(COPIED_SESSION_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveCopiedSession(map) {
  try {
    sessionStorage.setItem(COPIED_SESSION_KEY, JSON.stringify(map));
  } catch {
    // 忽略
  }
}

function openPhotoDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(PHOTO_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PHOTO_STORE_NAME)) {
        db.createObjectStore(PHOTO_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePhotoBlob(receiptId, dataUrl) {
  const db = await openPhotoDb();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // 忽略關閉錯誤
      }
      fn(arg);
    };
    try {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
      tx.oncomplete = () => finish(resolve);
      tx.onerror = () => finish(reject, tx.error || new Error('IndexedDB write error'));
      tx.onabort = () => finish(reject, tx.error || new Error('IndexedDB write aborted'));
      tx.objectStore(PHOTO_STORE_NAME).put(dataUrl, receiptId);
    } catch (err) {
      finish(reject, err);
    }
  });
}

export async function getPhotoBlob(receiptId) {
  try {
    const db = await openPhotoDb();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {
          // 忽略關閉錯誤
        }
        fn(arg);
      };
      try {
        const tx = db.transaction(PHOTO_STORE_NAME, 'readonly');
        tx.onerror = () => finish(reject, tx.error || new Error('IndexedDB read error'));
        tx.onabort = () => finish(reject, tx.error || new Error('IndexedDB read aborted'));
        const req = tx.objectStore(PHOTO_STORE_NAME).get(receiptId);
        req.onsuccess = () => finish(resolve, req.result || null);
        req.onerror = () => finish(reject, req.error || new Error('IndexedDB get error'));
      } catch (err) {
        finish(reject, err);
      }
    });
  } catch {
    return null;
  }
}

export async function deletePhotoBlob(receiptId) {
  try {
    const db = await openPhotoDb();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {
          // 忽略關閉錯誤
        }
        fn(arg);
      };
      try {
        const tx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
        tx.oncomplete = () => finish(resolve);
        tx.onerror = () => finish(reject, tx.error || new Error('IndexedDB delete error'));
        tx.onabort = () => finish(reject, tx.error || new Error('IndexedDB delete aborted'));
        tx.objectStore(PHOTO_STORE_NAME).delete(receiptId);
      } catch (err) {
        finish(reject, err);
      }
    });
  } catch {
    // 忽略刪除失敗
  }
}

/**
 * 壓縮本機附加相片（最長邊 1200px JPEG 0.78），避免佔用過多 iPhone PWA 儲存空間
 */
export function compressImageFile(file, maxDimension = 1200, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('讀取圖片失敗'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('無法解碼圖片'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
