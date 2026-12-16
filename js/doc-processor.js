// Bộ xử lý tài liệu chặt chẽ phía trình duyệt (Client-side):
// 1. Nén ảnh chụp đề cương từ 4-10MB xuống ~180-380KB (giữ sắc nét chữ tiếng Việt cho OCR) + tạo thumbnail xem trước
// 2. Xử lý linh hoạt nhiều định dạng từ Trình duyệt tệp điện thoại (Download/Drive/Zalo): Ảnh, PDF, Word (.docx), TXT
// 3. Tự động tách & nén từng trang PDF nếu file > 2.5MB, giữ lại các câu đã quét nếu trang sau gặp sự cố mạng
// 4. Hỗ trợ chuyển đổi văn bản dán trực tiếp (khi HS copy đề cương từ Zalo / Word / file .doc cũ)
// 5. Lọc danh sách Họ và Tên đầy đủ từ file Excel (.xlsx/.xls/.csv) cho Admin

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

  function isHeicFile(file) {
    const n = (file?.name || '').toLowerCase();
    const t = (file?.type || '').toLowerCase();
    return n.endsWith('.heic') || n.endsWith('.heif') || t.includes('heic') || t.includes('heif');
  }

  // Nén ảnh chụp điện thoại về ~180-380KB, giữ sắc nét chữ tiếng Việt (1600px)
  function compressImageToJpeg(fileOrBlob, maxDim = 1600, targetMaxKB = 380) {
    return new Promise((resolve, reject) => {
      if (!fileOrBlob) return reject(new Error('Không có dữ liệu ảnh.'));
      if (isHeicFile(fileOrBlob)) {
        return reject(new Error('Ảnh định dạng HEIC (iPhone) chưa được trình duyệt đọc trực tiếp. Hãy chụp trực tiếp bằng nút "Chụp hình đề cương" hoặc đổi định dạng ảnh sang JPG/PNG!'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp ảnh từ thiết bị.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Không thể giải mã tệp ảnh này (file hỏng hoặc định dạng không hỗ trợ).'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) return reject(new Error('Ảnh có kích thước không hợp lệ.'));

          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');

          let quality = 0.82;
          let dataUrl = '';
          let compressedBytes = 0;

          for (let attempt = 0; attempt < 6; attempt++) {
            canvas.width = w;
            canvas.height = h;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            dataUrl = canvas.toDataURL('image/jpeg', quality);
            compressedBytes = Math.round((dataUrl.length - 23) * 0.75);
            if (compressedBytes <= targetMaxKB * 1024) break;
            if (quality > 0.64) {
              quality -= 0.06;
            } else {
              w = Math.max(600, Math.round(w * 0.86));
              h = Math.max(600, Math.round(h * 0.86));
            }
          }

          // Tạo ảnh xem trước nhỏ gọn (~160px) để đối chiếu
          const thumbCanvas = document.createElement('canvas');
          const thumbScale = Math.min(1, 220 / Math.max(w, h));
          thumbCanvas.width = Math.max(1, Math.round(w * thumbScale));
          thumbCanvas.height = Math.max(1, Math.round(h * thumbScale));
          thumbCanvas.getContext('2d').drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
          const previewUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);

          resolve({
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

  // Gọi API /api/convert có kiểm soát timeout và tự chờ thử lại khi lỗi 429
  async function callConvertApi(payload, onStatus) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 58000);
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
        if (netErr.name === 'AbortError') {
          throw new Error('Quá thời gian chờ AI (58 giây) do ảnh/tài liệu quá dày chữ. Hãy chia nhỏ trang chụp hoặc tách file ngắn hơn rồi thử lại!');
        }
        throw new Error('Lỗi kết nối mạng tới máy chủ. Vui lòng kiểm tra Wifi/4G rồi thử lại!');
      }
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        return data;
      }
      if (res.status === 413) {
        throw new Error('Tệp gửi lên vượt quá giới hạn dung lượng (4,5 MB). Hãy chụp ảnh từng trang hoặc nén file nhỏ hơn!');
      }
      if (res.status === 429 && attempt < 2) {
        const waitSec = 14 * (attempt + 1);
        if (onStatus) onStatus(`API miễn phí đang tạm nghẽn lượt/phút, tự động thử lại sau ${waitSec} giây...`);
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
      r.onerror = () => reject(new Error('Không đọc được tệp từ bộ nhớ máy.'));
      r.readAsDataURL(file);
    });
  }

  function splitTextChunks(text, maxChars = 12000) {
    if (text.length <= maxChars) return [text];
    const chunks = [];
    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + maxChars);
      if (end < text.length) {
        const breakP = text.lastIndexOf('</p>', end);
        const breakNl = text.lastIndexOf('\n', end);
        const best = Math.max(
          breakP > start + maxChars * 0.45 ? breakP + 4 : -1,
          breakNl > start + maxChars * 0.45 ? breakNl : -1
        );
        if (best > start) end = best;
      }
      chunks.push(text.slice(start, end));
      start = end;
    }
    return chunks;
  }

  // Chuyển đổi nhiều ảnh chụp tuần tự (bảo toàn kết quả các trang trước nếu 1 trang bị lỗi)
  async function convertImages(files, aiSuggest, onStatus) {
    const allQuestions = [];
    const stats = [];
    const warnings = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        if (onStatus) onStatus(`Đang nén ảnh ${i + 1}/${files.length} (${f.name || 'ảnh chụp'})...`);
        const compressed = await compressImageToJpeg(f, 1600, 380);

        if (onStatus) {
          onStatus(`Ảnh ${i + 1}/${files.length}: Đã nén ${formatBytes(compressed.originalBytes)} → ${formatBytes(compressed.compressedBytes)}. Đang đọc chính xác câu hỏi...`);
        }

        const res = await callConvertApi({
          mode: 'image',
          imageBase64: compressed.dataUrl,
          mimeType: 'image/jpeg',
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);

        const qCount = Array.isArray(res.questions) ? res.questions.length : 0;
        if (qCount > 0) allQuestions.push(...res.questions);

        stats.push({
          name: f.name || `Ảnh ${i + 1}`,
          before: formatBytes(compressed.originalBytes),
          after: formatBytes(compressed.compressedBytes),
          previewUrl: compressed.previewUrl,
          count: qCount
        });

        if (i < files.length - 1) {
          await new Promise(r => setTimeout(r, 1500));
        }
      } catch (err) {
        // Nếu lỗi API Key sai -> dừng ngay không thử các trang sau
        if (/api key|gemini_api_key/i.test(err.message || '')) {
          throw err;
        }
        if (files.length === 1) throw err;
        warnings.push(`Trang ${i + 1} (${f.name}): ${err.message}`);
      }
    }

    return { questions: allQuestions, stats, warnings };
  }

  // Chuyển đổi văn bản dán trực tiếp
  async function convertPastedText(rawText, aiSuggest, onStatus) {
    const clean = String(rawText || '').trim();
    if (!clean) throw new Error('Vui lòng dán nội dung đề cương vào ô trống trước khi chuyển đổi!');
    const chunks = splitTextChunks(clean, 12000);
    const allQuestions = [];
    const warnings = [];

    for (let i = 0; i < chunks.length; i++) {
      try {
        if (onStatus) onStatus(`Đang tách câu hỏi từ văn bản dán (phần ${i + 1}/${chunks.length})...`);
        const res = await callConvertApi({
          mode: 'text',
          textContent: chunks[i],
          aiSuggest: Boolean(aiSuggest)
        }, onStatus);
        if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
        if (i < chunks.length - 1) await new Promise(r => setTimeout(r, 1400));
      } catch (err) {
        if (/api key|gemini_api_key/i.test(err.message || '') || chunks.length === 1) throw err;
        warnings.push(`Phần ${i + 1}: ${err.message}`);
      }
    }
    return { questions: allQuestions, stats: [], warnings };
  }

  // Chuyển đổi 1 tệp bất kỳ (PDF, Word .docx, Ảnh, TXT) — xử lý chặt mọi tình huống trên điện thoại
  async function convertSingleFile(file, aiSuggest, onStatus) {
    if (!file) throw new Error('Chưa chọn tệp nào.');
    const name = (file.name || '').toLowerCase();
    const mime = (file.type || '').toLowerCase();

    // 1. File Word cũ (.doc)
    if (name.endsWith('.doc') && !name.endsWith('.docx')) {
      throw new Error(
        'File có đuôi ".doc" (định dạng Word cũ 97-2003) không thể đọc trực tiếp trên trình duyệt.\n\nCách xử lý nhanh (10 giây):\n• Cách 1: Mở file trong Word / WPS / Google Docs rồi chọn "Lưu thành .docx" hoặc "Xuất PDF".\n• Cách 2: Mở file trên điện thoại, Chọn tất cả → Sao chép rồi dán vào tab "📋 Dán chữ trực tiếp" ngay bên cạnh!'
      );
    }

    // 2. File Word (.docx)
    if (name.endsWith('.docx') || mime.includes('wordprocessingml')) {
      if (!global.mammoth) {
        throw new Error('Thư viện đọc Word (Mammoth) chưa tải xong. Vui lòng kiểm tra kết nối mạng và thử lại!');
      }
      if (onStatus) onStatus(`Đang đọc file Word "${file.name}" (giữ nguyên chữ in đậm / gạch chân đáp án)...`);
      const arrayBuf = await file.arrayBuffer();
      const result = await global.mammoth.convertToHtml({ arrayBuffer: arrayBuf });
      const htmlText = (result.value || '').trim();
      const plainCheck = htmlText.replace(/<[^>]+>/g, '').trim();
      if (!plainCheck) {
        throw new Error('File Word này không chứa văn bản (có thể bên trong chỉ là ảnh chụp dán vào Word). Hãy xuất file này ra PDF hoặc chụp ảnh màn hình để quét!');
      }

      const chunks = splitTextChunks(htmlText, 12000);
      const allQuestions = [];
      const warnings = [];
      for (let i = 0; i < chunks.length; i++) {
        try {
          if (onStatus) onStatus(`Đang trích xuất câu hỏi từ file Word (phần ${i + 1}/${chunks.length})...`);
          const res = await callConvertApi({
            mode: 'text',
            textContent: chunks[i],
            aiSuggest: Boolean(aiSuggest)
          }, onStatus);
          if (Array.isArray(res.questions)) allQuestions.push(...res.questions);
          if (i < chunks.length - 1) await new Promise(r => setTimeout(r, 1500));
        } catch (err) {
          if (/api key|gemini_api_key/i.test(err.message || '') || chunks.length === 1) throw err;
          warnings.push(`Word phần ${i + 1}: ${err.message}`);
        }
      }
      return {
        questions: allQuestions,
        stats: [{ name: file.name, before: formatBytes(file.size), after: `${chunks.length} phần Word`, count: allQuestions.length }],
        warnings
      };
    }

    // 3. File PDF (.pdf)
    if (name.endsWith('.pdf') || mime === 'application/pdf') {
      if (file.size > 25 * 1024 * 1024) {
        throw new Error('File PDF quá lớn (trên 25 MB). Vui lòng tách nhỏ hoặc nén file PDF trước khi tải lên!');
      }

      // PDF <= 2.5 MB -> gửi trực tiếp (Base64 ~3.3 MB, an toàn dưới ngưỡng 4.5 MB của Vercel)
      if (file.size <= 2.5 * 1024 * 1024) {
        if (onStatus) onStatus(`Đang gửi file PDF (${formatBytes(file.size)}) cho AI trích xuất nguyên văn...`);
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
          warnings: []
        };
      }

      // PDF > 2.5 MB -> tách từng trang bằng PDF.js, nén thành JPEG <= 380 KB rồi quét tuần tự
      if (!global.pdfjsLib) {
        throw new Error('File PDF lớn hơn 2,5 MB cần thư viện PDF.js nhưng chưa tải xong. Vui lòng tải lại trang và thử lại!');
      }
      if (onStatus) onStatus(`File PDF nặng (${formatBytes(file.size)}), đang tự động tách & nén từng trang...`);
      const arrayBuf = await file.arrayBuffer();
      const pdf = await global.pdfjsLib.getDocument({ data: arrayBuf }).promise;
      const allQuestions = [];
      const stats = [];
      const warnings = [];

      for (let p = 1; p <= pdf.numPages; p++) {
        try {
          if (onStatus) onStatus(`Đang tách & quét trang PDF ${p}/${pdf.numPages}...`);
          const page = await pdf.getPage(p);
          const viewport = page.getViewport({ scale: 1.65 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport }).promise;

          let quality = 0.8;
          let dataUrl = canvas.toDataURL('image/jpeg', quality);
          let bytes = Math.round((dataUrl.length - 23) * 0.75);
          while (bytes > 380 * 1024 && quality > 0.55) {
            quality -= 0.08;
            dataUrl = canvas.toDataURL('image/jpeg', quality);
            bytes = Math.round((dataUrl.length - 23) * 0.75);
          }

          const res = await callConvertApi({
            mode: 'image',
            imageBase64: dataUrl,
            mimeType: 'image/jpeg',
            aiSuggest: Boolean(aiSuggest)
          }, onStatus);
          const qList = Array.isArray(res.questions) ? res.questions : [];
          allQuestions.push(...qList);
          stats.push({ name: `${file.name} (Trang ${p})`, before: 'PDF', after: formatBytes(bytes), count: qList.length });
          if (p < pdf.numPages) await new Promise(r => setTimeout(r, 1500));
        } catch (err) {
          if (/api key|gemini_api_key/i.test(err.message || '')) throw err;
          warnings.push(`PDF Trang ${p}: ${err.message}`);
        }
      }
      return { questions: allQuestions, stats, warnings };
    }

    // 4. File ảnh (từ nút Duyệt tệp hoặc Kéo thả)
    if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|bmp|gif|heic|heif)$/i.test(name)) {
      return await convertImages([file], aiSuggest, onStatus);
    }

    // 5. File văn bản thuần (.txt, .md)
    if (name.endsWith('.txt') || name.endsWith('.md') || mime.startsWith('text/')) {
      if (onStatus) onStatus(`Đang đọc file văn bản "${file.name}"...`);
      const txt = await file.text();
      return await convertPastedText(txt, aiSuggest, onStatus);
    }

    throw new Error(`Tệp "${file.name}" chưa hỗ trợ. Hãy chọn Ảnh (.jpg/.png), PDF (.pdf), Word (.docx), hoặc Văn bản (.txt).`);
  }

  // Xử lý danh sách nhiều file bất kỳ (dùng cho nút "Duyệt tệp điện thoại" và Kéo thả)
  async function convertAnyFiles(fileList, aiSuggest, onStatus) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return { questions: [], stats: [], warnings: [] };

    const imageFiles = files.filter(f => (f.type || '').startsWith('image/') || /\.(jpg|jpeg|png|webp|bmp|gif|heic|heif)$/i.test(f.name || ''));
    const otherFiles = files.filter(f => !imageFiles.includes(f));

    const allQuestions = [];
    const allStats = [];
    const allWarnings = [];

    if (imageFiles.length > 0) {
      const rImg = await convertImages(imageFiles, aiSuggest, onStatus);
      allQuestions.push(...(rImg.questions || []));
      allStats.push(...(rImg.stats || []));
      allWarnings.push(...(rImg.warnings || []));
    }

    for (let i = 0; i < otherFiles.length; i++) {
      const rDoc = await convertSingleFile(otherFiles[i], aiSuggest, onStatus);
      allQuestions.push(...(rDoc.questions || []));
      allStats.push(...(rDoc.stats || []));
      allWarnings.push(...(rDoc.warnings || []));
    }

    return { questions: allQuestions, stats: allStats, warnings: allWarnings };
  }

  // Lọc danh sách Họ và Tên đầy đủ từ file Excel (.xlsx, .xls, .csv)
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

      // Kiểm tra trường hợp tiêu đề "Họ và tên" gộp 2 ô (cột c chứa Họ đệm, cột c+1 chứa Tên như file VnEdu/SMAS)
      let mergedSplitName = false;
      if (fullNameCol !== -1) {
        let nextColNonEmpty = 0;
        for (let r = headerRowIdx + 1; r < Math.min(rows.length, headerRowIdx + 15); r++) {
          const v1 = cleanStudentDisplayName((rows[r] || [])[fullNameCol]);
          const v2 = cleanStudentDisplayName((rows[r] || [])[fullNameCol + 1]);
          if (v1 && v2 && v2.split(/\s+/).length === 1) nextColNonEmpty++;
        }
        if (nextColNonEmpty >= 3) mergedSplitName = true;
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
          const row = rows[r] || [];
          if (mergedSplitName) {
            pushName(`${row[fullNameCol] || ''} ${row[fullNameCol + 1] || ''}`.trim());
          } else {
            pushName(row[fullNameCol]);
          }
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
    convertDocumentFile: convertSingleFile,
    convertAnyFiles,
    convertPastedText,
    extractStudentNamesFromExcel
  };
})(window);
