// Vercel Serverless Function v11:
// - Ưu tiên model: gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.5-flash -> gemini-2.5-flash -> gemini-2.5-flash-lite -> gemini-2.0-flash
// - Ghi nhớ model 404/không tồn tại trong bộ nhớ phiên + hỗ trợ preferredModel từ trình duyệt để KHÔNG lãng phí gọi lại model 404 ở các trang sau (tăng tốc gấp 2-3 lần)
// - Chế độ mới mode="enrich": Nhận lô 20 câu đã tách cục bộ 100% từ Word/PDF chữ -> chỉ tạo Đáp án + Gợi ý ngắn + Lời giải ngắn gọn (CHỈ tạo lời giải cho câu tính toán/vận dụng/trả lời ngắn/Đúng-Sai khó; câu lý thuyết nhớ đơn giản như Phần I Lịch sử để solution="")
// - Hỗ trợ đầy đủ 3 phần: PHẦN I (mcq), PHẦN II (tf), PHẦN III (short - Trả lời ngắn); bỏ qua Phần tự luận

const PRIORITY_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash'
];

// Ghi nhớ tạm các model trả về 404 (chưa có trên khóa) trong phiên chạy để bỏ qua ngay ở các lô kế tiếp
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
  type: "OBJECT",
  properties: {
    questions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          type: { type: "STRING", enum: ["mcq", "tf", "short"] },
          question: { type: "STRING" },
          image: { type: "STRING", nullable: true },
          svg: { type: "STRING", nullable: true },
          options: { type: "ARRAY", items: { type: "STRING" } },
          answer: { type: "INTEGER", nullable: true },
          shortAnswer: { type: "STRING", nullable: true },
          statements: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                text: { type: "STRING" },
                answer: { type: "BOOLEAN", nullable: true }
              },
              required: ["text"]
            }
          },
          source: { type: "STRING", enum: ["paper", "ai", "none"] },
          hint: { type: "STRING" },
          solution: { type: "STRING" }
        },
        required: ["type", "question", "source", "hint", "solution"]
      }
    }
  },
  required: ["questions"]
};

const ENRICH_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          i: { type: "INTEGER" },
          answer: { type: "INTEGER", nullable: true },
          tfAnswers: { type: "ARRAY", items: { type: "BOOLEAN", nullable: true } },
          shortAnswer: { type: "STRING", nullable: true },
          hint: { type: "STRING" },
          solution: { type: "STRING" }
        },
        required: ["i", "hint", "solution"]
      }
    }
  },
  required: ["items"]
};

function buildExtractPrompt(aiSuggest, includeSchemaHint = false) {
  const ansRule = aiSuggest
    ? `3. ĐÁP ÁN: Nếu đề đã khoanh/gạch chân/in đậm/có bảng đáp án -> lấy đúng (source="paper"). Nếu chưa có -> tự giải đúng theo SGK THPT Việt Nam (CT 2018) và đặt source="ai".`
    : `3. ĐÁP ÁN: Chỉ lấy đáp án đã đánh dấu sẵn (source="paper"); không thấy dấu rõ -> answer=null, shortAnswer="", source="none".`;

  const schemaNote = includeSchemaHint
    ? `\n7. JSON MẪU: {"questions":[{"type":"mcq","question":"...","image":"","svg":"","options":["...","...","...","..."],"answer":0,"shortAnswer":"","statements":[],"source":"paper","hint":"...","solution":""},{"type":"tf","question":"...","image":"","svg":"","options":[],"answer":null,"shortAnswer":"","statements":[{"text":"...","answer":true},{"text":"...","answer":false},{"text":"...","answer":true},{"text":"...","answer":false}],"source":"ai","hint":"...","solution":"a) ...\\nb) ..."},{"type":"short","question":"...","image":"","svg":"","options":[],"answer":null,"shortAnswer":"12,5","statements":[],"source":"ai","hint":"...","solution":"Áp dụng ... => $x = 12,5$"}]}`
    : '';

  return `Trích xuất ĐẦY ĐỦ, KHÔNG BỎ SÓT BẤT KỲ CÂU NÀO (PHẦN I nhiều lựa chọn, PHẦN II Đúng/Sai, PHẦN III trả lời ngắn) từ tài liệu THPT sau sang JSON. Chỉ bỏ tiêu đề trường, ma trận đề, số trang và Phần tự luận (Phần IV/Phần C).

QUY TẮC BẮT BUỘC:
1. LẤY ĐỦ 100% CÂU HỎI & CÔNG THỨC LATEX:
   - Giữ nguyên tiếng Việt có dấu, tên riêng, số liệu, đơn vị; bỏ "Câu 1.", "A.", "B.", "C.", "D.", "a)", "b)", "c)", "d)".
   - Mọi công thức Toán/Lí/Hóa bọc trong $...$: phân số \\dfrac{a}{b}, tích phân \\int\\limits_{a}^{b} f(x)\\,\\mathrm{d}x, giới hạn \\lim\\limits, gạch trên \\overline{v^2}, căn \\sqrt{...}. Trong JSON viết 2 dấu \\\\ (VD: "\\\\dfrac{1}{2}", "\\\\int\\\\limits_0^1").
2. PHÂN LOẠI 3 PHẦN:
   - "mcq": 4 phương án A-D trong "options" (answer: 0=A, 1=B, 2=C, 3=D), statements=[], shortAnswer="".
   - "tf": câu dẫn + 4 ý a-d trong "statements" (answer: true/false), options=[], answer=null, shortAnswer="".
   - "short": câu trả lời ngắn (PHẦN III), ghi đáp số ngắn gọn chuẩn đề (VD: "1,7", "250", "-3,5") vào "shortAnswer", options=[], statements=[], answer=null.
${ansRule}
4. HÌNH ẢNH ("image") & SVG ("svg"):
   - Có thẻ [DOC_IMG_k] -> ghi vào "image", để "svg": "".
   - Ảnh chụp/PDF thực sự có hình vẽ/đồ thị/bảng biến thiên -> vẽ lại bằng <svg viewBox="0 0 380 240" xmlns="http://www.w3.org/2000/svg"> nền trắng, nét khuất & tiệm cận dùng stroke-dasharray="5,4". Không có hình -> "svg": "".
5. GỢI Ý ("hint"): 1 câu thật ngắn (<16 từ) nhắc công thức hoặc từ khóa nhớ bài, KHÔNG lộ đáp án.
6. LỜI GIẢI NGẮN GỌN CÓ CHỌN LỌC ("solution"):
   - KHÔNG tạo lời giải cho câu lý thuyết nhận biết/thông hiểu đơn giản (như Phần I Lịch sử, Địa lí, GDKT&PL, định nghĩa ngắn) -> BẮT BUỘC để "solution": "".
   - CHỈ tạo lời giải cho câu tính toán (Toán/Lí/Hóa/Sinh), câu Phần III trả lời ngắn, hoặc câu Đúng/Sai có ý tính toán/dễ nhầm: viết CỰC NGẮN GỌN (2–4 dòng ngắn, xuống dòng bằng \\n để nằm gọn trên màn hình điện thoại dọc & ngang).${schemaNote}`;
}

function buildEnrichPrompt(aiSuggest, itemsForPrompt, includeSchemaHint = false) {
  const ansInstr = aiSuggest
    ? `- Với câu chưa có đáp án sẵn (hasAns=false): chọn đáp án chính xác theo SGK THPT Việt Nam (CT 2018):
       + type="mcq": điền "answer" là số nguyên 0 (A), 1 (B), 2 (C) hoặc 3 (D).
       + type="tf": điền "tfAnswers" là mảng 4 giá trị boolean [true/false, true/false, true/false, true/false] tương ứng ý a, b, c, d.
       + type="short": tính chính xác theo yêu cầu làm tròn của đề, điền đáp số ngắn gọn (chỉ số/giá trị, dùng dấu phẩy thập phân VN, VD: "1,7", "250", "1,6") vào "shortAnswer".
     - Với câu đã có sẵn đáp án (hasAns=true): giữ nguyên null cho answer/tfAnswers (chỉ cần tạo hint và solution nếu cần).`
    : `- KHÔNG tự đoán đáp án: để answer=null, tfAnswers=[], shortAnswer="". Chỉ tạo hint (và solution ngắn gọn nếu cần).`;

  const schemaNote = includeSchemaHint
    ? `\nJSON mẫu: {"items":[{"i":0,"answer":2,"tfAnswers":[],"shortAnswer":"","hint":"...","solution":""}]}`
    : '';

  return `Bạn là trợ lý giáo viên THPT Việt Nam. Dưới đây là danh sách câu hỏi đã được tách đầy đủ (đánh số chỉ mục i).
Hãy trả về mảng JSON "items" gồm ĐỦ TẤT CẢ chỉ mục i tương ứng:
${ansInstr}
- "hint": 1 câu ngắn gọn (<16 từ) gợi nhớ từ khóa / công thức / mốc sự kiện, KHÔNG lộ đáp án.
- "solution": CHỈ tạo lời giải ngắn gọn cho những câu THỰC SỰ CẦN THIẾT (bài tính toán Toán/Lí/Hóa/Sinh, câu Phần III trả lời ngắn, hoặc câu Đúng/Sai có phép tính/ý dễ nhầm):
  + Câu lý thuyết/nhận biết đơn giản (ví dụ Phần I Lịch sử, câu khái niệm ngắn không tính toán): BẮT BUỘC để "solution": "".
  + Khi viết lời giải: thật ngắn gọn 2–4 dòng, công thức bọc trong $...$ (trong JSON viết \\\\ cho lệnh LaTeX như \\\\dfrac, \\\\int, \\\\times), ngắt dòng bằng \\n để gọn trong màn hình điện thoại dọc/ngang.${schemaNote}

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

  s = s.replace(/\\\\(int|iint|iiint|oint|dfrac|frac|sqrt|sum|lim|prod|overline|overrightarrow|vec|times|cdot|mathrm|text|left|right|limits|le|ge|ne|approx|infty|pm|pi|mu|alpha|beta|gamma|delta|Delta|Omega|varphi|omega)\b/g, '\\$1');

  if (/\\(?:int|iint|iiint|oint|dfrac|frac|sqrt|sum|lim|overline|overrightarrow)\b/.test(s) && !/\$|\\\(|\\\[/.test(s)) {
    s = s.replace(/(\\(?:d?frac|sqrt|i?i?int|oint|sum|lim|overline|overrightarrow)[^\n.,;!?]*)/g, '$$$1$$');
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
    s = s.replace(/<svg\b/i, '<svg viewBox="0 0 380 240"');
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
      !/audio|tts|image-generation|live|embedding|vision-only|aqa/i.test(m.name || '')
    )
    .map(m => String(m.name).replace(/^models\//, ''));

  const rank = (name) => {
    const n = name.toLowerCase();
    if (n.includes('4-hydrogen') || n.includes('hydrogen')) return 100;
    if (n.includes('3.8-flash')) return 90;
    if (n.includes('3.5-flash')) return 85;
    if (n.includes('3') && n.includes('flash')) return 80;
    if (n === 'gemini-2.5-flash') return 70;
    if (n === 'gemini-2.5-flash-lite') return 65;
    if (n.includes('2.5-flash')) return 60;
    if (n.includes('2.0-flash')) return 50;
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

async function callGeminiOnce(model, apiKey, parts, opts = {}) {
  const { schema = EXTRACT_SCHEMA, arrayKey = 'questions', useStrictSchema = true, disableThinking = true, maxTokens = 16384 } = opts;
  const cleanModel = String(model).replace(/^models\//, '');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const generationConfig = {
    temperature: 0.05,
    topP: 0.9,
    maxOutputTokens: maxTokens,
    responseMimeType: 'application/json'
  };
  if (useStrictSchema && schema) generationConfig.responseSchema = schema;
  if (disableThinking && /^gemini-2\.5-flash/i.test(cleanModel)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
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
  const text = candidate?.content?.parts?.[0]?.text || '';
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
      const solution = repairLatexText(q.solution || '');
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
        valid.push({ type: 'tf', question, image: imageToken, svg, statements: cleanStmts, source: allNull ? 'none' : source, hint, solution });
      } else if (type === 'short') {
        const sa = String(q.shortAnswer || '').trim();
        valid.push({ type: 'short', question, image: imageToken, svg, shortAnswer: sa, source: sa ? source : 'none', hint, solution });
      } else {
        const rawOpts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        const cleanOpts = rawOpts.map(o => repairLatexText(String(o || '').trim().replace(/^[A-Da-d]\s*[.):\-]\s*/, '').trim()));
        if (cleanOpts.filter(o => o.length > 0).length < 2) { skipped++; return; }
        while (cleanOpts.length < 4) cleanOpts.push('');
        const ans = (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) ? q.answer : null;
        valid.push({ type: 'mcq', question, image: imageToken, svg, options: cleanOpts, answer: ans, source: ans === null ? 'none' : source, hint, solution });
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
      message: 'Chưa cấu hình biến GEMINI_API_KEY trên Vercel! Vui lòng vào Vercel -> Settings -> Environment Variables dán API Key miễn phí từ Google AI Studio (AQ....) rồi Redeploy.'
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
          message: `API Key (${maskKey(apiKey)}) hợp lệ! Chuỗi ưu tiên: gemini-4-hydrogen → gemini-3.8-flash → gemini-3.5-flash (tự chuyển dự phòng). Khả dụng trên key: ${models.slice(0, 4).join(', ') || 'Gemini Flash'}.`
        });
      } catch (err) {
        return res.status(400).json({
          success: false,
          keyHint: maskKey(apiKey),
          message: isInvalidApiKeyError(err)
            ? `API Key (${maskKey(apiKey)}) bị Google từ chối ("API key not valid"). Hãy tạo khóa mới (AQ....) trên aistudio.google.com và cập nhật lên Vercel!`
            : `Lỗi kiểm tra API Key: ${err.message}`
        });
      }
    }

    const { mode = 'image', imageBase64, mimeType = 'image/jpeg', textContent = '', items = [], aiSuggest = true, preferredModel = '' } = body;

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
    const maxTok = isEnrich ? 8192 : 16384;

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
            disableThinking: true,
            maxTokens: maxTok
          });
          usedModel = model;
          return true;
        } catch (err) {
          lastError = err;
          if (isInvalidApiKeyError(err)) return false;
          if (err.status === 404) missingModelsCache.add(model);

          if (err.status === 400 && /thinking|schema|nullable|property|token/i.test(err.message || '')) {
            try {
              parsedResult = await callGeminiOnce(model, apiKey, buildParts(true), {
                schema: null,
                arrayKey: targetArrayKey,
                useStrictSchema: false,
                disableThinking: false,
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
        friendly = `API Key trên Vercel (${maskKey(apiKey)}) không hợp lệ ("API key not valid"). Hãy tạo khóa mới (AQ....) trên aistudio.google.com rồi cập nhật lên Vercel.`;
      } else if (overloaded || rateLimited) {
        friendly = 'Các model AI đang tạm bận hoặc chạm giới hạn phút (503/429). Đang chờ 5 giây để tiếp tục...';
      }
      return res.status(httpCode).json({
        success: false,
        overloaded: overloaded || rateLimited,
        retryAfterSec: 5,
        invalidKey: isInvalidApiKeyError(lastError),
        triedModels: fallbackLog,
        message: friendly
      });
    }

    if (isEnrich) {
      const cleanItems = (parsedResult.list || []).map(it => ({
        i: Number(it?.i),
        answer: (typeof it?.answer === 'number' && it.answer >= 0 && it.answer <= 3) ? it.answer : null,
        tfAnswers: Array.isArray(it?.tfAnswers) ? it.tfAnswers.slice(0, 4).map(v => typeof v === 'boolean' ? v : null) : [],
        shortAnswer: String(it?.shortAnswer || '').trim(),
        hint: repairLatexText(it?.hint || ''),
        solution: repairLatexText(it?.solution || '')
      })).filter(it => Number.isFinite(it.i));

      return res.status(200).json({
        success: true,
        model: usedModel,
        recovered: Boolean(parsedResult.recovered),
        items: cleanItems
      });
    }

    const { questions, skippedCount } = sanitizeQuestions(parsedResult.list);
    return res.status(200).json({
      success: true,
      model: usedModel,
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
