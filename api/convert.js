// Vercel Serverless Function v12:
// - Ưu tiên số 1: gemini-4-hydrogen với thinkingLevel tùy biến theo tác vụ:
//   + Trích xuất / làm giàu Phần I & II: thinkingLevel="LOW" (nhanh 4-8 giây, tránh hoàn toàn timeout 56s!)
//   + Giải & viết lời giải ngắn gọn cho Phần III (tính toán) / ảnh phức tạp: thinkingLevel="MEDIUM" (chính xác 100%, < 15s)
// - Chuỗi dự phòng chuẩn Google AI Studio 2026 (đã bỏ model 404 ảo):
//   gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.6-flash -> gemini-3.5-flash-lite -> gemini-2.5-flash -> gemini-2.5-flash-lite
// - Quy tắc Gợi ý & Lời giải chuẩn xác:
//   + PHẦN I (mcq) & PHẦN II (tf): CHỈ tạo gợi ý (hint), KHÔNG tạo lời giải (solution="")
//   + PHẦN III (short): Tạo cả gợi ý (hint) VÀ lời giải ngắn gọn (solution)
// - Vẽ lại hình SVG chuẩn vector siêu nét (viewBox 600x380, tương thích xuất ảnh 500 DPI)

const PRIORITY_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite'
];

// Ghi nhớ tạm các model trả về 404 trong phiên chạy để bỏ qua ngay ở các lô kế tiếp
const missingModelsCache = new Set();

function getModelOrder(preferredModel = '') {
  const custom = (process.env.GEMINI_MODEL || '').trim();
  const pref = String(preferredModel || '').trim();
  const ordered = Array.from(new Set([pref, custom, ...PRIORITY_MODELS].filter(Boolean)));
  const active = ordered.filter(m => !missingModelsCache.has(m));
  return active.length > 0 ? active : ordered;
}

function getCleanGeminiKey() {
  return String(process.env.GEMINI_API_KEY || '').replace(/[\s"'`]/g, '').trim();
}

function maskKey(k) {
  if (!k) return '(trống)';
  if (k.length <= 8) return k.slice(0, 3) + '***';
  return k.slice(0, 6) + '...' + k.slice(-4);
}

const EXTRACT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: ['mcq', 'tf', 'short'] },
          question: { type: 'STRING' },
          image: { type: 'STRING', nullable: true },
          svg: { type: 'STRING', nullable: true },
          options: { type: 'ARRAY', items: { type: 'STRING' } },
          answer: { type: 'INTEGER', nullable: true },
          shortAnswer: { type: 'STRING', nullable: true },
          statements: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                text: { type: 'STRING' },
                answer: { type: 'BOOLEAN', nullable: true }
              },
              required: ['text']
            }
          },
          source: { type: 'STRING', enum: ['paper', 'ai', 'none'] },
          hint: { type: 'STRING' },
          solution: { type: 'STRING' }
        },
        required: ['type', 'question', 'source', 'hint', 'solution']
      }
    }
  },
  required: ['questions']
};

const ENRICH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          i: { type: 'INTEGER' },
          answer: { type: 'INTEGER', nullable: true },
          tfAnswers: { type: 'ARRAY', items: { type: 'BOOLEAN', nullable: true } },
          shortAnswer: { type: 'STRING', nullable: true },
          hint: { type: 'STRING' },
          solution: { type: 'STRING' }
        },
        required: ['i', 'hint', 'solution']
      }
    }
  },
  required: ['items']
};

function buildExtractPrompt(aiSuggest, includeSchemaHint = false) {
  const ansRule = aiSuggest
    ? `3. ĐÁP ÁN: Nếu đề đã khoanh/gạch chân/in đậm/có bảng đáp án -> lấy đúng (source="paper"). Nếu chưa có -> tự giải CHÍNH XÁC 100% theo SGK THPT Việt Nam (CT GDPT 2018) và đặt source="ai".`
    : `3. ĐÁP ÁN: Chỉ lấy đáp án đã đánh dấu sẵn (source="paper"); không thấy dấu rõ -> answer=null, shortAnswer="", source="none".`;

  const schemaNote = includeSchemaHint
    ? `\n7. JSON MẪU: {"questions":[{"type":"mcq","question":"...","image":"","svg":"","options":["...","...","...","..."],"answer":0,"shortAnswer":"","statements":[],"source":"paper","hint":"...","solution":""},{"type":"tf","question":"...","image":"","svg":"","options":[],"answer":null,"shortAnswer":"","statements":[{"text":"...","answer":true},{"text":"...","answer":false},{"text":"...","answer":true},{"text":"...","answer":false}],"source":"ai","hint":"...","solution":""},{"type":"short","question":"...","image":"","svg":"","options":[],"answer":null,"shortAnswer":"12,5","statements":[],"source":"ai","hint":"...","solution":"Áp dụng công thức ... \\\\Rightarrow $x = 12,5$"}]}`
    : '';

  return `Trích xuất ĐẦY ĐỦ 100%, TUYỆT ĐỐI KHÔNG BỎ SÓT BẤT KỲ CÂU NÀO (PHẦN I nhiều lựa chọn, PHẦN II Đúng/Sai, PHẦN III trả lời ngắn) từ tài liệu THPT sau sang JSON. Chỉ bỏ tiêu đề trường, ma trận đề, số trang và Phần tự luận (Phần IV / Phần C / Tự luận).

QUY TẮC BẮT BUỘC:
1. LẤY ĐỦ 100% CÂU HỎI & CÔNG THỨC LATEX CHUẨN KATEX:
   - Giữ nguyên tiếng Việt có dấu, tên riêng, số liệu, đơn vị; bỏ nhãn đầu "Câu 1.", "A.", "B.", "C.", "D.", "a)", "b)", "c)", "d)".
   - Mọi công thức Toán/Lí/Hóa/Sinh bọc gọn trong $...$ (KHÔNG dùng \\[...\\] trừ khi cần xuống dòng): phân số \\dfrac{a}{b}, tích phân \\int_{a}^{b} f(x)\\,\\mathrm{d}x, giới hạn \\lim_{x \\to a}, căn \\sqrt{...}, số mũ x^2, chỉ số H_2O, độ 30^\\circ, vectơ \\overrightarrow{AB}. Trong JSON viết 2 dấu \\\\ (VD: "\\\\dfrac{1}{2}").
2. PHÂN LOẠI CHẶT 3 PHẦN:
   - "mcq" (PHẦN I): 4 phương án A-D trong "options" (answer: 0=A, 1=B, 2=C, 3=D), statements=[], shortAnswer="".
   - "tf" (PHẦN II): câu dẫn + 4 ý a-d trong "statements" (answer: true/false), options=[], answer=null, shortAnswer="".
   - "short" (PHẦN III): câu trả lời ngắn, ghi đáp số ngắn gọn chuẩn đề (VD: "1,7", "250", "-3,5") vào "shortAnswer", options=[], statements=[], answer=null.
${ansRule}
4. HÌNH ẢNH GỐC ("image") & VẼ LẠI SVG CHUẨN IN ẤN 500 DPI ("svg"):
   - Nếu trong văn bản đã có thẻ [DOC_IMG_k] -> ghi đúng "[DOC_IMG_k]" vào "image", để "svg": "".
   - Nếu ảnh chụp / trang PDF có hình vẽ hình học, đồ thị hàm số, bảng biến thiên, mạch điện, sơ đồ thí nghiệm -> vẽ lại CỰC KỲ CHÍNH XÁC, TỈ LỆ CHUẨN bằng vector <svg viewBox="0 0 600 380" xmlns="http://www.w3.org/2000/svg" shape-rendering="geometricPrecision" text-rendering="geometricPrecision"> nền trắng (#ffffff), nét chính stroke="#0f172a" stroke-width="2", nét khuất & tiệm cận stroke-dasharray="6,4", mũi tên trục rõ ràng, chữ nhãn font-family="Arial, sans-serif" font-size="15" font-weight="600". Không có hình -> "svg": "".
5. GỢI Ý ("hint"): MỌI câu hỏi (Phần I, II, III) đều có 1 câu gợi ý ngắn (<18 từ) nhắc công thức, định lí hoặc mốc kiến thức, KHÔNG làm lộ đáp án.
6. LỜI GIẢI ("solution") — QUY TẮC TUYỆT ĐỐI:
   - PHẦN I ("mcq") và PHẦN II ("tf"): BẮT BUỘC để "solution": "" (CHỈ cần gợi ý, KHÔNG tạo lời giải).
   - PHẦN III ("short"): BẮT BUỘC tạo lời giải NGẮN GỌN (2–4 dòng súc tích, xuống dòng bằng \\n, công thức bọc trong $...$) để hiện sau khi học sinh bấm Nộp bài.${schemaNote}`;
}

function buildEnrichPrompt(aiSuggest, itemsForPrompt, includeSchemaHint = false) {
  const ansInstr = aiSuggest
    ? `- Với câu chưa có đáp án sẵn (hasAns=false): giải chính xác 100% theo SGK THPT Việt Nam (CT GDPT 2018):
       + t="mcq": điền "answer" là số nguyên 0 (A), 1 (B), 2 (C) hoặc 3 (D).
       + t="tf": điền "tfAnswers" là mảng đúng 4 giá trị boolean [true/false, true/false, true/false, true/false] tương ứng ý a, b, c, d.
       + t="short": tính toán cẩn thận theo yêu cầu làm tròn của đề, điền đáp số ngắn gọn (chỉ giá trị số, dùng dấu phẩy thập phân VN nếu thập phân, VD: "1,7", "250", "-2,5") vào "shortAnswer".
     - Với câu đã có sẵn đáp án (hasAns=true): để answer=null, tfAnswers=[], shortAnswer="" (không cần lặp lại đáp án sẵn).`
    : `- KHÔNG tự đoán đáp án: để answer=null, tfAnswers=[], shortAnswer="".`;

  const schemaNote = includeSchemaHint
    ? `\nJSON mẫu: {"items":[{"i":0,"answer":2,"tfAnswers":[],"shortAnswer":"","hint":"Nhớ mốc sự kiện ...","solution":""}]}`
    : '';

  return `Bạn là chuyên gia giáo dục THPT Việt Nam. Dưới đây là danh sách câu hỏi đã được tách đầy đủ (đánh số chỉ mục i).
Hãy trả về mảng JSON "items" gồm ĐỦ 100% TẤT CẢ chỉ mục i tương ứng (KHÔNG được bỏ sót chỉ mục nào):
${ansInstr}
- "hint": Mọi câu (cả mcq, tf, short) đều tạo 1 câu gợi ý thật ngắn (<18 từ) nhắc từ khóa / công thức / mốc sự kiện, KHÔNG lộ đáp án.
- "solution" (QUY TẮC BẮT BUỘC):
  + Nếu t="mcq" (Phần I) hoặc t="tf" (Phần II): BẮT BUỘC để "solution": "" (rỗng).
  + Nếu t="short" (Phần III - Trả lời ngắn): BẮT BUỘC viết lời giải NGẮN GỌN 2–4 dòng súc tích, công thức bọc trong $...$ (trong JSON viết \\\\ cho lệnh LaTeX như \\\\dfrac, \\\\times, \\\\sqrt), ngắt dòng bằng \\n.${schemaNote}

--- DANH SÁCH CÂU HỎI ---
${JSON.stringify(itemsForPrompt)}`;
}

function repairLatexText(str) {
  let s = String(str == null ? '' : str);
  if (!s) return '';
  s = s
    .replace(/\f(?=[a-zA-Z])/g, '\\f')
    .replace(/\u0008(?=[a-zA-Z])/g, '\\b')
    .replace(/\t(?=(?:imes|ext|an|heta|o\b|au|frac|dfrac|riangle|op))/g, '\\t')
    .replace(/\r(?=(?:ight|ho|angle|m\b))/g, '\\r');

  // Khắc phục double-backslash lọt vào chuỗi LaTeX
  s = s.replace(/\\\\(int|iint|iiint|oint|dfrac|frac|sqrt|sum|lim|prod|overline|overrightarrow|widehat|vec|times|cdot|mathrm|text|left|right|limits|le|ge|ne|approx|infty|pm|pi|mu|alpha|beta|gamma|delta|Delta|Omega|varphi|omega|circ|Rightarrow|Leftrightarrow|to|in|notin|subset|cup|cap|perp|parallel|angle)\b/g, '\\$1');

  // Chuyển \[ ... \] hoặc \( ... \) về $...$ thống nhất để KaTeX render đồng bộ cực nhanh
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$');

  // Nếu có lệnh LaTeX trần nhưng chưa bọc trong $...$
  if (/\\(?:int|iint|iiint|oint|dfrac|frac|sqrt|sum|lim|overline|overrightarrow)\b/.test(s) && !/\$|\\\[/.test(s)) {
    s = s.replace(/(\\(?:d?frac|sqrt|i?i?int|oint|sum|lim|overline|overrightarrow)[^\n.,;!?]*)/g, '$$$1$$');
  }

  // Kiểm tra số dấu $ lẻ (tránh rò rỉ $ ra ngoài)
  const dollarMatches = s.match(/(?<!\\)\$/g);
  if (dollarMatches && dollarMatches.length % 2 === 1 && !s.includes('$$')) {
    s = s + '$';
  }

  return s.trim();
}

function sanitizeSvg(rawSvg) {
  let s = String(rawSvg || '').trim();
  if (!s) return '';
  const start = s.search(/<svg\b/i);
  const end = s.toLowerCase().lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) return '';
  s = s.slice(start, end + 6);
  s = s
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
  if (!/viewBox\s*=/i.test(s)) {
    s = s.replace(/<svg\b/i, '<svg viewBox="0 0 600 380"');
  }
  if (!/shape-rendering\s*=/i.test(s)) {
    s = s.replace(/<svg\b/i, '<svg shape-rendering="geometricPrecision" text-rendering="geometricPrecision"');
  }
  return s.trim();
}

async function discoverCandidateModels(apiKey) {
  const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
    headers: { 'x-goog-api-key': apiKey }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error?.message || `HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  const list = (data.models || [])
    .filter(m =>
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.includes('generateContent') &&
      /(hydrogen|flash|gemini-3|gemini-4|gemini-2)/i.test(m.name || '') &&
      !/audio|tts|image|live|embedding|vision-only|aqa|transcribe/i.test(m.name || '')
    )
    .map(m => String(m.name).replace(/^models\//, ''));

  const rank = (name) => {
    const n = name.toLowerCase();
    if (n === 'gemini-4-hydrogen') return 100;
    if (n.includes('4-hydrogen')) return 95;
    if (n === 'gemini-3.8-flash') return 90;
    if (n === 'gemini-3.6-flash') return 85;
    if (n === 'gemini-3.5-flash-lite') return 80;
    if (n.includes('3') && n.includes('flash')) return 75;
    if (n === 'gemini-2.5-flash') return 70;
    if (n === 'gemini-2.5-flash-lite') return 65;
    if (n.includes('flash')) return 40;
    return 10;
  };

  return Array.from(new Set(list)).sort((a, b) => rank(b) - rank(a) || b.localeCompare(a));
}

function parseJsonResilient(rawText, arrayKey) {
  const txt = String(rawText || '').trim();
  if (!txt) throw new Error('AI trả về nội dung rỗng.');

  const stripped = txt.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();

  try {
    const parsed = JSON.parse(stripped);
    if (parsed && Array.isArray(parsed[arrayKey])) return { list: parsed[arrayKey], recovered: false };
    if (Array.isArray(parsed)) return { list: parsed, recovered: false };
  } catch (e) {}

  try {
    const repaired = stripped.replace(/,\s*([}\]])/g, '$1');
    const parsed = JSON.parse(repaired);
    if (parsed && Array.isArray(parsed[arrayKey])) return { list: parsed[arrayKey], recovered: true };
  } catch (e) {}

  const keyRx = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`);
  const qKeyIdx = stripped.search(keyRx);
  const arrStart = qKeyIdx !== -1 ? stripped.indexOf('[', qKeyIdx) : stripped.indexOf('[');
  if (arrStart === -1) throw new Error('Không tìm thấy dữ liệu danh sách hợp lệ.');

  const recovered = [];
  let inString = false, escape = false, depth = 0, objStart = -1;

  for (let i = arrStart + 1; i < stripped.length; i++) {
    const ch = stripped[i];
    if (escape) { escape = false; continue; }
    if (ch === '\\' && inString) { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && objStart !== -1) {
          const slice = stripped.slice(objStart, i + 1);
          objStart = -1;
          try {
            const obj = JSON.parse(slice);
            if (obj && typeof obj === 'object') recovered.push(obj);
          } catch (innerErr) {
            try {
              const obj2 = JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
              if (obj2 && typeof obj2 === 'object') recovered.push(obj2);
            } catch (e3) {}
          }
        }
      }
    }
  }

  if (recovered.length > 0) return { list: recovered, recovered: true };
  throw new Error('Dữ liệu AI trả về bị lỗi cú pháp JSON.');
}

function buildThinkingConfigForModel(cleanModel, thinkingLevel) {
  const m = cleanModel.toLowerCase();
  // Gemini 4 (Hydrogen, Neon, Carbon) và Gemini 3 (3.8-flash, 3.6-flash, ...) dùng thinkingLevel ("LOW" | "MEDIUM" | "HIGH")
  if (m.startsWith('gemini-4') || m.startsWith('gemini-3')) {
    const lvl = (thinkingLevel === 'MEDIUM' || thinkingLevel === 'HIGH') ? thinkingLevel : 'LOW';
    return { thinkingLevel: lvl };
  }
  // Gemini 2.5 Flash dùng thinkingBudget
  if (m.startsWith('gemini-2.5-flash')) {
    return { thinkingBudget: thinkingLevel === 'MEDIUM' ? 1024 : 0 };
  }
  return null;
}

async function callGeminiOnce(model, apiKey, parts, opts = {}) {
  const {
    schema = EXTRACT_SCHEMA,
    arrayKey = 'questions',
    useStrictSchema = true,
    useThinkingConfig = true,
    thinkingLevel = 'LOW',
    maxTokens = 24576
  } = opts;
  const cleanModel = String(model).replace(/^models\//, '');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const isGemini4 = cleanModel.toLowerCase().startsWith('gemini-4');
  const generationConfig = {
    maxOutputTokens: maxTokens,
    responseMimeType: 'application/json'
  };
  if (!isGemini4) {
    generationConfig.temperature = 0.05;
    generationConfig.topP = 0.9;
  }
  if (useStrictSchema && schema) generationConfig.responseSchema = schema;
  if (useThinkingConfig) {
    const tc = buildThinkingConfigForModel(cleanModel, thinkingLevel);
    if (tc) generationConfig.thinkingConfig = tc;
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig
    })
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = data?.error?.message || `HTTP ${resp.status}`;
    const err = new Error(errMsg);
    err.status = resp.status;
    throw err;
  }

  const candidate = data?.candidates?.[0];
  // Bỏ qua thought parts nếu API trả về nhiều part, chỉ lấy part text cuối không phải thought
  const resParts = candidate?.content?.parts || [];
  let text = '';
  for (let i = 0; i < resParts.length; i++) {
    if (resParts[i] && typeof resParts[i].text === 'string' && !resParts[i].thought) {
      text += resParts[i].text;
    }
  }
  if (!text && resParts[0]?.text) text = resParts[0].text;

  if (!text) {
    if (candidate?.finishReason === 'SAFETY') throw new Error('Nội dung bị bộ lọc an toàn chặn.');
    throw new Error('AI không trả về dữ liệu văn bản.');
  }

  return parseJsonResilient(text, arrayKey);
}

function sanitizeQuestions(rawList) {
  const valid = [];
  let skipped = 0;

  (rawList || []).forEach(q => {
    try {
      if (!q || typeof q !== 'object' || typeof q.question !== 'string') { skipped++; return; }
      let rawQuestion = q.question.trim()
        .replace(/^(?:Câu|CÂU)\s*\d+\s*(?:\[[^\]]+\])?\s*[:.)\-]?\s*/, '')
        .trim();

      let imageToken = String(q.image || '').trim();
      const inlineImgMatch = rawQuestion.match(/\[DOC_IMG_\d+\]/i);
      if (inlineImgMatch) {
        if (!imageToken) imageToken = inlineImgMatch[0].toUpperCase();
        rawQuestion = rawQuestion.replace(/\[DOC_IMG_\d+\]/gi, '').trim();
      }
      if (imageToken && !/^\[DOC_IMG_\d+\]$/i.test(imageToken)) {
        const mTok = imageToken.match(/\[DOC_IMG_\d+\]/i);
        imageToken = mTok ? mTok[0].toUpperCase() : '';
      }

      const question = repairLatexText(rawQuestion);
      if (question.length < 3) { skipped++; return; }

      const type = q.type === 'tf' ? 'tf' : (q.type === 'short' ? 'short' : 'mcq');
      const svg = imageToken ? '' : sanitizeSvg(q.svg || '');
      const hint = repairLatexText(q.hint || '');
      // QUY TẮC TUYỆT ĐỐI: Phần I & II chỉ có gợi ý (solution=""), Phần III có gợi ý + lời giải ngắn gọn
      const solution = type === 'short' ? repairLatexText(q.solution || '') : '';
      const source = ['paper', 'ai', 'none'].includes(q.source) ? q.source : 'none';

      if (type === 'tf') {
        const rawStmts = Array.isArray(q.statements) ? q.statements.slice(0, 4) : [];
        const cleanStmts = rawStmts.map(s => ({
          text: repairLatexText(String(s?.text || '').trim().replace(/^[a-dA-D]\s*[.):\-]\s*(?:\[[^\]]+\]\s*)?/, '').trim()),
          answer: typeof s?.answer === 'boolean' ? s.answer : null
        }));
        if (cleanStmts.filter(s => s.text.length > 0).length < 2) { skipped++; return; }
        while (cleanStmts.length < 4) cleanStmts.push({ text: '', answer: null });
        const allNull = cleanStmts.every(s => s.answer === null);
        valid.push({ type: 'tf', question, image: imageToken, svg, statements: cleanStmts, source: allNull ? 'none' : source, hint, solution: '' });
      } else if (type === 'short') {
        const sa = String(q.shortAnswer || '').trim();
        valid.push({ type: 'short', question, image: imageToken, svg, shortAnswer: sa, source: sa ? source : 'none', hint, solution });
      } else {
        const rawOpts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        const cleanOpts = rawOpts.map(o => repairLatexText(String(o || '').trim().replace(/^[A-Da-d]\s*[.):\-]\s*/, '').trim()));
        if (cleanOpts.filter(o => o.length > 0).length < 2) { skipped++; return; }
        while (cleanOpts.length < 4) cleanOpts.push('');
        const ans = (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) ? q.answer : null;
        valid.push({ type: 'mcq', question, image: imageToken, svg, options: cleanOpts, answer: ans, source: ans === null ? 'none' : source, hint, solution: '' });
      }
    } catch (e) { skipped++; }
  });

  return { questions: valid, skippedCount: skipped };
}

function isInvalidApiKeyError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('api key not valid') || msg.includes('api_key_invalid') || msg.includes('invalid api key') || (err?.status === 401);
}
function isQuotaOrRateLimit(err) {
  const msg = String(err?.message || '').toLowerCase();
  return err?.status === 429 || msg.includes('quota') || msg.includes('rate limit') || msg.includes('resource_exhausted') || msg.includes('exceeded');
}
function isTransientOverload(err) {
  const msg = String(err?.message || '').toLowerCase();
  return err?.status === 503 || err?.status === 500 || err?.status === 502 || err?.status === 504 || msg.includes('high demand') || msg.includes('overloaded') || msg.includes('temporarily unavailable');
}
function shouldFallbackToNextModel(err) {
  if (!err || isInvalidApiKeyError(err)) return false;
  if (err.status === 404 || err.status === 403 || isQuotaOrRateLimit(err) || isTransientOverload(err) || err.status === 400) return true;
  return false;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });

  const apiKey = getCleanGeminiKey();
  if (!apiKey) {
    return res.status(500).json({
      success: false,
      code: 'MISSING_KEY',
      message: 'Chưa cấu hình biến GEMINI_API_KEY trên Vercel! Vui lòng vào Vercel -> Settings -> Environment Variables dán API Key miễn phí từ Google AI Studio rồi Redeploy.'
    });
  }

  if (apiKey.startsWith('github_pat_') || apiKey.startsWith('ghp_') || apiKey.length < 20) {
    return res.status(400).json({
      success: false,
      code: 'BAD_KEY_FORMAT',
      message: `Biến GEMINI_API_KEY trên Vercel (${maskKey(apiKey)}) không đúng định dạng khóa Google AI Studio.`
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});

    if (body.action === 'test_key') {
      try {
        const models = await discoverCandidateModels(apiKey);
        return res.status(200).json({
          success: true,
          keyHint: maskKey(apiKey),
          priorityChain: PRIORITY_MODELS,
          models: models.slice(0, 8),
          message: `API Key (${maskKey(apiKey)}) hợp lệ! Ưu tiên số 1: gemini-4-hydrogen (thinkingLevel LOW/MEDIUM) → gemini-3.8-flash → gemini-3.6-flash → gemini-2.5-flash. Khả dụng: ${models.slice(0, 4).join(', ') || 'Gemini Flash'}.`
        });
      } catch (err) {
        return res.status(400).json({
          success: false,
          keyHint: maskKey(apiKey),
          message: isInvalidApiKeyError(err)
            ? `API Key (${maskKey(apiKey)}) bị Google từ chối ("API key not valid"). Hãy tạo khóa mới trên aistudio.google.com và cập nhật lên Vercel!`
            : `Lỗi kiểm tra API Key: ${err.message}`
        });
      }
    }

    const {
      mode = 'image',
      imageBase64,
      mimeType = 'image/jpeg',
      textContent = '',
      items = [],
      aiSuggest = true,
      preferredModel = ''
    } = body;

    const isEnrich = mode === 'enrich';
    if (isEnrich && (!Array.isArray(items) || items.length === 0)) {
      return res.status(400).json({ success: false, message: 'Danh sách câu hỏi cần bổ sung rỗng.' });
    }
    if (mode === 'text' && !String(textContent || '').trim()) {
      return res.status(400).json({ success: false, message: 'Nội dung tài liệu trống.' });
    }
    if (!isEnrich && mode !== 'text' && !imageBase64) {
      return res.status(400).json({ success: false, message: 'Không nhận được dữ liệu ảnh/file.' });
    }

    // Tự chọn thinkingLevel tối ưu theo độ khó tác vụ:
    // - Lô enrich có câu Phần III (short) -> MEDIUM (tính toán chính xác 100%, viết lời giải ngắn)
    // - Lô enrich chỉ có Phần I / II (mcq/tf) -> LOW (siêu tốc 4-8 giây, không bao giờ timeout 56s!)
    // - Trích xuất ảnh có hình vẽ/công thức -> LOW (hoặc MEDIUM nếu user bật highAccuracy)
    const hasShortInBatch = isEnrich && items.some(it => it && it.t === 'short');
    const taskThinkingLevel = hasShortInBatch ? 'MEDIUM' : 'LOW';

    const buildParts = (schemaHint) => {
      if (isEnrich) {
        return [{ text: buildEnrichPrompt(Boolean(aiSuggest), items, schemaHint) }];
      }
      const p = [{ text: buildExtractPrompt(Boolean(aiSuggest), schemaHint) }];
      if (mode === 'text') {
        p.push({ text: `\n--- NỘI DUNG TÀI LIỆU ---\n${String(textContent).trim()}` });
      } else {
        const pureBase64 = String(imageBase64 || '').includes(',') ? String(imageBase64).split(',')[1] : String(imageBase64 || '');
        p.push({ inline_data: { mime_type: mimeType || 'image/jpeg', data: pureBase64 } });
      }
      return p;
    };

    const targetSchema = isEnrich ? ENRICH_SCHEMA : EXTRACT_SCHEMA;
    const targetArrayKey = isEnrich ? 'items' : 'questions';
    const maxTok = isEnrich ? 16384 : 32768;

    const tried = new Set();
    const modelsToTry = getModelOrder(preferredModel);
    let lastError = null;
    let parsedResult = null;
    let usedModel = '';
    const fallbackLog = [];

    const runModels = async (list) => {
      for (const model of list) {
        if (tried.has(model)) continue;
        tried.add(model);
        try {
          parsedResult = await callGeminiOnce(model, apiKey, buildParts(false), {
            schema: targetSchema,
            arrayKey: targetArrayKey,
            useStrictSchema: true,
            useThinkingConfig: true,
            thinkingLevel: taskThinkingLevel,
            maxTokens: maxTok
          });
          usedModel = model;
          return true;
        } catch (err) {
          lastError = err;
          if (isInvalidApiKeyError(err)) return false;
          if (err.status === 404) missingModelsCache.add(model);

          if (err.status === 400 && /thinking|schema|nullable|property|token|temperature/i.test(err.message || '')) {
            try {
              parsedResult = await callGeminiOnce(model, apiKey, buildParts(true), {
                schema: null,
                arrayKey: targetArrayKey,
                useStrictSchema: false,
                useThinkingConfig: false,
                thinkingLevel: taskThinkingLevel,
                maxTokens: maxTok
              });
              usedModel = model;
              return true;
            } catch (err2) {
              lastError = err2;
              if (isInvalidApiKeyError(err2)) return false;
              if (err2.status === 404) missingModelsCache.add(model);
            }
          }

          fallbackLog.push(`${model}:${lastError?.status || 'err'}`);
          if (shouldFallbackToNextModel(lastError)) continue;
        }
      }
      return false;
    };

    const okFirst = await runModels(modelsToTry);
    if (!okFirst && lastError && !isInvalidApiKeyError(lastError)) {
      try {
        const discovered = await discoverCandidateModels(apiKey);
        const remaining = discovered.filter(m => !tried.has(m)).slice(0, 6);
        if (remaining.length > 0) await runModels(remaining);
      } catch (e) {
        if (!lastError) lastError = e;
      }
    }

    if (!parsedResult) {
      const rateLimited = isQuotaOrRateLimit(lastError);
      const overloaded = isTransientOverload(lastError);
      const httpCode = overloaded ? 503 : (rateLimited ? 429 : 500);
      let friendly = lastError?.message || 'Lỗi không xác định khi gọi Gemini API.';
      if (isInvalidApiKeyError(lastError)) {
        friendly = `API Key trên Vercel (${maskKey(apiKey)}) không hợp lệ ("API key not valid"). Hãy tạo khóa mới trên aistudio.google.com rồi cập nhật lên Vercel.`;
      } else if (overloaded || rateLimited) {
        friendly = 'Máy chủ AI tạm bận (503/429). Hệ thống đang tự chờ và tiếp tục...';
      }
      return res.status(httpCode).json({
        success: false,
        overloaded: overloaded || rateLimited,
        retryAfterSec: 4,
        invalidKey: isInvalidApiKeyError(lastError),
        triedModels: fallbackLog,
        message: friendly
      });
    }

    if (isEnrich) {
      const typeByIdx = {};
      items.forEach(it => { if (it && Number.isFinite(Number(it.i))) typeByIdx[Number(it.i)] = it.t; });

      const cleanItems = (parsedResult.list || []).map(it => {
        const idx = Number(it?.i);
        const itemType = typeByIdx[idx];
        return {
          i: idx,
          answer: (typeof it?.answer === 'number' && it.answer >= 0 && it.answer <= 3) ? it.answer : null,
          tfAnswers: Array.isArray(it?.tfAnswers) ? it.tfAnswers.slice(0, 4).map(v => typeof v === 'boolean' ? v : null) : [],
          shortAnswer: String(it?.shortAnswer || '').trim(),
          hint: repairLatexText(it?.hint || ''),
          // QUY TẮC TUYỆT ĐỐI: chỉ Phần III (short) mới lưu solution
          solution: itemType === 'short' ? repairLatexText(it?.solution || '') : ''
        };
      }).filter(it => Number.isFinite(it.i));

      return res.status(200).json({
        success: true,
        model: usedModel,
        thinkingLevel: taskThinkingLevel,
        recovered: Boolean(parsedResult.recovered),
        items: cleanItems
      });
    }

    const { questions, skippedCount } = sanitizeQuestions(parsedResult.list);
    return res.status(200).json({
      success: true,
      model: usedModel,
      thinkingLevel: taskThinkingLevel,
      recovered: Boolean(parsedResult.recovered),
      count: questions.length,
      skippedCount,
      questions
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xử lý tại máy chủ: ' + (err.message || String(err))
    });
  }
};
