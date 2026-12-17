// Module OfflineQueue v12:
// 1. Lưu checkpoint tiến trình xử lý tài liệu/ảnh vào IndexedDB (chịu tải hàng trăm MB, KHÔNG mất tiến độ khi tắt màn hình, rớt mạng, hay trình duyệt ngủ đông)
// 2. Quản lý Screen Wake Lock API giúp giữ tiến trình ổn định trên điện thoại & tự khôi phục khi bật sáng màn hình / có mạng lại
// 3. Bộ chuyển đổi SVG -> ảnh PNG chuẩn 500 DPI thực thụ (ghi chunk pHYs = 19685 px/m chuẩn in ấn 500 DPI)

(function (global) {
  const DB_NAME = 'OnLuyenOfflineQueueDB_v12';
  const STORE_NAME = 'jobs';
  const DB_VERSION = 1;

  let dbPromise = null;
  let wakeLockSentinel = null;
  let wakeLockWanted = false;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error || new Error('IndexedDB error'));
      } catch (err) {
        reject(err);
      }
    });
    return dbPromise;
  }

  async function saveJob(jobObj) {
    if (!jobObj || !jobObj.id) return;
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ ...jobObj, updatedAt: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = (e) => reject(e.target.error);
      });
    } catch (e) {
      return false;
    }
  }

  async function getJob(jobId) {
    if (!jobId) return null;
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(jobId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = (e) => reject(e.target.error);
      });
    } catch (e) {
      return null;
    }
  }

  async function listJobs() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = (e) => reject(e.target.error);
      });
    } catch (e) {
      return [];
    }
  }

  async function getLatestActiveJob(scopeKey) {
    const all = await listJobs();
    const filtered = all
      .filter(j => j && j.status !== 'done' && (!scopeKey || j.scopeKey === scopeKey))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return filtered[0] || null;
  }

  async function deleteJob(jobId) {
    if (!jobId) return;
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(jobId);
        tx.oncomplete = () => resolve(true);
        tx.onerror = (e) => reject(e.target.error);
      });
    } catch (e) {
      return false;
    }
  }

  // -------- SCREEN WAKE LOCK (Giữ tiến trình chạy mượt khi xử lý đề dài trên điện thoại) --------
  async function acquireWakeLock() {
    wakeLockWanted = true;
    try {
      if ('wakeLock' in navigator && navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
        if (!wakeLockSentinel) {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
          wakeLockSentinel.addEventListener('release', () => {
            wakeLockSentinel = null;
          });
        }
      }
    } catch (e) {}
  }

  async function releaseWakeLock() {
    wakeLockWanted = false;
    try {
      if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch (e) {}
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && wakeLockWanted) {
        acquireWakeLock();
      }
    });
  }

  // -------- CHỜ MẠNG THÔNG MINH (KHÔNG BAO GIỜ DỪNG KHI MẤT MẠNG HOẶC TẮT MÀN HÌNH) --------
  async function pingServerOnline() {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 4500);
      const r = await fetch('/api/time?ping=' + Date.now(), { cache: 'no-store', signal: ctrl.signal });
      clearTimeout(tid);
      return r.ok;
    } catch (e) {
      return false;
    }
  }

  function createJobController() {
    const ctrl = {
      paused: false,
      cancelled: false,
      _resumeResolvers: [],
      pause() {
        ctrl.paused = true;
      },
      resume() {
        ctrl.paused = false;
        const list = ctrl._resumeResolvers.splice(0);
        list.forEach(fn => fn());
      },
      cancel() {
        ctrl.cancelled = true;
        ctrl.paused = false;
        const list = ctrl._resumeResolvers.splice(0);
        list.forEach(fn => fn());
      },
      async checkState(onStatus) {
        if (ctrl.cancelled) throw new Error('USER_CANCELLED');
        while (ctrl.paused && !ctrl.cancelled) {
          if (onStatus) onStatus('⏸ Đang tạm dừng — tiến trình đã lưu an toàn. Bấm "Tiếp tục" để chạy tiếp...');
          await new Promise(resolve => ctrl._resumeResolvers.push(resolve));
        }
        if (ctrl.cancelled) throw new Error('USER_CANCELLED');
      }
    };
    return ctrl;
  }

  async function waitUntilOnline(onStatus, controller) {
    if (controller) await controller.checkState(onStatus);
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      const ok = await pingServerOnline();
      if (ok) return true;
    }

    let sec = 0;
    while (true) {
      if (controller) await controller.checkState(onStatus);
      if (onStatus) {
        onStatus(`📡 Mạng đang gián đoạn (${sec}s) — tiến trình đã được lưu an toàn, tự động tải tiếp ngay khi có mạng...`);
      }

      await new Promise(resolve => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          window.removeEventListener('online', onOnline);
          document.removeEventListener('visibilitychange', onVis);
          clearTimeout(t);
          resolve();
        };
        const onOnline = () => finish();
        const onVis = () => { if (document.visibilityState === 'visible') finish(); };
        window.addEventListener('online', onOnline);
        document.addEventListener('visibilitychange', onVis);
        const t = setTimeout(finish, 3000);
      });

      sec += 3;
      if (controller) await controller.checkState(onStatus);
      if (typeof navigator === 'undefined' || navigator.onLine) {
        const ok = await pingServerOnline();
        if (ok) {
          if (onStatus) onStatus('🟢 Đã có mạng trở lại — đang tự động tiếp tục tiến trình...');
          return true;
        }
      }
    }
  }

  // -------- BỘ TẠO PNG CHUẨN 500 DPI THỰC THỤ (GHI CHUNK pHYs = 19685 px/m) --------
  const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[n] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function injectPngDpi(pngBytes, dpi = 500) {
    // PNG signature (8 bytes) + IHDR chunk (4 len + 4 type + 13 data + 4 crc = 25 bytes) => offset 33
    if (!pngBytes || pngBytes.length < 33) return pngBytes;
    const ppm = Math.round(dpi / 0.0254); // 500 DPI = 19685 pixels/meter
    const phys = new Uint8Array(21); // 4 len + 4 'pHYs' + 9 data + 4 crc
    const dv = new DataView(phys.buffer);
    dv.setUint32(0, 9, false);
    phys[4] = 0x70; phys[5] = 0x48; phys[6] = 0x59; phys[7] = 0x73; // 'pHYs'
    dv.setUint32(8, ppm, false);
    dv.setUint32(12, ppm, false);
    phys[16] = 1; // unit = meter
    dv.setUint32(17, crc32(phys.subarray(4, 17)), false);

    const out = new Uint8Array(pngBytes.length + phys.length);
    out.set(pngBytes.subarray(0, 33), 0);
    out.set(phys, 33);
    out.set(pngBytes.subarray(33), 33 + phys.length);
    return out;
  }

  function svgTo500DpiPngBlob(rawSvg, targetWidthPx = 2000) {
    return new Promise((resolve, reject) => {
      try {
        let svgStr = String(rawSvg || '').trim();
        if (!svgStr) return reject(new Error('SVG trống.'));
        if (!/xmlns\s*=/i.test(svgStr)) {
          svgStr = svgStr.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
        }
        let vbW = 600, vbH = 380;
        const mVb = svgStr.match(/viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
        if (mVb) {
          vbW = Math.max(100, parseFloat(mVb[1]) || 600);
          vbH = Math.max(80, parseFloat(mVb[2]) || 380);
        }
        const outW = targetWidthPx;
        const outH = Math.round(outW * (vbH / vbW));

        const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không kết xuất được hình SVG.')); };
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, outW, outH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, outW, outH);
          URL.revokeObjectURL(url);

          canvas.toBlob(async (rawBlob) => {
            canvas.width = 0; canvas.height = 0;
            if (!rawBlob) return reject(new Error('Không tạo được file PNG 500 DPI.'));
            const buf = new Uint8Array(await rawBlob.arrayBuffer());
            const withDpi = injectPngDpi(buf, 500);
            resolve(new Blob([withDpi], { type: 'image/png' }));
          }, 'image/png');
        };
        img.src = url;
      } catch (err) {
        reject(err);
      }
    });
  }

  global.OfflineQueue = {
    saveJob,
    getJob,
    listJobs,
    getLatestActiveJob,
    deleteJob,
    acquireWakeLock,
    releaseWakeLock,
    createJobController,
    waitUntilOnline,
    pingServerOnline,
    injectPngDpi,
    svgTo500DpiPngBlob
  };
})(window);
