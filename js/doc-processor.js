// Bộ xử lý tài liệu v8 phía trình duyệt:
// - Chạy tuần tự 1 luồng ổn định (hạn chế tối đa lỗi 503 và không bao giờ treo vòng lặp)
// - Tăng tốc bằng làm sạch HTML thừa của Word (giảm 30-50% dung lượng), nén ảnh gọn (280KB), nhịp nghỉ tối ưu 700ms
// - Lỗi 503 tự động chờ đúng 5 giây (đếm ngược) rồi tiếp tục; phần lỗi tự bỏ qua an toàn
// - Nạp lười Mammoth / PDF.js / SheetJS chỉ khi cần; lọc Excel nhiều sheet theo đúng lớp & sắp xếp ABC theo tên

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

  function compressImageToJpeg(fileOrBlob, maxDim = 1360, targetMaxKB = 280) {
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

  // Gọi /api/convert: Lỗi 503 tự chờ ĐÚNG 5 GIÂY rồi tiếp tục (tối đa 4 lần thử)
  async function callConvertApi(payload, onStatus) {
    const MAX_ATTEMPTS = 4;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 56000);
      let res;
      try {
        res = await fetch('/api/convert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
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
      if (res.ok && data.success) return data;

      if (data.invalidKey || res.status === 401 || res.status === 403) {
        throw new Error(data.message || 'GEMINI_API_KEY không hợp lệ.');
      }
      if (res.status === 413) {
        throw new Error('Dữ liệu gửi lên vượt 4,5 MB — hãy chia nhỏ hơn.');
      }

      const is503 = res.status === 503 || data.overloaded || /503|high demand|overloaded|temporarily unavailable/i.test(data.message || '');
      const is429 = res.status === 429 || /429|rate limit|quota/i.test(data.message || '');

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

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Không đọc được tệp từ bộ nhớ máy.'));
      r.readAsDataURL(file);
    });
  }

  // Làm sạch HTML thừa từ Word (.docx) — giữ đúng <b>, <strong>, <u>, <em> để nhận diện đáp án in đậm/gạch chân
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

  function splitTextChunks(text, maxChars = 6500) {
    const clean = String(text || '').trim();
    if (clean.length <= maxChars) return [clean];
    const chunks = [];
    let start = 0;

    while (start < clean.length) {
      let end = Math.min(clean.length, start + maxChars);
      if (end < clean.length) {
        const slice = clean.slice(start, end);
        const minPos = Math.floor(slice.length * 0.45);
        let bestOffset = -1;

        const qMatches = [...slice.matchAll(/(?:<p>\s*|<br>\s*|\n\s*)(?:<[^>]+>)*\s*Câu\s+\d+\s*[:.)\-]/gi)];
        for (let i = qMatches.length - 1; i >= 0; i--) {
          if (qMatches[i].index >= minPos) {
            bestOffset = qMatches[i].index;
            break;
          }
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

  // Quét tuần tự từng ảnh (ổn định như v6, ít bị 503, KHÔNG bao giờ treo vòng lặp)
  async function convertPreparedImages(preparedItems, aiSuggest, onStatus) {
    const allQuestions = [];
    const stats = [];
    const warnings = [];
    let totalSkipped = 0;

    for (let i = 0; i < preparedItems.length; i++) {
      const item = preparedItems[i];
      try {
        const compressed = item.dataUrl ? item : await compressImageToJpeg(item, 1360, 280);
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

        if (i < preparedItems.length - 1) await sleep(700);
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
        if (onStatus) onStatus(`Đang nén ảnh ${i + 1}/${files.length}...`);
        prepared.push(await compressImageToJpeg(files[i], 1360, 280));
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
    const chunks = splitTextChunks(clean, 6500);
    const allQuestions = [];
    const warnings = [];
    let totalSkipped = 0;

    for (let i = 0; i < chunks.length; i++) {
      try {
        if (onStatus) onStatus(`Đang tách câu hỏi từ văn bản (phần ${i + 1}/${chunks.length}) — đã tách ${allQuestions.length} câu...`);
        const res = await callConvertApi({
          mode: 'text',
          textContent: chunks[i],
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);
        if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
        totalSkipped += Number(res.skippedCount || 0);
        if (i < chunks.length - 1) await sleep(700);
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

    // Word (.docx): làm sạch HTML rác + tách ~6.500 ký tự + chạy tuần tự 1 luồng (nhanh, ít 503, không bao giờ treo)
    if (name.endsWith('.docx') || mime.includes('wordprocessingml')) {
      if (onStatus) onStatus(`Đang đọc file Word "${file.name}"...`);
      await ensureMammoth();
      const arrayBuf = await file.arrayBuffer();
      const result = await global.mammoth.convertToHtml({ arrayBuffer: arrayBuf });
      const cleanHtml = cleanMammothHtml(result.value || '');
      const plainCheck = cleanHtml.replace(/<[^>]+>/g, '').trim();
      if (!plainCheck) {
        throw new Error('File Word này không chứa văn bản (chỉ chứa ảnh chụp dán vào). Hãy xuất sang PDF hoặc chụp ảnh để quét!');
      }

      const chunks = splitTextChunks(cleanHtml, 6500);
      const allQuestions = [];
      const warnings = [];
      let totalSkipped = 0;

      for (let i = 0; i < chunks.length; i++) {
        try {
          if (onStatus) onStatus(`Word: đang xử lý phần ${i + 1}/${chunks.length} — đã tách ${allQuestions.length} câu...`);
          const res = await callConvertApi({
            mode: 'text',
            textContent: chunks[i],
            aiSuggest: Boolean(aiSuggest)
          }, onStatus);
          if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
          totalSkipped += Number(res.skippedCount || 0);
          if (i < chunks.length - 1) await sleep(700);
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

    // PDF (.pdf): <= 1.2 MB gửi trực tiếp; > 1.2 MB tách & quét tuần tự từng trang
    if (name.endsWith('.pdf') || mime === 'application/pdf') {
      if (file.size > 25 * 1024 * 1024) {
        throw new Error('File PDF quá lớn (trên 25 MB). Vui lòng tách nhỏ trước khi tải lên!');
      }

      if (file.size <= 1.2 * 1024 * 1024) {
        if (onStatus) onStatus(`Đang trích xuất file PDF (${formatBytes(file.size)})...`);
        const dataUrl = await fileToDataUrl(file);
        const res = await callConvertApi({
          mode: 'pdf',
          imageBase64: dataUrl,
          mimeType: 'application/pdf',
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);
        const list = res.questions || [];
        return {
          questions: list,
          stats: [{ name: file.name, before: formatBytes(file.size), after: 'PDF trực tiếp', count: list.length }],
          warnings: [],
          totalSkipped: Number(res.skippedCount || 0)
        };
      }

      if (onStatus) onStatus(`Đang đọc & tách trang PDF (${formatBytes(file.size)})...`);
      await ensurePdfJs();
      const arrayBuf = await file.arrayBuffer();
      const pdf = await global.pdfjsLib.getDocument({ data: arrayBuf }).promise;
      const allQuestions = [];
      const stats = [];
      const warnings = [];
      let totalSkipped = 0;

      for (let p = 1; p <= pdf.numPages; p++) {
        try {
          if (onStatus) onStatus(`PDF: đang quét trang ${p}/${pdf.numPages} — đã tách ${allQuestions.length} câu...`);
          const page = await pdf.getPage(p);
          const viewport = page.getViewport({ scale: 1.45 });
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
          while (bytes > 280 * 1024 && quality > 0.54) {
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
          allQuestions.push(...qList);
          totalSkipped += Number(res.skippedCount || 0);
          stats.push({ name: `${file.name} (Trang ${p})`, before: 'PDF', after: formatBytes(bytes), count: qList.length });
          if (p < pdf.numPages) await sleep(700);
        } catch (err) {
          if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
          warnings.push(`PDF trang ${p}/${pdf.numPages}: đã bỏ qua (${err.message})`);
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
