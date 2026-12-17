// Bộ xử lý tài liệu v11 phía trình duyệt (Siêu tốc Hybrid: Tách cục bộ 100% đủ câu I+II+III + AI bổ sung đáp án/gợi ý theo lô):
// - Đọc trực tiếp file Word (.docx) bằng JSZip:
//   + Chuyển nguyên vẹn Word Equation (OMML <m:oMath>) -> LaTeX ($...$)
//   + Giải mã trực tiếp công thức MathType OLE (oleObject*.bin / MTEF v5) -> LaTeX ($...$)
//   + Bóc tách & giữ nguyên ảnh thật (PNG/JPG đồ thị, thí nghiệm, hình vẽ) gắn đúng vào từng câu hỏi
// - Đọc PDF đa trang bằng PDF.js: KHÔNG gửi gộp 1 lần gây mất trang; tự đọc đủ 100% số trang
//   (trang chữ sạch gom ~4.200 ký tự/phần siêu nhanh; trang có hình/scan tự kết xuất ảnh JPEG quét từng trang)
// - Chạy tuần tự 1 luồng ổn định, lỗi 503 tự động đếm ngược 5 giây rồi tiếp tục; lọc Excel nhiều sheet xếp ABC

(function (global) {
  const VI_SPLIT_RX = /[^a-zA-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯưẠạẢảẤấẦầẨẩẪẫẬậẮắẰằẲẳẴẵẶặẸẹẺẻẼẽẾếỀềỂểỄễỆệỈỉỊịỌọỎỏỐốỒồỔổỖỗỘộỚớỜờỞởỠỡỢợỤụỦủỨứỪừỬửỮữỰựỲỳỴỵỶỷỸỹ\s]+/g;

  const HEADER_BLACKLIST = [
    'stt', 'số tt', 'so tt', 'mã học sinh', 'ma hoc sinh', 'họ và tên', 'ho va ten',
    'họ tên', 'ho ten', 'tên học sinh', 'ten hoc sinh', 'họ và tên học sinh',
    'họ', 'họ đệm', 'họ và tên đệm', 'ho dem', 'họ lót', 'ho lot', 'tên', 'ten', 'lớp', 'lop',
    'ghi chú', 'ghi chu', 'điểm', 'diem', 'ngày sinh', 'ngay sinh', 'giới tính', 'gioi tinh',
    'nam', 'nữ', 'nu', 'danh sách', 'danh sach', 'trường', 'truong', 'nhận xét', 'nhan xet',
    'thống kê', 'thong ke', 'thống kê học kỳ', 'số học sinh đạt', 'số lượng', 'tỉ lệ',
    'tốt', 'khá', 'đạt', 'chưa đạt', 'giỏi', 'trung bình', 'yếu', 'kém',
    'sở giáo dục', 'bảng điểm', 'học kỳ', 'năm học', 'khối', 'tổng cộng', 'cộng'
  ];

  const loadedScripts = {};
  function loadExternalScript(url, checkFn) {
    if (checkFn && checkFn()) return Promise.resolve();
    if (loadedScripts[url]) return loadedScripts[url];
    loadedScripts[url] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        delete loadedScripts[url];
        reject(new Error('Không tải được thư viện hỗ trợ. Vui lòng kiểm tra kết nối mạng!'));
      };
      document.head.appendChild(s);
    });
    return loadedScripts[url];
  }

  function ensureJSZip() {
    return loadExternalScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', () => Boolean(global.JSZip));
  }

  function ensureMammoth() {
    return loadExternalScript('https://unpkg.com/mammoth@1.8.0/mammoth.browser.min.js', () => Boolean(global.mammoth));
  }

  async function ensurePdfJs() {
    await loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', () => Boolean(global.pdfjsLib));
    if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
      global.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
  }

  function ensureXlsx() {
    return loadExternalScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', () => Boolean(global.XLSX));
  }

  function cleanStudentDisplayName(raw) {
    let s = String(raw == null ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFC');
    const trimmedLow = s.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!trimmedLow) return '';
    if (/^(thống kê|số học sinh|số lượng|tỉ lệ|sở giáo dục|trường thpt|bảng điểm|khối\s*\d)/i.test(trimmedLow)) return '';
    const parts = s
      .split(VI_SPLIT_RX)
      .map(p => p.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
      .filter(p => !HEADER_BLACKLIST.includes(p.toLowerCase()));
    const out = parts.join(' ').trim();
    if (!out || HEADER_BLACKLIST.includes(out.toLowerCase())) return '';
    return out;
  }

  function splitViNameParts(fullName) {
    const words = cleanStudentDisplayName(fullName).split(/\s+/).filter(Boolean);
    if (words.length === 0) return { ten: '', hoDem: '' };
    return { ten: words[words.length - 1], hoDem: words.slice(0, -1).join(' ') };
  }

  function compareViName(nameA, nameB) {
    const a = splitViNameParts(nameA);
    const b = splitViNameParts(nameB);
    const c1 = a.ten.localeCompare(b.ten, 'vi', { sensitivity: 'base' });
    if (c1 !== 0) return c1;
    const c2 = a.ten.localeCompare(b.ten, 'vi');
    if (c2 !== 0) return c2;
    const c3 = a.hoDem.localeCompare(b.hoDem, 'vi', { sensitivity: 'base' });
    if (c3 !== 0) return c3;
    return a.hoDem.localeCompare(b.hoDem, 'vi');
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 KB';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function isHeicFile(file) {
    const n = (file?.name || '').toLowerCase();
    const t = (file?.type || '').toLowerCase();
    return n.endsWith('.heic') || n.endsWith('.heif') || t.includes('heic') || t.includes('heif');
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  async function waitWithCountdown(seconds, reasonLabel, onStatus) {
    for (let s = seconds; s >= 1; s--) {
      if (onStatus) onStatus(`${reasonLabel} — chờ ${s} giây rồi tự động tiếp tục...`);
      await sleep(1000);
    }
  }

  function compressImageToJpeg(fileOrBlob, maxDim = 1320, targetMaxKB = 260) {
    return new Promise((resolve, reject) => {
      if (!fileOrBlob) return reject(new Error('Không có dữ liệu ảnh.'));
      if (isHeicFile(fileOrBlob)) {
        return reject(new Error('Ảnh định dạng HEIC (iPhone) chưa đọc được trực tiếp. Hãy chụp bằng nút Chụp nhiều trang hoặc đổi sang JPG/PNG!'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp ảnh từ thiết bị.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Không giải mã được tệp ảnh này.'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) return reject(new Error('Ảnh có kích thước không hợp lệ.'));

          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');

          let quality = 0.78;
          let dataUrl = '';
          let compressedBytes = 0;

          for (let attempt = 0; attempt < 5; attempt++) {
            canvas.width = w;
            canvas.height = h;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            dataUrl = canvas.toDataURL('image/jpeg', quality);
            compressedBytes = Math.round((dataUrl.length - 23) * 0.75);
            if (compressedBytes <= targetMaxKB * 1024) break;
            if (quality > 0.62) {
              quality -= 0.07;
            } else {
              w = Math.max(600, Math.round(w * 0.85));
              h = Math.max(600, Math.round(h * 0.85));
            }
          }

          const thumbCanvas = document.createElement('canvas');
          const thumbScale = Math.min(1, 170 / Math.max(w, h));
          thumbCanvas.width = Math.max(1, Math.round(w * thumbScale));
          thumbCanvas.height = Math.max(1, Math.round(h * thumbScale));
          thumbCanvas.getContext('2d').drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
          const previewUrl = thumbCanvas.toDataURL('image/jpeg', 0.58);

          canvas.width = 0; canvas.height = 0;
          thumbCanvas.width = 0; thumbCanvas.height = 0;
          img.src = '';

          resolve({
            id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
            name: fileOrBlob.name || 'Ảnh chụp',
            dataUrl,
            previewUrl,
            mimeType: 'image/jpeg',
            width: w,
            height: h,
            originalBytes: fileOrBlob.size || compressedBytes,
            compressedBytes
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(fileOrBlob);
    });
  }

  // Nén gọn ảnh minh họa bóc từ file Word (.docx) để lưu nhẹ nhàng & sắc nét trong bài học (<= 95KB)
  function compressEmbeddedDocImage(blob, maxDim = 860, maxKB = 95) {
    return new Promise((resolve) => {
      try {
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onerror = () => { URL.revokeObjectURL(url); resolve(''); };
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h || (w < 24 && h < 24)) {
            URL.revokeObjectURL(url);
            return resolve('');
          }
          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          let q = 0.82;
          let out = canvas.toDataURL('image/jpeg', q);
          while (out.length * 0.75 > maxKB * 1024 && q > 0.45) {
            q -= 0.08;
            out = canvas.toDataURL('image/jpeg', q);
          }
          canvas.width = 0; canvas.height = 0;
          URL.revokeObjectURL(url);
          resolve(out);
        };
        img.src = url;
      } catch (e) { resolve(''); }
    });
  }

  // =========================================================================
  // BỘ GIẢI MÃ CÔNG THỨC WORD: OLE2 + MATHTYPE MTEF v5 + WORD EQUATION (OMML)
  // =========================================================================
  const MTCODE_MAP = {
    0x00B1: '\\pm ', 0x00D7: '\\times ', 0x00F7: '\\div ', 0x2212: '-',
    0x2264: '\\le ', 0x2265: '\\ge ', 0x2260: '\\ne ', 0x2248: '\\approx ',
    0x221E: '\\infty ', 0x00B0: '^\\circ ', 0x22C5: '\\cdot ', 0x00B7: '\\cdot ',
    0x2192: '\\to ', 0x2190: '\\leftarrow ', 0x2194: '\\leftrightarrow ',
    0x21D2: '\\Rightarrow ', 0x21D4: '\\Leftrightarrow ',
    0x03B1: '\\alpha ', 0x03B2: '\\beta ', 0x03B3: '\\gamma ', 0x03B4: '\\delta ',
    0x03B5: '\\varepsilon ', 0x03B6: '\\zeta ', 0x03B7: '\\eta ', 0x03B8: '\\theta ',
    0x03BA: '\\kappa ', 0x03BB: '\\lambda ', 0x03BC: '\\mu ', 0x03BD: '\\nu ',
    0x03C0: '\\pi ', 0x03C1: '\\rho ', 0x03C3: '\\sigma ', 0x03C4: '\\tau ',
    0x03C5: '\\upsilon ', 0x03C6: '\\varphi ', 0x03C7: '\\chi ', 0x03C8: '\\psi ',
    0x03C9: '\\omega ', 0x0393: '\\Gamma ', 0x0394: '\\Delta ', 0x0398: '\\Theta ',
    0x039B: '\\Lambda ', 0x03A0: '\\Pi ', 0x03A3: '\\Sigma ', 0x03A6: '\\Phi ',
    0x03A8: '\\Psi ', 0x03A9: '\\Omega ',
    0x222B: '\\int ', 0x2211: '\\sum ', 0x220F: '\\prod ', 0x221A: '\\sqrt',
    0x2208: '\\in ', 0x2209: '\\notin ', 0x2282: '\\subset ', 0x2286: '\\subseteq ',
    0x222A: '\\cup ', 0x2229: '\\cap ', 0x2205: '\\varnothing ',
    0x22A5: '\\perp ', 0x2225: '\\parallel ', 0x2220: '\\angle ',
    0x2200: '\\forall ', 0x2203: '\\exists ', 0x2202: '\\partial ',
    0x2026: '\\ldots ', 0x22EF: '\\cdots ',
    0xEB01: '', 0xEB02: ' ', 0xEB04: ' ', 0xEB05: ' ',
    0xEF00: '', 0xEF01: '', 0xEF02: ' ', 0xEF03: ' ', 0xEF04: ' '
  };

  function extractEquationNativeFromOle(bytes) {
    if (!bytes || bytes.length < 512) return null;
    if (bytes[0] !== 0xD0 || bytes[1] !== 0xCF || bytes[2] !== 0x11 || bytes[3] !== 0xE0) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sectorSize = 1 << dv.getUint16(30, true);
    const miniSectorSize = 1 << dv.getUint16(32, true);
    const firstDirSector = dv.getUint32(48, true);
    const miniCutoff = dv.getUint32(56, true);
    const firstMiniFatSector = dv.getUint32(60, true);

    const fat = [];
    for (let i = 0; i < 109; i++) {
      const sec = dv.getUint32(76 + i * 4, true);
      if (sec >= 0xFFFFFFFC) break;
      const off = (sec + 1) * sectorSize;
      if (off + sectorSize <= bytes.length) {
        for (let k = 0; k < sectorSize; k += 4) fat.push(dv.getUint32(off + k, true));
      }
    }

    const readChain = (startSec) => {
      const chunks = [];
      let sec = startSec;
      const seen = new Set();
      while (sec < 0xFFFFFFFC && !seen.has(sec)) {
        seen.add(sec);
        const off = (sec + 1) * sectorSize;
        if (off + sectorSize > bytes.length) break;
        chunks.push(bytes.subarray(off, off + sectorSize));
        if (sec >= fat.length) break;
        sec = fat[sec];
      }
      const total = chunks.reduce((s, c) => s + c.length, 0);
      const out = new Uint8Array(total);
      let p = 0;
      chunks.forEach(c => { out.set(c, p); p += c.length; });
      return out;
    };

    const dirBytes = readChain(firstDirSector);
    const dirDv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
    const entries = [];
    for (let i = 0; i + 128 <= dirBytes.length; i += 128) {
      const nl = dirDv.getUint16(i + 64, true);
      if (nl < 2 || nl > 64) continue;
      let name = '';
      for (let c = 0; c < nl - 2; c += 2) name += String.fromCharCode(dirDv.getUint16(i + c, true));
      entries.push({
        name,
        type: dirBytes[i + 66],
        startSec: dirDv.getUint32(i + 116, true),
        size: dirDv.getUint32(i + 120, true)
      });
    }

    const root = entries.find(e => e.type === 5);
    const miniStream = root ? readChain(root.startSec).subarray(0, root.size) : new Uint8Array(0);
    const miniFatBytes = firstMiniFatSector < 0xFFFFFFFC ? readChain(firstMiniFatSector) : new Uint8Array(0);
    const miniFatDv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    const miniFat = [];
    for (let k = 0; k + 4 <= miniFatBytes.length; k += 4) miniFat.push(miniFatDv.getUint32(k, true));

    const readMiniChain = (startSec, size) => {
      const out = new Uint8Array(size);
      let sec = startSec, written = 0;
      const seen = new Set();
      while (sec < 0xFFFFFFFC && !seen.has(sec) && written < size) {
        seen.add(sec);
        const off = sec * miniSectorSize;
        const take = Math.min(miniSectorSize, size - written, Math.max(0, miniStream.length - off));
        if (take <= 0) break;
        out.set(miniStream.subarray(off, off + take), written);
        written += take;
        if (sec >= miniFat.length) break;
        sec = miniFat[sec];
      }
      return out.subarray(0, written);
    };

    const eqEnt = entries.find(e => e.name === 'Equation Native');
    if (!eqEnt) return null;
    return eqEnt.size < miniCutoff
      ? readMiniChain(eqEnt.startSec, eqEnt.size)
      : readChain(eqEnt.startSec).subarray(0, eqEnt.size);
  }

  function decodeMathTypeMtef5(eqNative) {
    if (!eqNative || eqNative.length < 34) return '';
    const hdrLen = eqNative[0] | (eqNative[1] << 8);
    const mtef = eqNative.subarray(hdrLen);
    if (mtef.length < 7 || mtef[0] !== 5) return '';

    // Kiểm tra có font VNI- trong bảng font không (để đổi mã 'ñ' 0xF1 -> 'đ')
    let headerAscii = '';
    for (let i = 0; i < Math.min(180, mtef.length); i++) headerAscii += String.fromCharCode(mtef[i]);
    const hasVni = headerAscii.includes('VNI-');

    let pos = 5;
    while (pos < mtef.length && mtef[pos] !== 0) pos++;
    pos++;
    if (pos < mtef.length) pos++; // inline flag

    const u8 = () => (pos < mtef.length ? mtef[pos++] : 0);
    const u16 = () => {
      if (pos + 2 > mtef.length) { pos = mtef.length; return 0; }
      const v = mtef[pos] | (mtef[pos + 1] << 8);
      pos += 2;
      return v;
    };
    const s16 = () => { const v = u16(); return v >= 32768 ? v - 65536 : v; };
    const mtefUint = () => { const b = u8(); return b === 255 ? u16() : b; };
    const skipCstr = () => { while (pos < mtef.length && mtef[pos] !== 0) pos++; if (pos < mtef.length) pos++; };
    const skipNudge = () => { const b1 = u8(), b2 = u8(); if (b1 === 128 && b2 === 128) { s16(); s16(); } };
    const readVar = () => { const b = u8(); return (b & 0x80) ? ((b & 0x7F) | (u8() << 8)) : b; };
    const skipDimArray = () => {
      const n = u8();
      let count = 0;
      while (count < n && pos < mtef.length) {
        const b = u8();
        if ((b >> 4) === 0x0F) count++;
        if (count < n && (b & 0x0F) === 0x0F) count++;
      }
    };

    const formatTmpl = (sel, varVal, slots) => {
      const s = (slots || []).filter(x => x !== null && x !== undefined);
      const g = (i) => (i < s.length ? s[i] : '');
      if (sel === 0) return `\\langle ${g(0)} \\rangle`;
      if (sel === 1) return `\\left(${g(0)}\\right)`;
      if (sel === 2) return `\\left\\{${g(0)}\\right\\}`;
      if (sel === 3) return `\\left[${g(0)}\\right]`;
      if (sel === 4) return `\\left|${g(0)}\\right|`;
      if (sel === 5) return `\\left\\|${g(0)}\\right\\|`;
      if (sel === 10) return (s.length >= 2 && g(1).trim()) ? `\\sqrt[${g(1)}]{${g(0)}}` : `\\sqrt{${g(0)}}`;
      if (sel === 11) return `\\dfrac{${g(0)}}{${g(1)}}`;
      if (sel === 12) return `\\underline{${g(0)}}`;
      if (sel === 13) return `\\overline{${g(0)}}`;
      if (sel === 14) return `\\overrightarrow{${g(0)}}`;
      if (sel === 15) {
        const body = g(0), lo = g(1), hi = g(2);
        const op = (varVal & 0x03) === 2 ? '\\iint' : ((varVal & 0x03) === 3 ? '\\iiint' : ((varVal & 0x04) ? '\\oint' : '\\int'));
        const lim = (lo.trim() ? `_{${lo}}` : '') + (hi.trim() ? `^{${hi}}` : '');
        return lim ? `${op}\\limits${lim} ${body}` : `${op} ${body}`;
      }
      if (sel === 16) {
        const body = g(0), lo = g(1), hi = g(2);
        const lim = (lo.trim() ? `_{${lo}}` : '') + (hi.trim() ? `^{${hi}}` : '');
        return `\\sum\\limits${lim} ${body}`;
      }
      if (sel === 17) {
        const body = g(0), lo = g(1), hi = g(2);
        const lim = (lo.trim() ? `_{${lo}}` : '') + (hi.trim() ? `^{${hi}}` : '');
        return `\\prod\\limits${lim} ${body}`;
      }
      if (sel === 23) return g(1).trim() ? `\\lim\\limits_{${g(1)}} ${g(0)}` : `\\lim ${g(0)}`;
      if (sel === 27) { const sv = g(0).trim() ? g(0) : g(1); return sv.trim() ? `_{${sv}}` : ''; }
      if (sel === 28) { const sv = (s.length >= 2 && g(1).trim()) ? g(1) : g(0); return sv.trim() ? `^{${sv}}` : ''; }
      if (sel === 29) { const lo = g(0), hi = g(1); return (lo.trim() ? `_{${lo}}` : '') + (hi.trim() ? `^{${hi}}` : ''); }
      if (sel === 31) return `\\overrightarrow{${g(0)}}`;
      if (sel === 33) return `\\widehat{${g(0)}}`;
      return s.join('');
    };

    const readList = (collectSlots) => {
      const out = [];
      let guard = 0;
      while (pos < mtef.length && guard++ < 5000) {
        const rtype = u8();
        if (rtype === 0) break;
        else if (rtype === 1) {
          const opts = u8();
          if (opts & 0x08) skipNudge();
          if (opts & 0x04) u16();
          if (opts & 0x01) { if (collectSlots) out.push(''); continue; }
          out.push(readList(false));
        } else if (rtype === 2) {
          const opts = u8();
          if (opts & 0x08) skipNudge();
          u8(); // typeface
          const mtcode = (opts & 0x20) ? 0 : u16();
          if (opts & 0x04) u8();
          if (opts & 0x10) u16();
          let ch = '';
          if (hasVni && mtcode === 0x00F1) ch = 'đ';
          else if (mtcode >= 32 && mtcode < 127) ch = String.fromCharCode(mtcode);
          else if (MTCODE_MAP[mtcode] !== undefined) ch = MTCODE_MAP[mtcode];
          else if (mtcode > 127 && mtcode < 0xE000) ch = String.fromCharCode(mtcode);

          if (opts & 0x01) {
            const embs = readList(true);
            embs.forEach(e => {
              if (e === 'BAR') ch = `\\overline{${ch}}`;
              else if (e === 'VEC') ch = `\\overrightarrow{${ch}}`;
              else if (e === 'HAT') ch = `\\widehat{${ch}}`;
              else if (e === 'PRIME') ch = ch + "'";
              else if (e === 'DPRIME') ch = ch + "''";
              else if (e === 'DOT') ch = `\\dot{${ch}}`;
            });
          }
          out.push(ch);
        } else if (rtype === 3) {
          const opts = u8();
          if (opts & 0x08) skipNudge();
          const sel = u8();
          const v = readVar();
          u8(); // tmpl_opts
          const slots = readList(true);
          out.push(formatTmpl(sel, v, slots));
        } else if (rtype === 4) {
          const opts = u8();
          if (opts & 0x08) skipNudge();
          u8(); u8();
          const lines = readList(true);
          out.push(lines.length > 1 ? `\\begin{cases}${lines.join(' \\\\ ')}\\end{cases}` : lines.join(''));
        } else if (rtype === 5) {
          const opts = u8();
          if (opts & 0x08) skipNudge();
          u8(); u8(); u8(); u8();
          const rows = u8(), cols = u8();
          pos += Math.ceil(((rows + 1) * 2) / 8) + Math.ceil(((cols + 1) * 2) / 8);
          const cells = readList(true);
          const rowStrs = [];
          for (let r = 0; r < rows; r++) rowStrs.push(cells.slice(r * cols, (r + 1) * cols).join(' & '));
          out.push(`\\begin{pmatrix}${rowStrs.join(' \\\\ ')}\\end{pmatrix}`);
        } else if (rtype === 6) {
          const opts = u8();
          if (opts & 0x08) skipNudge();
          const emb = u8();
          const map = { 2: 'DOT', 3: 'DDOT', 8: 'PRIME', 9: 'DPRIME', 12: 'HAT', 17: 'BAR', 19: 'VEC', 20: 'VEC' };
          out.push(map[emb] || '');
        } else if (rtype === 7) {
          const n = u8();
          for (let k = 0; k < n; k++) { u8(); u16(); }
        } else if (rtype === 8) { u16(); u8(); }
        else if (rtype === 9) {
          const b = u8();
          if (b === 100) { u8(); s16(); }
          else if (b === 101) s16();
          else u8();
        } else if (rtype >= 10 && rtype <= 14) { /* FULL, SUB, SUB2, SYM, SUBSYM */ }
        else if (rtype === 15) { mtefUint(); }
        else if (rtype === 16) {
          const opts = u8();
          pos += (opts & 0x01) ? 8 : 6;
          if (opts & 0x04) skipCstr();
        } else if (rtype === 17) { u8(); skipCstr(); }
        else if (rtype === 18) {
          u8(); skipDimArray(); skipDimArray();
          const ns = u8();
          for (let k = 0; k < ns; k++) { const fd = u8(); if (fd !== 0) u8(); }
        } else if (rtype === 19) { skipCstr(); }
        else break;
      }
      return collectSlots ? out : out.join('');
    };

    return String(readList(false) || '').replace(/\s+/g, ' ').trim();
  }

  // Chuyển Word Equation (OMML <m:oMath>) -> LaTeX
  function ommlNodeToLatex(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    const ln = node.localName || '';
    const childByName = (name) => Array.from(node.childNodes || []).find(c => c.localName === name);
    const childrenByName = (name) => Array.from(node.childNodes || []).filter(c => c.localName === name);
    const childrenLatex = (el) => Array.from((el || node).childNodes || []).map(ommlNodeToLatex).join('');

    if (ln === 't') {
      let t = node.textContent || '';
      const sym = {
        '×': '\\times ', '÷': '\\div ', '±': '\\pm ', '≤': '\\le ', '≥': '\\ge ',
        '≠': '\\ne ', '≈': '\\approx ', '∞': '\\infty ', '·': '\\cdot ', '⋅': '\\cdot ',
        '→': '\\to ', '⇒': '\\Rightarrow ', '⇔': '\\Leftrightarrow ', '−': '-',
        'π': '\\pi ', 'μ': '\\mu ', 'α': '\\alpha ', 'β': '\\beta ', 'γ': '\\gamma ',
        'δ': '\\delta ', 'Δ': '\\Delta ', 'Ω': '\\Omega ', 'φ': '\\varphi ', 'ω': '\\omega ',
        '∫': '\\int ', '∑': '\\sum ', '∏': '\\prod ', '∈': '\\in ', '°': '^\\circ '
      };
      return t.split('').map(c => sym[c] || c).join('');
    }
    if (ln === 'f') {
      return `\\dfrac{${childrenLatex(childByName('num'))}}{${childrenLatex(childByName('den'))}}`;
    }
    if (ln === 'sSup') {
      return `${childrenLatex(childByName('e'))}^{${childrenLatex(childByName('sup'))}}`;
    }
    if (ln === 'sSub') {
      return `${childrenLatex(childByName('e'))}_{${childrenLatex(childByName('sub'))}}`;
    }
    if (ln === 'sSubSup') {
      return `${childrenLatex(childByName('e'))}_{${childrenLatex(childByName('sub'))}}^{${childrenLatex(childByName('sup'))}}`;
    }
    if (ln === 'rad') {
      const deg = childrenLatex(childByName('deg')).trim();
      const base = childrenLatex(childByName('e'));
      return deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
    }
    if (ln === 'acc') {
      const pr = childByName('accPr');
      const chrEl = pr ? Array.from(pr.childNodes || []).find(c => c.localName === 'chr') : null;
      const ch = chrEl ? (chrEl.getAttribute('m:val') || chrEl.getAttribute('val') || '') : '';
      const base = childrenLatex(childByName('e'));
      if (ch === '⃗' || ch === '→') return `\\overrightarrow{${base}}`;
      if (ch === '^' || ch === '̂') return `\\widehat{${base}}`;
      return `\\overline{${base}}`;
    }
    if (ln === 'bar') {
      return `\\overline{${childrenLatex(childByName('e'))}}`;
    }
    if (ln === 'nary') {
      const pr = childByName('naryPr');
      const chrEl = pr ? Array.from(pr.childNodes || []).find(c => c.localName === 'chr') : null;
      const ch = chrEl ? (chrEl.getAttribute('m:val') || chrEl.getAttribute('val') || '∫') : '∫';
      const opMap = { '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint', '∑': '\\sum', '∏': '\\prod', '⋃': '\\bigcup', '⋂': '\\bigcap' };
      const op = opMap[ch] || '\\int';
      const lo = childrenLatex(childByName('sub')).trim();
      const hi = childrenLatex(childByName('sup')).trim();
      const body = childrenLatex(childByName('e'));
      const lim = (lo ? `_{${lo}}` : '') + (hi ? `^{${hi}}` : '');
      return lim ? `${op}\\limits${lim} ${body}` : `${op} ${body}`;
    }
    if (ln === 'limLow') {
      return `${childrenLatex(childByName('e'))}\\limits_{${childrenLatex(childByName('lim'))}}`;
    }
    if (ln === 'limUpp') {
      return `${childrenLatex(childByName('e'))}\\limits^{${childrenLatex(childByName('lim'))}}`;
    }
    if (ln === 'd') {
      const pr = childByName('dPr');
      let beg = '(', end = ')';
      if (pr) {
        const bEl = Array.from(pr.childNodes || []).find(c => c.localName === 'begChr');
        const eEl = Array.from(pr.childNodes || []).find(c => c.localName === 'endChr');
        if (bEl) beg = bEl.getAttribute('m:val') || bEl.getAttribute('val') || '(';
        if (eEl) end = eEl.getAttribute('m:val') || eEl.getAttribute('val') || ')';
      }
      const inner = childrenByName('e').map(childrenLatex).join(', ');
      if (beg === '{' && (!end || end === '')) return `\\begin{cases}${inner}\\end{cases}`;
      return `\\left${beg === '{' ? '\\{' : beg}${inner}\\right${end === '}' ? '\\}' : (end || '.')}`;
    }
    if (ln === 'eqArr') {
      const rows = childrenByName('e').map(childrenLatex);
      return rows.length > 1 ? `\\begin{cases}${rows.join(' \\\\ ')}\\end{cases}` : rows.join('');
    }
    if (ln === 'm') {
      const rows = childrenByName('mr').map(mr =>
        Array.from(mr.childNodes || []).filter(c => c.localName === 'e').map(childrenLatex).join(' & ')
      );
      return `\\begin{pmatrix}${rows.join(' \\\\ ')}\\end{pmatrix}`;
    }
    if (ln === 'rPr' || ln === 'fPr' || ln === 'sSupPr' || ln === 'sSubPr' || ln === 'sSubSupPr' || ln === 'radPr' || ln === 'accPr' || ln === 'naryPr' || ln === 'dPr' || ln === 'barPr' || ln === 'mPr' || ln === 'ctrlPr' || ln === 'argPr') {
      return '';
    }
    return childrenLatex(node);
  }

  // Trích xuất toàn bộ nội dung Word (.docx): giữ nguyên công thức Word Equation + MathType + ảnh thật PNG/JPG + in đậm/gạch chân
  async function extractRichDocxWithJSZip(file, onStatus) {
    await ensureJSZip();
    const buf = await file.arrayBuffer();
    const zip = await global.JSZip.loadAsync(buf);
    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) throw new Error('Không tìm thấy word/document.xml trong tệp Word.');

    const docXmlStr = await docXmlFile.async('string');
    const relsFile = zip.file('word/_rels/document.xml.rels');
    const relsStr = relsFile ? await relsFile.async('string') : '';

    const parser = new DOMParser();
    const relsMap = {};
    if (relsStr) {
      const relsDoc = parser.parseFromString(relsStr, 'application/xml');
      Array.from(relsDoc.getElementsByTagName('Relationship')).forEach(el => {
        const id = el.getAttribute('Id');
        const target = el.getAttribute('Target');
        if (id && target) relsMap[id] = target.replace(/^\/+/, '');
      });
    }

    // 1. Giải mã trước toàn bộ MathType OLE (.bin)
    const oleLatexByRelId = {};
    const oleEntries = Object.entries(relsMap).filter(([, t]) => /embeddings\/.*\.bin$/i.test(t));
    if (oleEntries.length > 0 && onStatus) {
      onStatus(`Đang giải mã ${oleEntries.length} công thức MathType trong file Word...`);
    }
    for (const [rid, target] of oleEntries) {
      const zipPath = target.startsWith('word/') ? target : ('word/' + target.replace(/^\.\.\//, ''));
      const f = zip.file(zipPath);
      if (!f) continue;
      try {
        const bytes = await f.async('uint8array');
        const eqNative = extractEquationNativeFromOle(bytes);
        if (eqNative) {
          const tex = decodeMathTypeMtef5(eqNative);
          if (tex) oleLatexByRelId[rid] = tex;
        }
      } catch (e) {}
    }

    // 2. Bóc tách và nén gọn toàn bộ ảnh thật (PNG/JPG/WEBP/GIF) trong word/media/ (bỏ qua file .wmf là ảnh phụ của MathType)
    const docImagesMap = {};
    const imgTokenByRelId = {};
    let imgCounter = 0;
    const mediaEntries = Object.entries(relsMap).filter(([, t]) => /media\/.*\.(png|jpe?g|gif|webp)$/i.test(t));
    if (mediaEntries.length > 0 && onStatus) {
      onStatus(`Đang trích xuất ${mediaEntries.length} hình ảnh từ file Word...`);
    }
    for (const [rid, target] of mediaEntries) {
      const zipPath = target.startsWith('word/') ? target : ('word/' + target.replace(/^\.\.\//, ''));
      const f = zip.file(zipPath);
      if (!f) continue;
      try {
        const blob = await f.async('blob');
        const dataUrl = await compressEmbeddedDocImage(blob, 860, 95);
        if (dataUrl) {
          imgCounter++;
          const tok = `[DOC_IMG_${imgCounter}]`;
          docImagesMap[tok] = dataUrl;
          imgTokenByRelId[rid] = tok;
        }
      } catch (e) {}
    }

    // 3. Duyệt cây XML word/document.xml theo đúng thứ tự câu hỏi
    const xmlDoc = parser.parseFromString(docXmlStr, 'application/xml');
    const body = xmlDoc.getElementsByTagNameNS('*', 'body')[0];
    if (!body) throw new Error('Cấu trúc XML của file Word không hợp lệ.');

    const getAttrAny = (el, local) => {
      if (!el || !el.attributes) return '';
      for (let i = 0; i < el.attributes.length; i++) {
        const a = el.attributes[i];
        if (a.localName === local || a.name === local || a.name.endsWith(':' + local)) return a.value || '';
      }
      return '';
    };

    const walkInline = (node) => {
      if (!node) return '';
      const ln = node.localName || '';
      if (ln === 'oMath' || ln === 'oMathPara') {
        const tex = ommlNodeToLatex(node).replace(/\s+/g, ' ').trim();
        return tex ? ` $${tex}$ ` : '';
      }
      if (ln === 'object') {
        // Tìm <o:OLEObject r:id="...">
        const oles = node.getElementsByTagNameNS('*', 'OLEObject');
        for (let i = 0; i < oles.length; i++) {
          const rid = getAttrAny(oles[i], 'id');
          if (rid && oleLatexByRelId[rid]) return ` $${oleLatexByRelId[rid]}$ `;
        }
        // Nếu OLE không phải MathType nhưng có ảnh raster (PNG/JPG) đính kèm
        const imgs = node.getElementsByTagNameNS('*', 'imagedata');
        for (let i = 0; i < imgs.length; i++) {
          const rid = getAttrAny(imgs[i], 'id');
          if (rid && imgTokenByRelId[rid]) return ` ${imgTokenByRelId[rid]} `;
        }
        return '';
      }
      if (ln === 'drawing' || ln === 'pict') {
        const blips = node.getElementsByTagNameNS('*', 'blip');
        const toks = [];
        for (let i = 0; i < blips.length; i++) {
          const rid = getAttrAny(blips[i], 'embed');
          if (rid && imgTokenByRelId[rid]) toks.push(imgTokenByRelId[rid]);
        }
        const vimgs = node.getElementsByTagNameNS('*', 'imagedata');
        for (let i = 0; i < vimgs.length; i++) {
          const rid = getAttrAny(vimgs[i], 'id');
          if (rid && imgTokenByRelId[rid]) toks.push(imgTokenByRelId[rid]);
        }
        // Bỏ qua text trong DrawingML fallback trùng lặp, chỉ lấy ảnh thật (nếu có)
        if (toks.length > 0) return ' ' + Array.from(new Set(toks)).join(' ') + ' ';
        return '';
      }
      if (ln === 'AlternateContent') {
        const choice = Array.from(node.childNodes || []).find(c => c.localName === 'Choice');
        const fallback = Array.from(node.childNodes || []).find(c => c.localName === 'Fallback');
        const cOut = choice ? walkInline(choice) : '';
        return cOut.trim() ? cOut : (fallback ? walkInline(fallback) : '');
      }
      if (ln === 'r') {
        let isBold = false, isUnderline = false, vertAlign = '';
        const rPr = Array.from(node.childNodes || []).find(c => c.localName === 'rPr');
        if (rPr) {
          Array.from(rPr.childNodes || []).forEach(p => {
            if (p.localName === 'b') {
              const v = getAttrAny(p, 'val');
              if (v !== '0' && v !== 'false') isBold = true;
            } else if (p.localName === 'u') {
              const v = getAttrAny(p, 'val');
              if (v !== 'none') isUnderline = true;
            } else if (p.localName === 'vertAlign') {
              vertAlign = getAttrAny(p, 'val');
            }
          });
        }
        let inner = '';
        Array.from(node.childNodes || []).forEach(c => {
          if (c.localName === 'rPr') return;
          if (c.localName === 't') inner += c.textContent || '';
          else if (c.localName === 'tab') inner += '\t';
          else if (c.localName === 'br' || c.localName === 'cr') inner += '\n';
          else inner += walkInline(c);
        });
        if (!inner) return '';
        if (vertAlign === 'superscript' && inner.trim().length <= 12 && !inner.includes('$')) {
          inner = `$^{${inner.trim()}}$`;
        } else if (vertAlign === 'subscript' && inner.trim().length <= 12 && !inner.includes('$')) {
          inner = `$_{${inner.trim()}}$`;
        }
        if (isUnderline && inner.trim()) inner = `<u>${inner}</u>`;
        if (isBold && inner.trim()) inner = `<b>${inner}</b>`;
        return inner;
      }
      if (ln === 'p') {
        return Array.from(node.childNodes || []).map(walkInline).join('').replace(/[ \t]+/g, ' ').trim();
      }
      if (ln === 'tbl') {
        const rows = [];
        Array.from(node.childNodes || []).forEach(tr => {
          if (tr.localName !== 'tr') return;
          const cells = [];
          Array.from(tr.childNodes || []).forEach(tc => {
            if (tc.localName !== 'tc') return;
            const cellLines = Array.from(tc.childNodes || []).map(walkInline).filter(Boolean);
            cells.push(cellLines.join(' '));
          });
          if (cells.some(Boolean)) rows.push(cells.join(' | '));
        });
        return rows.join('\n');
      }
      return Array.from(node.childNodes || []).map(walkInline).join('');
    };

    const blocks = [];
    Array.from(body.childNodes || []).forEach(ch => {
      if (ch.localName === 'p' || ch.localName === 'tbl' || ch.localName === 'sdt') {
        const txt = walkInline(ch).trim();
        if (txt) blocks.push(txt);
      }
    });

    return {
      richText: blocks.join('\n'),
      docImagesMap,
      mathTypeCount: Object.keys(oleLatexByRelId).length,
      imageCount: Object.keys(docImagesMap).length
    };
  }

  function resolveDocImagesOnQuestions(questions, docImagesMap) {
    if (!docImagesMap || Object.keys(docImagesMap).length === 0) return questions;
    return (questions || []).map(q => {
      const copy = { ...q };
      let tok = String(copy.image || '').trim();
      if (!tok && typeof copy.question === 'string') {
        const m = copy.question.match(/\[DOC_IMG_\d+\]/i);
        if (m) {
          tok = m[0].toUpperCase();
          copy.question = copy.question.replace(/\[DOC_IMG_\d+\]/gi, '').trim();
        }
      }
      if (tok && docImagesMap[tok]) {
        copy.image = docImagesMap[tok];
        copy.svg = ''; // Đã có ảnh thật sắc nét từ Word thì không cần vẽ đè SVG
      } else if (tok && !/^data:image\//i.test(tok)) {
        copy.image = '';
      }
      return copy;
    });
  }

  // Ghi nhớ model hoạt động nhanh nhất trong phiên (tránh gọi lại model 404 ở các trang sau)
  let cachedWorkingModel = '';

  // Gọi /api/convert: tự truyền preferredModel + lỗi 503 tự chờ ĐÚNG 5 GIÂY rồi tiếp tục
  async function callConvertApi(payload, onStatus) {
    const MAX_ATTEMPTS = 4;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 56000);
      const reqBody = { ...payload };
      if (cachedWorkingModel && !reqBody.preferredModel) {
        reqBody.preferredModel = cachedWorkingModel;
      }

      let res;
      try {
        res = await fetch('/api/convert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
          signal: controller.signal
        });
      } catch (netErr) {
        clearTimeout(timeoutId);
        if (attempt < MAX_ATTEMPTS - 1 && netErr.name !== 'AbortError') {
          await waitWithCountdown(5, 'Mạng chập chờn', onStatus);
          continue;
        }
        if (netErr.name === 'AbortError') {
          throw new Error('Quá thời gian chờ (56 giây) — đã bỏ qua phần này.');
        }
        throw new Error('Lỗi kết nối mạng tới máy chủ.');
      }
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.model) cachedWorkingModel = data.model;
        return data;
      }

      if (data.invalidKey || res.status === 401 || res.status === 403) {
        throw new Error(data.message || 'GEMINI_API_KEY không hợp lệ.');
      }
      if (res.status === 413) {
        throw new Error('Dữ liệu gửi lên vượt 4,5 MB — hãy chia nhỏ hơn.');
      }

      // Nếu model đang cache bị quá tải/hết lượt -> xóa cache để máy chủ tự chuyển model dự phòng mới
      const is503 = res.status === 503 || data.overloaded || /503|high demand|overloaded|temporarily unavailable/i.test(data.message || '');
      const is429 = res.status === 429 || /429|rate limit|quota/i.test(data.message || '');
      if (is503 || is429) cachedWorkingModel = '';

      if ((is503 || is429) && attempt < MAX_ATTEMPTS - 1) {
        const waitSec = is503 ? 5 : (attempt === 0 ? 5 : 10);
        const label = is503
          ? `Lỗi 503 (máy chủ bận, thử lại lần ${attempt + 1}/${MAX_ATTEMPTS - 1})`
          : `Đang giãn nhịp gửi (${attempt + 1}/${MAX_ATTEMPTS - 1})`;
        await waitWithCountdown(waitSec, label, onStatus);
        continue;
      }

      throw new Error(data.message || `Lỗi xử lý (HTTP ${res.status})`);
    }
    throw new Error('Máy chủ AI đang quá tải tạm thời (503).');
  }

  function cleanMammothHtml(html) {
    return String(html || '')
      .replace(/<img[^>]*>/gi, '')
      .replace(/<(?!\/?(?:b|strong|u|em|p|br|tr|td|th|li|table)\b)[^>]+>/gi, '')
      .replace(/<(\/?(?:b|strong|u|em|p|br|tr|td|th|li|table))\b[^>]*>/gi, '<$1>')
      .replace(/<p>\s*<\/p>/gi, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  // =========================================================================
  // BỘ TÁCH CÂU CỤC BỘ SIÊU TỐC (< 0.2s) — ĐẢM BẢO 100% KHÔNG MẤT CÂU NÀO!
  // Tách đủ PHẦN I (Nhiều lựa chọn), PHẦN II (Đúng/Sai), PHẦN III (Trả lời ngắn)
  // Tự động bỏ Ma trận đề & PHẦN TỰ LUẬN (Phần IV / Phần C)
  // =========================================================================
  function parseExamTextLocally(rawText) {
    let text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    // Bỏ số trang đứng 1 mình trên dòng
    text = text.replace(/^\s*\d{1,3}\s*$/gm, '');

    // Tự xuống dòng trước các tiêu đề phần lớn & tiêu đề bài/đề
    text = text.replace(
      /([^\n])\s+(PHẦN\s+(?:I|II|III|IV|A|B|C|V)\b|Phần\s+(?:I|II|III|IV|1|2|3|4)\b|ĐỀ\s+MINH\s+HỌA\s+\d+|BÀI\s+\d+\.)/g,
      '$1\n$2'
    );
    // Tự xuống dòng trước "Câu N:" hoặc "CÂU N." (chỉ chữ C viết hoa, KHÔNG cắt "cho câu 1 và câu 2:")
    text = text.replace(
      /([^\n])(?:(?:\s+)|(?<=[O\)\]\.>]))((?:<(?:b|strong|u)>\s*)*(?:Câu|CÂU)\s+\d+\s*(?:\[[^\]]+\])?\s*[:.)\-])/g,
      '$1\n$2'
    );

    const lines = text.split('\n');
    let section = 'none'; // 'none' | 'mcq' | 'tf' | 'short' | 'essay' | 'matrix'
    let sharedContext = '';
    let sharedUses = 0;
    const blocks = [];
    let curBlock = null;

    const flushBlock = () => {
      if (curBlock && curBlock.lines.length > 0) {
        blocks.push({ section: curBlock.section, text: curBlock.lines.join('\n').trim() });
      }
      curBlock = null;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const plain = line.replace(/<[^>]+>/g, '').trim();

      if (/^PHẦN\s+C\b.*TỰ\s+LUẬN|^PHẦN\s+IV\b|^Phần\s+IV\b|^PHẦN\s+4\b.*TỰ\s+LUẬN|^TỰ\s+LUẬN\b/i.test(plain)) {
        flushBlock(); section = 'essay'; sharedContext = ''; continue;
      }
      if (/^PHẦN\s+A\b.*MA\s+TRẬN|^I\.\s*MA\s+TRẬN/i.test(plain)) {
        flushBlock(); section = 'matrix'; sharedContext = ''; continue;
      }
      if (/^PHẦN\s+III\b|^Phần\s+III\b|^PHẦN\s+3\b.*TRẢ\s+LỜI\s+NGẮN/i.test(plain)) {
        flushBlock(); section = 'short'; sharedContext = ''; continue;
      }
      if (/^PHẦN\s+II\b|^Phần\s+II\b|^PHẦN\s+2\b.*ĐÚNG/i.test(plain)) {
        flushBlock(); section = 'tf'; sharedContext = ''; continue;
      }
      if (/^PHẦN\s+I\b(?![IV])|^Phần\s+I\b(?![IV])|^PHẦN\s+1\b.*LỰA\s+CHỌN/i.test(plain)) {
        flushBlock(); section = 'mcq'; sharedContext = ''; continue;
      }
      if (/^(?:ĐỀ\s+MINH\s+HỌA|PHẦN\s+B\.)/i.test(plain)) {
        flushBlock(); section = 'none'; sharedContext = ''; continue;
      }
      if (/^BÀI\s+\d+\./i.test(plain)) {
        flushBlock(); sharedContext = '';
        if (section === 'matrix') section = 'none';
        continue;
      }
      if (/^Thí\s+sinh\s+trả\s+lời\s+từ\s+câu/i.test(plain)) continue;
      if (section === 'essay' || section === 'matrix') continue;

      if (/^(?:\[DOC_IMG_\d+\]\s*)*Sử\s+dụng\s+(?:các\s+)?(?:thông\s+tin|dữ\s+kiện|đoạn)/i.test(plain)) {
        flushBlock();
        sharedContext = line;
        sharedUses = 0;
        continue;
      }

      if (/^\[DOC_IMG_\d+\]$/i.test(plain)) {
        if (curBlock) curBlock.lines.push(line);
        else sharedContext = sharedContext ? (sharedContext + '\n' + line) : line;
        continue;
      }

      if (/^(?:\[DOC_IMG_\d+\]\s*)*(?:Câu|CÂU)\s+\d+\s*(?:\[[^\]]+\])?\s*[:.)\-]/.test(plain)) {
        flushBlock();
        const prefixLines = [];
        if (sharedContext) {
          if (/^\[DOC_IMG_\d+\]$/i.test(sharedContext.trim())) {
            prefixLines.push(sharedContext);
            sharedContext = '';
          } else {
            const mQnum = plain.match(/(?:Câu|CÂU)\s+(\d+)/);
            const mRng = [...sharedContext.matchAll(/câu\s+(\d+)/gi)].map(m => parseInt(m[1], 10));
            if (mQnum && mRng.length > 0) {
              const qn = parseInt(mQnum[1], 10);
              const lo = Math.min(...mRng), hi = Math.max(...mRng);
              if (qn >= lo && qn <= hi) prefixLines.push(sharedContext);
              else sharedContext = '';
            } else if (sharedUses < 2) {
              prefixLines.push(sharedContext);
              sharedUses++;
            } else {
              sharedContext = '';
            }
          }
        }
        curBlock = { section, lines: [...prefixLines, line] };
        continue;
      }

      if (curBlock) curBlock.lines.push(line);
      else if (sharedContext) sharedContext += '\n' + line;
    }
    flushBlock();

    const hasAnsMarker = (s) => /<(?:b|strong|u)>/i.test(s);
    const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, '').trim();

    const questions = [];
    for (let b = 0; b < blocks.length; b++) {
      const secHint = blocks[b].section;
      let blk = blocks[b].text;

      let imgTok = '';
      const mImg = blk.match(/\[DOC_IMG_\d+\]/i);
      if (mImg) {
        imgTok = mImg[0].toUpperCase();
        blk = blk.replace(/\[DOC_IMG_\d+\]/gi, '').trim();
      }

      // 1. Thử tách PHẦN I (MCQ: A. B. C. D.)
      if (secHint === 'mcq' || secHint === 'none') {
        const optPat = /(?:^|\n|\t|\s)(?:<(?:b|strong|u)>\s*)*([A-D])\s*\.(?:\s*<\/(?:b|strong|u)>)*\s*/gm;
        const matches = [...blk.matchAll(optPat)];
        let seq = null;
        for (let i = 0; i < matches.length; i++) {
          if (matches[i][1] === 'A') {
            const found = { A: matches[i] };
            let curPos = i;
            for (const lt of ['B', 'C', 'D']) {
              for (let j = curPos + 1; j < matches.length; j++) {
                if (matches[j][1] === lt) { found[lt] = matches[j]; curPos = j; break; }
              }
            }
            if (found.A && found.B && found.C && found.D) {
              seq = [found.A, found.B, found.C, found.D];
              break;
            }
          }
        }
        if (seq) {
          let qStem = stripTags(blk.slice(0, seq[0].index)).trim();
          qStem = qStem.replace(/^(?:Câu|CÂU)\s+\d+\s*(?:\[[^\]]+\])?\s*[:.)\-]?\s*/, '').trim();
          const rawOpts = [
            blk.slice(seq[0].index + seq[0][0].length, seq[1].index).trim(),
            blk.slice(seq[1].index + seq[1][0].length, seq[2].index).trim(),
            blk.slice(seq[2].index + seq[2][0].length, seq[3].index).trim(),
            blk.slice(seq[3].index + seq[3][0].length).trim()
          ];
          const allBold = rawOpts.every(hasAnsMarker);
          const marked = [];
          rawOpts.forEach((ro, oi) => {
            const lc = seq[oi][0];
            if (hasAnsMarker(lc) || (hasAnsMarker(ro) && !allBold)) marked.push(oi);
          });
          const ans = marked.length === 1 ? marked[0] : null;
          const cleanOpts = rawOpts.map(ro => stripTags(ro).replace(/\s+/g, ' ').trim());
          if (qStem.length >= 3 && cleanOpts.filter(Boolean).length >= 2) {
            questions.push({
              type: 'mcq',
              question: qStem.replace(/[ \t]+/g, ' '),
              image: imgTok,
              svg: '',
              options: cleanOpts,
              answer: ans,
              source: ans !== null ? 'paper' : 'none',
              hint: '',
              solution: ''
            });
            continue;
          }
        }
      }

      // 2. Thử tách PHẦN II (Đúng/Sai: a) b) c) d))
      if (secHint === 'tf' || secHint === 'none') {
        const stPat = /(?:^|\n|\s)(?:<(?:b|strong|u)>\s*)*([a-d])\s*\)(?:\s*<\/(?:b|strong|u)>)*\s*/gm;
        const matches = [...blk.matchAll(stPat)];
        let bestSeq = null;
        const letters = ['a', 'b', 'c', 'd'];
        for (let si = 0; si < 2; si++) {
          for (let i = 0; i < matches.length; i++) {
            if (matches[i][1] === letters[si]) {
              const list = [matches[i]];
              let curPos = i;
              for (let k = si + 1; k < 4; k++) {
                for (let j = curPos + 1; j < matches.length; j++) {
                  if (matches[j][1] === letters[k]) { list.push(matches[j]); curPos = j; break; }
                }
              }
              if (list.length >= 3) { bestSeq = list; break; }
            }
          }
          if (bestSeq) break;
        }
        if (bestSeq) {
          let qStem = stripTags(blk.slice(0, bestSeq[0].index)).trim();
          qStem = qStem.replace(/^(?:Câu|CÂU)\s+\d+\s*(?:\[[^\]]+\])?\s*[:.)\-]?\s*/, '').trim();
          const stmts = bestSeq.map((stM, idxK) => {
            const endPos = idxK + 1 < bestSeq.length ? bestSeq[idxK + 1].index : blk.length;
            const stTxt = stripTags(blk.slice(stM.index + stM[0].length, endPos))
              .replace(/^\[[^\]]+\]\s*/, '')
              .replace(/\s+/g, ' ')
              .trim();
            return { text: stTxt, answer: null };
          });
          while (stmts.length < 4) stmts.push({ text: '', answer: null });
          if (qStem.length >= 3) {
            questions.push({
              type: 'tf',
              question: qStem,
              image: imgTok,
              svg: '',
              statements: stmts.slice(0, 4),
              source: 'none',
              hint: '',
              solution: ''
            });
            continue;
          }
        }
      }

      // 3. Tách PHẦN III (Trắc nghiệm Trả lời ngắn)
      if (secHint === 'short') {
        let qStem = stripTags(blk).trim();
        qStem = qStem.replace(/^(?:Câu|CÂU)\s+\d+\s*(?:\[[^\]]+\])?\s*[:.)\-]?\s*/, '').trim();
        if (qStem.length >= 5) {
          questions.push({
            type: 'short',
            question: qStem,
            image: imgTok,
            svg: '',
            shortAnswer: '',
            source: 'none',
            hint: '',
            solution: ''
          });
        }
      }
    }

    return questions;
  }

  // Bổ sung Đáp án + Gợi ý ngắn + Lời giải ngắn gọn (có chọn lọc) bằng AI theo từng lô 20 câu siêu nhanh!
  async function enrichQuestionsInBatches(questions, aiSuggest, onStatus) {
    if (!Array.isArray(questions) || questions.length === 0) return { questions: [], warnings: [] };
    const BATCH_SIZE = 20;
    const totalBatches = Math.ceil(questions.length / BATCH_SIZE);
    const warnings = [];
    const out = questions.map(q => JSON.parse(JSON.stringify(q)));

    for (let b = 0; b < totalBatches; b++) {
      const start = b * BATCH_SIZE;
      const end = Math.min(out.length, start + BATCH_SIZE);
      const compactItems = [];

      for (let idx = start; idx < end; idx++) {
        const q = out[idx];
        const hasAns = q.type === 'mcq'
          ? (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3)
          : (q.type === 'tf'
              ? (q.statements || []).every(s => s.answer === true || s.answer === false)
              : Boolean(q.shortAnswer && String(q.shortAnswer).trim()));

        if (q.type === 'mcq') {
          compactItems.push({ i: idx, t: 'mcq', hasAns, q: q.question, o: q.options });
        } else if (q.type === 'tf') {
          compactItems.push({ i: idx, t: 'tf', hasAns, q: q.question, s: (q.statements || []).map(x => x.text) });
        } else {
          compactItems.push({ i: idx, t: 'short', hasAns, q: q.question });
        }
      }

      if (onStatus) {
        onStatus(`Đã tách đủ ${out.length} câu! Đang tạo đáp án & gợi ý AI (lô ${b + 1}/${totalBatches})...`);
      }

      try {
        const res = await callConvertApi({
          mode: 'enrich',
          items: compactItems,
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);

        const enrichedList = Array.isArray(res.items) ? res.items : [];
        enrichedList.forEach(en => {
          const idx = en.i;
          if (idx < start || idx >= end || !out[idx]) return;
          const q = out[idx];
          if (en.hint) q.hint = en.hint;
          if (en.solution) q.solution = en.solution;

          if (aiSuggest) {
            if (q.type === 'mcq' && q.answer === null && typeof en.answer === 'number' && en.answer >= 0 && en.answer <= 3) {
              q.answer = en.answer;
              q.source = 'ai';
            } else if (q.type === 'tf' && Array.isArray(en.tfAnswers) && en.tfAnswers.length > 0) {
              let filledAny = false;
              (q.statements || []).forEach((st, sIdx) => {
                if (st.answer === null && typeof en.tfAnswers[sIdx] === 'boolean') {
                  st.answer = en.tfAnswers[sIdx];
                  filledAny = true;
                }
              });
              if (filledAny && q.source === 'none') q.source = 'ai';
            } else if (q.type === 'short' && !q.shortAnswer && en.shortAnswer) {
              q.shortAnswer = en.shortAnswer;
              q.source = 'ai';
            }
          }
        });

        if (b < totalBatches - 1) await sleep(350);
      } catch (err) {
        if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
        warnings.push(`Lô gợi ý AI ${b + 1}/${totalBatches} (câu ${start + 1}–${end}): giữ nguyên câu hỏi, chưa tải được gợi ý (${err.message})`);
      }
    }

    return { questions: out, warnings };
  }

  function splitTextChunks(text, maxChars = 4800) {
    const clean = String(text || '').trim();
    if (clean.length <= maxChars) return [clean];
    const chunks = [];
    let start = 0;

    while (start < clean.length) {
      let end = Math.min(clean.length, start + maxChars);
      if (end < clean.length) {
        const slice = clean.slice(start, end);
        const minPos = Math.floor(slice.length * 0.42);
        let bestOffset = -1;

        const qMatches = [...slice.matchAll(/(?:<p>\s*|<br>\s*|\n\s*)(?:<[^>]+>)*\s*(?:(?:Câu|CÂU)\s+\d+\s*(?:\[[^\]]+\])?\s*[:.)\-]|PHẦN\s+[I|V]+|BÀI\s+\d+|ĐỀ\s+MINH\s+HỌA)/g)];
        for (let i = qMatches.length - 1; i >= 0; i--) {
          if (qMatches[i].index >= minPos) { bestOffset = qMatches[i].index; break; }
        }
        if (bestOffset === -1) {
          const breakP = slice.lastIndexOf('</p>');
          const breakNl = slice.lastIndexOf('\n');
          const candidate = Math.max(breakP >= minPos ? breakP + 4 : -1, breakNl >= minPos ? breakNl : -1);
          if (candidate > 0) bestOffset = candidate;
        }
        if (bestOffset > 0) end = start + bestOffset;
      }

      const piece = clean.slice(start, end).trim();
      if (piece) chunks.push(piece);
      if (end <= start) break;
      start = end;
    }
    return chunks;
  }

  function extractPageTextFromItems(textContent) {
    const items = (textContent && Array.isArray(textContent.items)) ? textContent.items : [];
    const lines = [];
    let curLine = '';
    let lastY = null;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const str = String(it.str || '');
      const y = Array.isArray(it.transform) ? Math.round(it.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (curLine.trim()) lines.push(curLine.trim());
        curLine = str;
      } else {
        curLine += (curLine && !curLine.endsWith(' ') && !str.startsWith(' ') ? ' ' : '') + str;
      }
      if (y !== null) lastY = y;
      if (it.hasEOL) {
        if (curLine.trim()) lines.push(curLine.trim());
        curLine = '';
        lastY = null;
      }
    }
    if (curLine.trim()) lines.push(curLine.trim());
    return lines.join('\n').trim();
  }

  async function convertPreparedImages(preparedItems, aiSuggest, onStatus) {
    const allQuestions = [];
    const stats = [];
    const warnings = [];
    let totalSkipped = 0;

    for (let i = 0; i < preparedItems.length; i++) {
      const item = preparedItems[i];
      try {
        const compressed = item.dataUrl ? item : await compressImageToJpeg(item, 1320, 260);
        if (onStatus) {
          onStatus(`Đang quét ảnh ${i + 1}/${preparedItems.length} (${formatBytes(compressed.compressedBytes)}) — đã tách ${allQuestions.length} câu...`);
        }

        const res = await callConvertApi({
          mode: 'image',
          imageBase64: compressed.dataUrl,
          mimeType: 'image/jpeg',
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);

        const qList = Array.isArray(res.questions) ? res.questions : [];
        if (qList.length > 0) allQuestions.push(...qList);
        totalSkipped += Number(res.skippedCount || 0);

        stats.push({
          name: compressed.name || `Ảnh ${i + 1}`,
          before: formatBytes(compressed.originalBytes),
          after: formatBytes(compressed.compressedBytes),
          previewUrl: compressed.previewUrl,
          count: qList.length,
          model: res.model || ''
        });

        if (i < preparedItems.length - 1) await sleep(350);
      } catch (err) {
        if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
        warnings.push(`Ảnh ${i + 1} (${item.name || 'chụp'}): bỏ qua (${err.message})`);
      }
    }

    return { questions: allQuestions, stats, warnings, totalSkipped };
  }

  async function convertImages(files, aiSuggest, onStatus) {
    const prepared = [];
    const warnings = [];
    for (let i = 0; i < files.length; i++) {
      try {
        if (onStatus) onStatus(`Đang nén nhanh ảnh ${i + 1}/${files.length}...`);
        prepared.push(await compressImageToJpeg(files[i], 1320, 260));
      } catch (e) {
        warnings.push(`Ảnh ${i + 1}: ${e.message}`);
      }
    }
    if (prepared.length === 0 && warnings.length > 0) throw new Error(warnings.join('\n'));
    const res = await convertPreparedImages(prepared, aiSuggest, onStatus);
    res.warnings = [...warnings, ...(res.warnings || [])];
    return res;
  }

  async function convertPastedText(rawText, aiSuggest, onStatus) {
    const clean = String(rawText || '').trim();
    if (!clean) throw new Error('Vui lòng dán nội dung đề cương vào ô trống trước khi chuyển đổi!');

    // Thử tách cục bộ siêu tốc trước (0.1s, 100% đủ câu)
    const localQs = parseExamTextLocally(clean);
    if (localQs.length >= 2) {
      const enriched = await enrichQuestionsInBatches(localQs, aiSuggest, onStatus);
      return { questions: enriched.questions, stats: [], warnings: enriched.warnings, totalSkipped: 0 };
    }

    // Dự phòng bằng AI nếu văn bản không theo chuẩn "Câu 1..."
    const chunks = splitTextChunks(clean, 4800);
    const allQuestions = [];
    const warnings = [];
    let totalSkipped = 0;

    for (let i = 0; i < chunks.length; i++) {
      try {
        if (onStatus) onStatus(`Đang tách câu hỏi từ văn bản (phần ${i + 1}/${chunks.length}) — đã tách ${allQuestions.length} câu...`);
        const res = await callConvertApi({ mode: 'text', textContent: chunks[i], aiSuggest: Boolean(aiSuggest) }, onStatus);
        if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
        totalSkipped += Number(res.skippedCount || 0);
        if (i < chunks.length - 1) await sleep(350);
      } catch (err) {
        if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
        warnings.push(`Đoạn ${i + 1}/${chunks.length}: bỏ qua (${err.message})`);
      }
    }

    return { questions: allQuestions, stats: [], warnings, totalSkipped };
  }

  async function convertSingleFile(file, aiSuggest, onStatus) {
    if (!file) throw new Error('Chưa chọn tệp nào.');
    const name = (file.name || '').toLowerCase();
    const mime = (file.type || '').toLowerCase();

    if (name.endsWith('.doc') && !name.endsWith('.docx')) {
      throw new Error(
        'File có đuôi ".doc" (Word cũ 97-2003) chưa đọc trực tiếp được.\n\nCách xử lý nhanh:\n• Mở trong Word / WPS / Google Docs rồi "Lưu thành .docx" hoặc "Xuất PDF".\n• Hoặc copy chữ rồi dán vào nút "Dán chữ trực tiếp".'
      );
    }

    // 1. FILE WORD (.docx) — JSZip (OMML + MathType + ảnh thật) + Tách cục bộ 100% + AI bổ sung đáp án/gợi ý theo lô 20 câu!
    if (name.endsWith('.docx') || mime.includes('wordprocessingml')) {
      if (onStatus) onStatus(`Đang giải mã công thức & hình ảnh trong "${file.name}"...`);
      let richText = '';
      let docImagesMap = {};
      let extraMeta = '';

      try {
        const extractedDocx = await extractRichDocxWithJSZip(file, onStatus);
        richText = extractedDocx.richText;
        docImagesMap = extractedDocx.docImagesMap || {};
        extraMeta = `${extractedDocx.mathTypeCount} MathType, ${extractedDocx.imageCount} ảnh`;
      } catch (zipErr) {
        await ensureMammoth();
        const arrayBuf = await file.arrayBuffer();
        const result = await global.mammoth.convertToHtml({ arrayBuffer: arrayBuf });
        richText = cleanMammothHtml(result.value || '');
      }

      const plainCheck = richText.replace(/<[^>]+>/g, '').trim();
      if (!plainCheck) {
        throw new Error('File Word này không chứa văn bản (chỉ chứa ảnh chụp dán vào). Hãy xuất sang PDF hoặc chụp ảnh để quét!');
      }

      // Chế độ siêu tốc: Tách cục bộ 100% không mất câu nào!
      const localQs = parseExamTextLocally(richText);
      if (localQs.length >= 2) {
        const withImgs = resolveDocImagesOnQuestions(localQs, docImagesMap);
        const enriched = await enrichQuestionsInBatches(withImgs, aiSuggest, onStatus);
        return {
          questions: enriched.questions,
          stats: [{ name: file.name, before: formatBytes(file.size), after: `Siêu tốc (${extraMeta || 'Word'})`, count: enriched.questions.length }],
          warnings: enriched.warnings,
          totalSkipped: 0
        };
      }

      // Dự phòng nếu file Word không đánh số theo mẫu chuẩn
      const chunks = splitTextChunks(richText, 4800);
      const allQuestions = [];
      const warnings = [];
      let totalSkipped = 0;

      for (let i = 0; i < chunks.length; i++) {
        try {
          if (onStatus) onStatus(`Word: đang xử lý phần ${i + 1}/${chunks.length} — đã tách ${allQuestions.length} câu...`);
          const res = await callConvertApi({ mode: 'text', textContent: chunks[i], aiSuggest: Boolean(aiSuggest) }, onStatus);
          if (Array.isArray(res.questions)) {
            allQuestions.push(...resolveDocImagesOnQuestions(res.questions, docImagesMap));
          }
          totalSkipped += Number(res.skippedCount || 0);
          if (i < chunks.length - 1) await sleep(350);
        } catch (err) {
          if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
          warnings.push(`Word phần ${i + 1}/${chunks.length}: đã bỏ qua (${err.message})`);
        }
      }

      return {
        questions: allQuestions,
        stats: [{ name: file.name, before: formatBytes(file.size), after: `${chunks.length} phần Word`, count: allQuestions.length }],
        warnings,
        totalSkipped
      };
    }

    // 2. FILE PDF (.pdf) — Hybrid siêu tốc:
    //    - Trang văn bản sạch: ghép xuyên suốt toàn bộ các trang -> tách cục bộ 100% đủ câu (không mất câu chuyển trang!) -> AI bổ sung theo lô 20 câu (~15-25s cho 27 trang!)
    //    - Trang có ảnh / đồ thị / PDF scan: render ảnh JPEG 1320px/260KB quét từng trang với model đã cache
    if (name.endsWith('.pdf') || mime === 'application/pdf') {
      if (file.size > 30 * 1024 * 1024) {
        throw new Error('File PDF quá lớn (trên 30 MB). Vui lòng tách nhỏ trước khi tải lên!');
      }

      if (onStatus) onStatus(`Đang mở & đọc cấu trúc PDF "${file.name}"...`);
      await ensurePdfJs();
      const arrayBuf = await file.arrayBuffer();
      const pdf = await global.pdfjsLib.getDocument({ data: arrayBuf }).promise;
      const numPages = pdf.numPages;

      const OPS = global.pdfjsLib.OPS || {};
      const imgOpCodes = new Set([
        OPS.paintImageXObject,
        OPS.paintInlineImageXObject,
        OPS.paintImageMaskXObject,
        OPS.paintJpegXObject
      ].filter(v => v !== undefined));

      const textPagesJoined = [];
      const imagePageNums = [];

      for (let p = 1; p <= numPages; p++) {
        if (onStatus) onStatus(`Đang đọc nhanh trang PDF ${p}/${numPages}...`);
        const page = await pdf.getPage(p);
        let pageText = '';
        let hasRasterImage = false;

        try {
          const tc = await page.getTextContent();
          pageText = extractPageTextFromItems(tc);
        } catch (e) {}

        try {
          const opList = await page.getOperatorList();
          const fnArr = opList && opList.fnArray ? opList.fnArray : [];
          for (let k = 0; k < fnArr.length; k++) {
            if (imgOpCodes.has(fnArr[k])) { hasRasterImage = true; break; }
          }
        } catch (e) {}

        if (pageText.length >= 160 && !hasRasterImage) {
          textPagesJoined.push(pageText);
        } else {
          imagePageNums.push(p);
        }
      }

      const allQuestions = [];
      const stats = [];
      const warnings = [];
      let totalSkipped = 0;

      // Xử lý toàn bộ các trang chữ trong 1 lần tách cục bộ (ZERO câu bị rớt giữa các trang!)
      if (textPagesJoined.length > 0) {
        const mergedText = textPagesJoined.join('\n');
        const localQs = parseExamTextLocally(mergedText);

        if (localQs.length >= 2) {
          const enriched = await enrichQuestionsInBatches(localQs, aiSuggest, onStatus);
          allQuestions.push(...enriched.questions);
          warnings.push(...enriched.warnings);
          stats.push({
            name: `${file.name} (${textPagesJoined.length} trang chữ)`,
            before: formatBytes(file.size),
            after: 'Tách đủ 100%',
            count: enriched.questions.length
          });
        } else {
          // Dự phòng cho PDF chữ có định dạng lạ
          const chunks = splitTextChunks(mergedText, 4800);
          for (let c = 0; c < chunks.length; c++) {
            try {
              if (onStatus) onStatus(`PDF chữ: phần ${c + 1}/${chunks.length} — đã tách ${allQuestions.length} câu...`);
              const res = await callConvertApi({ mode: 'text', textContent: chunks[c], aiSuggest: Boolean(aiSuggest) }, onStatus);
              if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
              totalSkipped += Number(res.skippedCount || 0);
              if (c < chunks.length - 1) await sleep(350);
            } catch (err) {
              if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
              warnings.push(`PDF chữ phần ${c + 1}/${chunks.length}: đã bỏ qua (${err.message})`);
            }
          }
        }
      }

      // Xử lý các trang scan ảnh / trang có hình vẽ & đồ thị
      for (let idx = 0; idx < imagePageNums.length; idx++) {
        const pNum = imagePageNums[idx];
        try {
          if (onStatus) onStatus(`PDF ảnh/hình vẽ: trang ${pNum}/${numPages} [${idx + 1}/${imagePageNums.length}] — đã tách ${allQuestions.length} câu...`);
          const page = await pdf.getPage(pNum);
          const viewport = page.getViewport({ scale: 1.4 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport }).promise;

          let quality = 0.76;
          let dataUrl = canvas.toDataURL('image/jpeg', quality);
          let bytes = Math.round((dataUrl.length - 23) * 0.75);
          while (bytes > 260 * 1024 && quality > 0.52) {
            quality -= 0.08;
            dataUrl = canvas.toDataURL('image/jpeg', quality);
            bytes = Math.round((dataUrl.length - 23) * 0.75);
          }
          canvas.width = 0; canvas.height = 0;

          const res = await callConvertApi({
            mode: 'image',
            imageBase64: dataUrl,
            mimeType: 'image/jpeg',
            aiSuggest: Boolean(aiSuggest)
          }, onStatus);
          const qList = Array.isArray(res.questions) ? res.questions : [];
          if (qList.length > 0) allQuestions.push(...qList);
          totalSkipped += Number(res.skippedCount || 0);
          stats.push({ name: `${file.name} (Trang ${pNum})`, before: 'PDF ảnh', after: formatBytes(bytes), count: qList.length });
          if (idx < imagePageNums.length - 1) await sleep(350);
        } catch (err) {
          if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
          warnings.push(`PDF trang ${pNum}/${numPages}: đã bỏ qua (${err.message})`);
        }
      }

      return { questions: allQuestions, stats, warnings, totalSkipped };
    }

    if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|bmp|gif|heic|heif)$/i.test(name)) {
      return await convertImages([file], aiSuggest, onStatus);
    }

    if (name.endsWith('.txt') || name.endsWith('.md') || mime.startsWith('text/')) {
      if (onStatus) onStatus(`Đang đọc file văn bản "${file.name}"...`);
      const txt = await file.text();
      return await convertPastedText(txt, aiSuggest, onStatus);
    }

    throw new Error(`Tệp "${file.name}" chưa hỗ trợ. Hãy chọn Ảnh (.jpg/.png), PDF (.pdf), Word (.docx), hoặc Văn bản (.txt).`);
  }

  async function convertAnyFiles(fileList, aiSuggest, onStatus) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return { questions: [], stats: [], warnings: [], totalSkipped: 0 };

    const imageFiles = files.filter(f => (f.type || '').startsWith('image/') || /\.(jpg|jpeg|png|webp|bmp|gif|heic|heif)$/i.test(f.name || ''));
    const otherFiles = files.filter(f => !imageFiles.includes(f));

    const allQuestions = [];
    const allStats = [];
    const allWarnings = [];
    let totalSkipped = 0;

    if (imageFiles.length > 0) {
      const rImg = await convertImages(imageFiles, aiSuggest, onStatus);
      allQuestions.push(...(rImg.questions || []));
      allStats.push(...(rImg.stats || []));
      allWarnings.push(...(rImg.warnings || []));
      totalSkipped += Number(rImg.totalSkipped || 0);
    }

    for (let i = 0; i < otherFiles.length; i++) {
      const rDoc = await convertSingleFile(otherFiles[i], aiSuggest, onStatus);
      allQuestions.push(...(rDoc.questions || []));
      allStats.push(...(rDoc.stats || []));
      allWarnings.push(...(rDoc.warnings || []));
      totalSkipped += Number(rDoc.totalSkipped || 0);
    }

    return { questions: allQuestions, stats: allStats, warnings: allWarnings, totalSkipped };
  }

  // ĐỌC EXCEL NHIỀU SHEETS -> TÌM ĐÚNG SHEET CỦA LỚP, TỰ GỘP 2 CỘT HỌ ĐỆM + TÊN, SẮP XẾP ABC THEO TÊN
  function normalizeClassToken(str) {
    return String(str || '').toLowerCase().replace(/^(lớp|lop)\s*/i, '').replace(/[^a-z0-9]/g, '');
  }

  function textMatchesClass(haystack, targetToken) {
    if (!targetToken || !haystack) return false;
    const raw = String(haystack).toLowerCase();
    const escaped = targetToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    return rx.test(raw);
  }

  function extractNamesFromSingleSheet(sheet) {
    const rows = global.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (!rows || rows.length === 0) return [];

    let fullNameCol = -1, hoCol = -1, tenCol = -1, headerRowIdx = -1;

    for (let r = 0; r < Math.min(20, rows.length); r++) {
      const row = rows[r] || [];
      for (let c = 0; c < row.length; c++) {
        const cell = String(row[c] || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (!cell) continue;
        if (cell.includes('họ và tên') || cell.includes('ho va ten') || cell === 'họ tên' || cell === 'ho ten' || cell.includes('tên học sinh')) {
          fullNameCol = c;
          headerRowIdx = r;
        } else if (cell === 'họ' || cell === 'họ đệm' || cell === 'họ và tên đệm' || cell === 'ho dem' || cell === 'họ lót' || cell === 'ho lot') {
          hoCol = c;
          headerRowIdx = r;
        } else if (cell === 'tên' || cell === 'ten') {
          tenCol = c;
          headerRowIdx = r;
        }
      }
      if (fullNameCol !== -1 || (hoCol !== -1 && tenCol !== -1)) break;
    }

    let mergedSplitName = false;
    if (fullNameCol !== -1) {
      const merges = Array.isArray(sheet['!merges']) ? sheet['!merges'] : [];
      const hasMergeAcross = merges.some(m =>
        m.s && m.e && m.s.r <= headerRowIdx && m.e.r >= headerRowIdx && m.s.c === fullNameCol && m.e.c >= fullNameCol + 1
      );
      let nextColSingleWordHits = 0;
      for (let r = headerRowIdx + 1; r < Math.min(rows.length, headerRowIdx + 20); r++) {
        const v1 = cleanStudentDisplayName((rows[r] || [])[fullNameCol]);
        const v2 = cleanStudentDisplayName((rows[r] || [])[fullNameCol + 1]);
        if (v1 && v2 && v2.split(/\s+/).length === 1) nextColSingleWordHits++;
      }
      if (hasMergeAcross || nextColSingleWordHits >= 2) mergedSplitName = true;
    }

    const found = [];
    const seen = new Set();
    const pushName = (raw) => {
      const cleaned = cleanStudentDisplayName(raw);
      if (!cleaned) return;
      const words = cleaned.split(/\s+/).filter(Boolean);
      if (words.length < 2 || words.length > 7) return;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) { seen.add(key); found.push(cleaned); }
    };

    if (fullNameCol !== -1) {
      for (let r = headerRowIdx + 1; r < rows.length; r++) {
        const row = rows[r] || [];
        if (mergedSplitName) {
          const p1 = cleanStudentDisplayName(row[fullNameCol]);
          const p2 = cleanStudentDisplayName(row[fullNameCol + 1]);
          if (p1 || p2) pushName(`${p1} ${p2}`.trim());
        } else {
          pushName(row[fullNameCol]);
        }
      }
    } else if (hoCol !== -1 && tenCol !== -1) {
      for (let r = headerRowIdx + 1; r < rows.length; r++) {
        const row = rows[r] || [];
        const p1 = cleanStudentDisplayName(row[hoCol]);
        const p2 = cleanStudentDisplayName(row[tenCol]);
        if (p1 || p2) pushName(`${p1} ${p2}`.trim());
      }
    } else {
      const maxCols = Math.max(...rows.slice(0, 40).map(r => (r || []).length), 0);
      let bestPair = { c: -1, score: 0 };
      for (let c = 0; c < maxCols - 1; c++) {
        let pairScore = 0;
        for (let r = 0; r < rows.length; r++) {
          const w1 = cleanStudentDisplayName((rows[r] || [])[c]).split(/\s+/).filter(Boolean);
          const w2 = cleanStudentDisplayName((rows[r] || [])[c + 1]).split(/\s+/).filter(Boolean);
          if (w1.length >= 1 && w1.length <= 4 && w2.length === 1) pairScore++;
        }
        if (pairScore > bestPair.score) bestPair = { c, score: pairScore };
      }

      let bestSingle = { c: -1, score: 0 };
      for (let c = 0; c < maxCols; c++) {
        let score = 0;
        for (let r = 0; r < rows.length; r++) {
          const w = cleanStudentDisplayName((rows[r] || [])[c]).split(/\s+/).filter(Boolean);
          if (w.length >= 2 && w.length <= 6) score++;
        }
        if (score > bestSingle.score) bestSingle = { c, score };
      }

      if (bestPair.c !== -1 && bestPair.score >= 3 && bestPair.score >= bestSingle.score * 0.8) {
        for (let r = 0; r < rows.length; r++) {
          const p1 = cleanStudentDisplayName((rows[r] || [])[bestPair.c]);
          const p2 = cleanStudentDisplayName((rows[r] || [])[bestPair.c + 1]);
          if (p1 && p2) pushName(`${p1} ${p2}`.trim());
        }
      } else if (bestSingle.c !== -1 && bestSingle.score >= 1) {
        for (let r = 0; r < rows.length; r++) pushName((rows[r] || [])[bestSingle.c]);
      }
    }

    return found.sort(compareViName);
  }

  async function extractStudentNamesFromExcel(file, targetClassName = '') {
    await ensureXlsx();
    const buf = await file.arrayBuffer();
    const wb = global.XLSX.read(buf, { type: 'array' });
    const allSheets = wb.SheetNames || [];
    if (allSheets.length === 0) return { names: [], matchedSheet: '', allSheets: [] };

    const targetToken = normalizeClassToken(targetClassName);
    let chosenSheetName = '';

    if (allSheets.length === 1) {
      chosenSheetName = allSheets[0];
    } else if (targetToken) {
      chosenSheetName = allSheets.find(sn => textMatchesClass(sn, targetToken)) || '';
      if (!chosenSheetName) {
        for (const sn of allSheets) {
          const rows = global.XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '' }).slice(0, 10);
          const headerBlob = rows.map(r => (r || []).join(' ')).join(' ');
          if (textMatchesClass(headerBlob, targetToken)) { chosenSheetName = sn; break; }
        }
      }
      if (!chosenSheetName) {
        throw new Error(
          `File Excel có ${allSheets.length} sheet (${allSheets.join(', ')}) nhưng không tìm thấy sheet nào thuộc lớp "${targetClassName}".\nHãy chọn đúng lớp ở mục "Thêm vào lớp" khớp với tên sheet trong file Excel rồi tải lại!`
        );
      }
    } else {
      chosenSheetName = allSheets[0];
    }

    const names = extractNamesFromSingleSheet(wb.Sheets[chosenSheetName]);
    return { names, matchedSheet: chosenSheetName, allSheets };
  }

  global.DocProcessor = {
    cleanStudentDisplayName,
    compareViName,
    formatBytes,
    compressImageToJpeg,
    convertPreparedImages,
    convertImages,
    convertDocumentFile: convertSingleFile,
    convertAnyFiles,
    convertPastedText,
    extractStudentNamesFromExcel
  };
})(window);
