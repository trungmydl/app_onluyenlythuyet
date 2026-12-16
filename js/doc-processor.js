// Bộ xử lý tài liệu phía trình duyệt (Client-side):
// 1. Nén ảnh chụp đề cương từ 4-8MB xuống còn ~200-420KB (giữ sắc nét chữ tiếng Việt cho OCR chính xác)
// 2. Đọc file PDF (gửi trực tiếp nếu <= 3MB hoặc render từng trang nén JPEG nếu > 3MB)
// 3. Đọc file Word (.docx) giữ nguyên định dạng in đậm/gạch chân (đáp án) bằng Mammoth.js
// 4. Lọc danh sách họ tên đầy đủ từ file Excel (.xlsx/.xls/.csv) bằng SheetJS cho Admin

(function (global) {
  const VI_SPLIT_RX = /[^a-zA-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯưẠạẢảẤấẦầẨẩẪẫẬậẮắẰằẲẳẴẵẶặẸẹẺẻẼẽẾếỀềỂểỄễỆệỈỉỊịỌọỎỏỐốỒồỔổỖỗỘộỚớỜờỞởỠỡỢợỤụỦủỨứỪừỬửỮữỰựỲỳỴỵỶỷỸỹ\s]+/g;
  const HEADER_BLACKLIST = [
    'stt', 'số tt', 'so tt', 'họ và tên', 'ho va ten', 'họ tên', 'ho ten',
    'tên học sinh', 'ten hoc sinh', 'họ và tên học sinh', 'họ', 'họ đệm', 'họ và tên đệm',
    'tên', 'lớp', 'lop', 'ghi chú', 'ghi chu', 'điểm', 'diem', 'ngày sinh', 'ngay sinh',
    'giới tính', 'gioi tinh', 'nam', 'nữ', 'nu', 'danh sách', 'danh sach', 'trường', 'truong'
  ];

  function cleanStudentDisplayName(raw) {
    let s = String(raw || '');
    if (typeof s.normalize === 'function') s = s.normalize('NFC');
    const parts = s
      .split(VI_SPLIT_RX)
      .map(p => p.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
      .filter(p => !HEADER_BLACKLIST.includes(p.toLowerCase()));
    return parts.join(' ').trim();
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 KB';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function compressImageToJpeg(fileOrBlob, maxDim = 1600, targetMaxKB = 420) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được file ảnh.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('File ảnh bị lỗi hoặc định dạng không hỗ trợ.'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          let scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.round(w * scale);
          h = Math.round(h * scale);

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');

          let quality = 0.82;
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
            if (quality > 0.66) {
              quality -= 0.06;
            } else {
              w = Math.round(w * 0.86);
              h = Math.round(h * 0.86);
            }
          }

          resolve({
            dataUrl,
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

  async function callConvertApi(payload, onStatus) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        return data;
      }
      if (res.status === 429 && attempt < 2) {
        const waitSec = 12 * (attempt + 1);
        if (onStatus) onStatus(`API miễn phí đang bận, tự động thử lại sau ${waitSec} giây...`);
        await new Promise(r => setTimeout(r, waitSec * 1000));
        continue;
      }
      throw new Error(data.message || `Lỗi chuyển đổi (HTTP ${res.status})`);
    }
    throw new Error('Không thể kết nối API chuyển đổi sau nhiều lần thử.');
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Không đọc được file.'));
      r.readAsDataURL(file);
    });
  }

  function splitTextChunks(text, maxChars = 14000) {
    if (text.length <= maxChars) return [text];
    const chunks = [];
    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + maxChars);
      if (end < text.length) {
        const breakPos = text.lastIndexOf('</p>', end);
        const nlPos = text.lastIndexOf('\n', end);
        const best = Math.max(
          breakPos > start + maxChars * 0.5 ? breakPos + 4 : -1,
          nlPos > start + maxChars * 0.5 ? nlPos : -1
        );
        if (best > start) end = best;
      }
      chunks.push(text.slice(start, end));
      start = end;
    }
    return chunks;
  }

  async function convertImages(files, aiSuggest, onStatus) {
    const allQuestions = [];
    const stats = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (onStatus) onStatus(`Đang nén ảnh ${i + 1}/${files.length} (${f.name})...`);
      const compressed = await compressImageToJpeg(f, 1600, 420);
      stats.push({
        name: f.name,
        before: formatBytes(compressed.originalBytes),
        after: formatBytes(compressed.compressedBytes)
      });

      if (onStatus) {
        onStatus(`Ảnh ${i + 1}/${files.length}: Đã nén ${formatBytes(compressed.originalBytes)} → ${formatBytes(compressed.compressedBytes)}. Đang trích xuất chính xác nội dung...`);
      }

      const res = await callConvertApi({
        mode: 'image',
        imageBase64: compressed.dataUrl,
        mimeType: 'image/jpeg',
        aiSuggest: Boolean(aiSuggest)
      }, onStatus);

      if (Array.isArray(res.questions)) {
        allQuestions.push(...res.questions);
      }

      if (i < files.length - 1) {
        await new Promise(r => setTimeout(r, 1500));
      }
    }

    return { questions: allQuestions, stats };
  }

  async function convertDocumentFile(file, aiSuggest, onStatus) {
    const name = (file.name || '').toLowerCase();

    if (name.endsWith('.docx')) {
      if (!global.mammoth) {
        throw new Error('Thư viện đọc Word (Mammoth) chưa tải xong. Vui lòng kiểm tra kết nối mạng!');
      }
      if (onStatus) onStatus('Đang đọc nội dung file Word (giữ nguyên chữ in đậm / gạch chân)...');
      const arrayBuf = await file.arrayBuffer();
      const result = await global.mammoth.convertToHtml({ arrayBuffer: arrayBuf });
      const htmlText = (result.value || '').trim();
      if (!htmlText) throw new Error('Không đọc được nội dung chữ trong file Word này.');

      const chunks = splitTextChunks(htmlText, 14000);
      const allQuestions = [];
      for (let i = 0; i < chunks.length; i++) {
        if (onStatus) onStatus(`Đang trích xuất câu hỏi từ file Word (phần ${i + 1}/${chunks.length})...`);
        const res = await callConvertApi({
          mode: 'text',
          textContent: chunks[i],
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);
        if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
        if (i < chunks.length - 1) await new Promise(r => setTimeout(r, 1500));
      }
      return { questions: allQuestions, info: `Word (${chunks.length} phần)` };
    }

    if (name.endsWith('.pdf')) {
      if (file.size <= 3.0 * 1024 * 1024) {
        if (onStatus) onStatus(`Đang gửi file PDF (${formatBytes(file.size)}) cho AI trích xuất nguyên văn...`);
        const dataUrl = await fileToDataUrl(file);
        const res = await callConvertApi({
          mode: 'pdf',
          imageBase64: dataUrl,
          mimeType: 'application/pdf',
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);
        return { questions: res.questions || [], info: `PDF (${formatBytes(file.size)})` };
      }

      if (!global.pdfjsLib) {
        throw new Error('File PDF lớn hơn 3MB cần thư viện PDF.js nhưng chưa tải xong. Vui lòng thử lại!');
      }
      if (onStatus) onStatus('File PDF khá nặng, đang tự động tách & nén từng trang để quét...');
      const arrayBuf = await file.arrayBuffer();
      const pdf = await global.pdfjsLib.getDocument({ data: arrayBuf }).promise;
      const allQuestions = [];

      for (let p = 1; p <= pdf.numPages; p++) {
        if (onStatus) onStatus(`Đang xử lý & quét trang PDF ${p}/${pdf.numPages}...`);
        const page = await pdf.getPage(p);
        const viewport = page.getViewport({ scale: 1.6 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);

        const res = await callConvertApi({
          mode: 'image',
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);
        if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
        if (p < pdf.numPages) await new Promise(r => setTimeout(r, 1500));
      }
      return { questions: allQuestions, info: `PDF (${pdf.numPages} trang)` };
    }

    if (file.type && file.type.startsWith('image/')) {
      return await convertImages([file], aiSuggest, onStatus);
    }

    if (name.endsWith('.txt') || name.endsWith('.md')) {
      if (onStatus) onStatus('Đang đọc file văn bản...');
      const txt = await file.text();
      const chunks = splitTextChunks(txt, 14000);
      const allQuestions = [];
      for (let i = 0; i < chunks.length; i++) {
        if (onStatus) onStatus(`Đang trích xuất câu hỏi (phần ${i + 1}/${chunks.length})...`);
        const res = await callConvertApi({
          mode: 'text',
          textContent: chunks[i],
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);
        if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
      }
      return { questions: allQuestions, info: 'Văn bản' };
    }

    throw new Error('Định dạng file chưa hỗ trợ. Vui lòng chọn ảnh (.jpg/.png), PDF (.pdf), Word (.docx) hoặc Text (.txt).');
  }

  async function extractStudentNamesFromExcel(file) {
    if (!global.XLSX) {
      throw new Error('Thư viện đọc Excel (SheetJS) chưa tải xong. Vui lòng tải lại trang!');
    }
    const buf = await file.arrayBuffer();
    const wb = global.XLSX.read(buf, { type: 'array' });
    const foundNames = [];
    const seen = new Set();

    wb.SheetNames.forEach(sheetName => {
      const sheet = wb.Sheets[sheetName];
      const rows = global.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      if (!rows || rows.length === 0) return;

      let fullNameCol = -1;
      let hoCol = -1;
      let tenCol = -1;
      let headerRowIdx = -1;

      for (let r = 0; r < Math.min(15, rows.length); r++) {
        const row = rows[r] || [];
        for (let c = 0; c < row.length; c++) {
          const cell = String(row[c] || '').trim().toLowerCase().replace(/\s+/g, ' ');
          if (!cell) continue;
          if (cell.includes('họ và tên') || cell.includes('ho va ten') || cell === 'họ tên' || cell === 'ho ten' || cell.includes('tên học sinh')) {
            fullNameCol = c;
            headerRowIdx = r;
          } else if (cell === 'họ' || cell === 'họ đệm' || cell === 'họ và tên đệm' || cell === 'ho dem') {
            hoCol = c;
            headerRowIdx = r;
          } else if (cell === 'tên' || cell === 'ten') {
            tenCol = c;
            headerRowIdx = r;
          }
        }
        if (fullNameCol !== -1 || (hoCol !== -1 && tenCol !== -1)) break;
      }

      const pushName = (raw) => {
        const cleaned = cleanStudentDisplayName(raw);
        if (!cleaned) return;
        const words = cleaned.split(/\s+/).filter(Boolean);
        if (words.length < 2) return;
        const key = cleaned.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          foundNames.push(cleaned);
        }
      };

      if (fullNameCol !== -1) {
        for (let r = headerRowIdx + 1; r < rows.length; r++) {
          pushName((rows[r] || [])[fullNameCol]);
        }
      } else if (hoCol !== -1 && tenCol !== -1) {
        for (let r = headerRowIdx + 1; r < rows.length; r++) {
          const row = rows[r] || [];
          pushName(`${row[hoCol] || ''} ${row[tenCol] || ''}`.trim());
        }
      } else {
        const maxCols = Math.max(...rows.slice(0, 40).map(r => (r || []).length), 0);
        let bestCol = -1;
        let bestScore = 0;
        for (let c = 0; c < maxCols; c++) {
          let score = 0;
          for (let r = 0; r < rows.length; r++) {
            const cn = cleanStudentDisplayName((rows[r] || [])[c]);
            const words = cn.split(/\s+/).filter(Boolean);
            if (words.length >= 2 && words.length <= 6) score++;
          }
          if (score > bestScore) {
            bestScore = score;
            bestCol = c;
          }
        }
        if (bestCol !== -1 && bestScore >= 1) {
          for (let r = 0; r < rows.length; r++) {
            pushName((rows[r] || [])[bestCol]);
          }
        }
      }
    });

    return foundNames;
  }

  global.DocProcessor = {
    cleanStudentDisplayName,
    formatBytes,
    compressImageToJpeg,
    convertImages,
    convertDocumentFile,
    extractStudentNamesFromExcel
  };
})(window);
