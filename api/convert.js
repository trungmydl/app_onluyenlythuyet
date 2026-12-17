// Vercel Serverless Function v10:
// - Ưu tiên model: gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.5-flash -> gemini-2.5-flash -> gemini-2.5-flash-lite -> gemini-2.0-flash
// - Chuyển model dự phòng tức thì khi hết lượt ngày (429), quá tải (503) hoặc chưa mở (404), không bị gián đoạn
// - Tự động khôi phục lỗi thoát ký tự JSON trong công thức LaTeX (\int, \dfrac, \frac, \times, \text, \beta, \right...)
// - Hỗ trợ bảo toàn ảnh thật từ file Word qua thẻ [DOC_IMG_k] (trường image) và tự vẽ lại hình SVG cho ảnh chụp / PDF

const PRIORITY_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash'
];

function getModelOrder() {
  const custom = (process.env.GEMINI_MODEL || '').trim();
  return Array.from(new Set([custom, ...PRIORITY_MODELS].filter(Boolean)));
}

function getCleanGeminiKey() {
  return String(process.env.GEMINI_API_KEY || '').replace(/[\s"'`]/g, '').trim();
}

function maskKey(k) {
  if (!k) return '(trống)';
  if (k.length <= 8) return k.slice(0, 3) + '***';
  return k.slice(0, 6) + '...' + k.slice(-4);
}

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    questions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          type: { type: "STRING", enum: ["mcq", "tf"] },
          question: { type: "STRING" },
          image: { type: "STRING", nullable: true },
          svg: { type: "STRING", nullable: true },
          options: { type: "ARRAY", items: { type: "STRING" } },
          answer: { type: "INTEGER", nullable: true },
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

function buildPrompt(aiSuggest, includeSchemaHint = false) {
  const ansRule = aiSuggest
    ? `3. ĐÁP ÁN: Kiểm tra kỹ dấu khoanh tròn, gạch chân (<u>), in đậm (<b>/<strong>), tô màu, bảng đáp án. Nếu có sẵn -> lấy đúng và đặt source="paper". Nếu chưa có -> tự giải chính xác theo chuẩn SGK THPT Việt Nam (CT 2018) và đặt source="ai".`
    : `3. ĐÁP ÁN: Chỉ lấy đáp án đã đánh dấu sẵn trong tài liệu (source="paper"). Nếu không có dấu rõ -> đặt answer=null, source="none".`;

  const schemaNote = includeSchemaHint
    ? `\n7. JSON MẪU BẮT BUỘC:
{"questions":[{"type":"mcq","question":"...","image":"","svg":"","options":["...","...","...","..."],"answer":0,"statements":[],"source":"paper","hint":"...","solution":"..."},{"type":"tf","question":"...","image":"[DOC_IMG_1]","svg":"","options":[],"answer":null,"statements":[{"text":"...","answer":true},{"text":"...","answer":false},{"text":"...","answer":true},{"text":"...","answer":false}],"source":"paper","hint":"...","solution":"..."}]}`
    : '';

  return `Bạn là chuyên gia số hóa đề thi, đề cương THPT Việt Nam (Toán, Lí, Hóa, Sinh, Sử, Địa, GDKT&PL, Tiếng Anh, Tin học...).
Hãy đọc kỹ toàn bộ nội dung tài liệu gửi kèm và trích xuất ĐẦY ĐỦ, KHÔNG BỎ SÓT bất kỳ câu hỏi trắc nghiệm nhiều lựa chọn và Đúng/Sai nào sang JSON.

QUY TẮC BẮT BUỘC:
1. LẤY ĐỦ TẤT CẢ CÁC BÀI / ĐỀ MINH HỌA & BỎ PHẦN KHÔNG PHẢI TRẮC NGHIỆM:
   - Nếu tài liệu gồm nhiều Bài (Bài 6, Bài 7, Bài 8...) hoặc nhiều Đề minh họa, lấy HẾT toàn bộ câu trắc nghiệm nhiều lựa chọn ("mcq") và câu Đúng/Sai ("tf") vào cùng mảng "questions" (bỏ tiêu đề bài/đề, ma trận đề, số trang, PHẦN III trả lời ngắn, PHẦN IV tự luận).
   - Giữ đúng 100% tiếng Việt có dấu, tên riêng, số liệu, đơn vị. Bỏ tiền tố "Câu 1.", "Câu 1 [Biết].", "A.", "B.", "C.", "D.", "a)", "b)", "c)", "d)".
   - Mọi công thức Toán/Lí/Hóa phải bọc trong cặp dấu $...$ chuẩn LaTeX:
     + Phân số: \\dfrac{a}{b}; Tích phân: \\int\\limits_{a}^{b} f(x)\\,\\mathrm{d}x hoặc \\int f(x)\\,\\mathrm{d}x;
     + Giới hạn/GTLN/GTNN: \\lim\\limits, \\max\\limits, \\min\\limits; Căn: \\sqrt{...}; Gạch ngang trên: \\overline{v^2}; Vectơ: \\overrightarrow{AB}; Góc: \\widehat{ABC};
     + CHÚ Ý TRONG JSON: Mọi dấu gạch chéo ngược \\ của LaTeX phải viết 2 dấu \\\\ (ví dụ: "\\\\int\\\\limits_0^1", "\\\\dfrac{1}{2}", "\\\\times", "\\\\overline{v^2}", "\\\\text{...}") để không bị lỗi hiển thị.
     + Dùng dấu phẩy cho số thập phân theo chuẩn Việt Nam.
2. PHÂN LOẠI 2 PHẦN:
   - "mcq": Trắc nghiệm nhiều lựa chọn 4 phương án A, B, C, D trong "options" (answer: 0=A, 1=B, 2=C, 3=D), "statements": [].
   - "tf": Trắc nghiệm Đúng/Sai gồm câu dẫn (kèm đoạn tư liệu/bảng số liệu nếu có) và 4 ý a, b, c, d trong "statements" (answer: true/false), "options": [], "answer": null.
${ansRule}
4. HÌNH ẢNH THẬT ("image") VÀ HÌNH VẼ TỰ ĐỘNG ("svg"):
   - Nếu trong văn bản Word có sẵn thẻ đánh dấu ảnh dạng [DOC_IMG_1], [DOC_IMG_2]... gắn với câu hỏi -> đặt ĐÚNG thẻ đó vào trường "image" (ví dụ: "image": "[DOC_IMG_1]"), xóa thẻ [DOC_IMG_1] khỏi trường "question", và để "svg": "".
   - Nếu câu hỏi từ ảnh chụp/PDF thực sự có hình vẽ (đồ thị hàm số, bảng biến thiên, hình học phẳng/không gian, mạch điện, đồ thị p-V-T...) và KHÔNG có thẻ [DOC_IMG_k] -> để "image": "" và vẽ lại chính xác bằng mã <svg viewBox="0 0 380 240" xmlns="http://www.w3.org/2000/svg"> nền trắng, chữ rõ nét, nét khuất hình không gian & tiệm cận dùng stroke-dasharray="5,4".
   - Nếu câu hỏi không có hình vẽ -> để "image": "" và "svg": "".
5. GỢI Ý ("hint"):
   - Viết 1–2 câu ngắn gọn nhắc công thức, định lí, phương pháp hoặc từ khóa giúp học sinh tự suy luận. KHÔNG tiết lộ đáp án đúng.
6. LỜI GIẢI CHI TIẾT ("solution"):
   - Trình bày lời giải rõ ràng từng bước (xuống dòng bằng \\n), có công thức LaTeX $...$ chuẩn và kết luận đáp án. Với câu Đúng/Sai (tf), giải thích ngắn gọn từng ý a), b), c), d) vì sao Đúng hoặc Sai.${schemaNote}`;
}

function repairLatexText(str) {
  let s = String(str == null ? '' : str);
  if (!s) return '';
  // Phục hồi các lệnh LaTeX bị JSON nuốt dấu \ thành ký tự điều khiển:
  // \f -> formfeed (\x0c), \b -> backspace (\x08), \t -> tab (\x09), \r -> CR (\x0d)
  s = s
    .replace(/\f(?=[a-zA-Z])/g, '\\f')
    .replace(/\u0008(?=[a-zA-Z])/g, '\\b')
    .replace(/\t(?=(?:imes|ext|an|heta|o\b|au|frac|dfrac|riangle|op))/g, '\\t')
    .replace(/\r(?=(?:ight|ho|angle|m\b))/g, '\\r');

  // Chỉnh gọn khoảng trắng quanh dấu tích phân & chuẩn hóa \\int viết lỗi
  s = s
    .replace(/\\\\(int|iint|iiint|oint|dfrac|frac|sqrt|sum|lim|prod|overline|overrightarrow|vec|times|cdot|mathrm|text|left|right|limits|le|ge|ne|approx|infty|pm|pi|mu|alpha|beta|gamma|delta|Delta|Omega|varphi|omega)\b/g, '\\$1');

  // Nếu chứa lệnh LaTeX đặc trưng nhưng quên bọc trong cặp $...$ -> tự bọc lại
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

function parseQuestionsResilient(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) throw new Error('AI trả về nội dung rỗng.');

  const stripped = txt.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();

  try {
    const parsed = JSON.parse(stripped);
    if (parsed && Array.isArray(parsed.questions)) return { questions: parsed.questions, recovered: false };
    if (Array.isArray(parsed)) return { questions: parsed, recovered: false };
  } catch (e) {}

  try {
    const repaired = stripped.replace(/,\s*([}\]])/g, '$1');
    const parsed = JSON.parse(repaired);
    if (parsed && Array.isArray(parsed.questions)) return { questions: parsed.questions, recovered: true };
  } catch (e) {}

  const qKeyIdx = stripped.search(/"questions"\s*:\s*\[/);
  const arrStart = qKeyIdx !== -1 ? stripped.indexOf('[', qKeyIdx) : stripped.indexOf('[');
  if (arrStart === -1) throw new Error('Không tìm thấy danh sách câu hỏi hợp lệ.');

  const recoveredQuestions = [];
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
            if (obj && typeof obj === 'object' && typeof obj.question === 'string' && obj.question.trim()) {
              recoveredQuestions.push(obj);
            }
          } catch (innerErr) {
            try {
              const obj2 = JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
              if (obj2 && typeof obj2 === 'object' && typeof obj2.question === 'string' && obj2.question.trim()) {
                recoveredQuestions.push(obj2);
              }
            } catch (e3) {}
          }
        }
      }
    }
  }

  if (recoveredQuestions.length > 0) return { questions: recoveredQuestions, recovered: true };
  throw new Error('Dữ liệu AI trả về bị lỗi cú pháp JSON.');
}

async function callGeminiOnce(model, apiKey, parts, opts = {}) {
  const { useStrictSchema = true, disableThinking = true } = opts;
  const cleanModel = String(model).replace(/^models\//, '');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const generationConfig = {
    temperature: 0.05,
    topP: 0.9,
    maxOutputTokens: 16384,
    responseMimeType: 'application/json'
  };
  if (useStrictSchema) generationConfig.responseSchema = RESPONSE_SCHEMA;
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

  return parseQuestionsResilient(text);
}

function sanitizeQuestions(rawList) {
  const valid = [];
  let skipped = 0;

  (rawList || []).forEach(q => {
    try {
      if (!q || typeof q !== 'object' || typeof q.question !== 'string') { skipped++; return; }
      let rawQuestion = q.question.trim()
        .replace(/^Câu\s*\d+\s*(?:\[[^\]]+\])?\s*[:.)\-]?\s*/i, '')
        .trim();

      // Tách thẻ [DOC_IMG_k] nếu AI để lẫn trong câu hỏi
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

      const type = q.type === 'tf' ? 'tf' : 'mcq';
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
        valid.push({
          type: 'tf',
          question,
          image: imageToken,
          svg,
          statements: cleanStmts,
          source: allNull ? 'none' : source,
          hint,
          solution
        });
      } else {
        const rawOpts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        const cleanOpts = rawOpts.map(o => repairLatexText(String(o || '').trim().replace(/^[A-Da-d]\s*[.):\-]\s*/, '').trim()));
        if (cleanOpts.filter(o => o.length > 0).length < 2) { skipped++; return; }
        while (cleanOpts.length < 4) cleanOpts.push('');
        const ans = (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) ? q.answer : null;
        valid.push({
          type: 'mcq',
          question,
          image: imageToken,
          svg,
          options: cleanOpts,
          answer: ans,
          source: ans === null ? 'none' : source,
          hint,
          solution
        });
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
  if (err.status === 404 || err.status === 403 || isQuotaOrRateLimit(err) || isTransientOverload(err)) return true;
  if (err.status === 400) return true;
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
          priorityChain: getModelOrder(),
          models: models.slice(0, 8),
          message: `API Key (${maskKey(apiKey)}) hợp lệ! Ưu tiên: gemini-4-hydrogen → gemini-3.8-flash → gemini-3.5-flash (tự dự phòng). Khả dụng trên key: ${models.slice(0, 4).join(', ') || 'Gemini Flash'}.`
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

    const { mode = 'image', imageBase64, mimeType = 'image/jpeg', textContent = '', aiSuggest = true } = body;

    if (mode === 'text' && !String(textContent || '').trim()) {
      return res.status(400).json({ success: false, message: 'Nội dung tài liệu trống.' });
    }
    if (mode !== 'text' && !imageBase64) {
      return res.status(400).json({ success: false, message: 'Không nhận được dữ liệu ảnh/file.' });
    }

    const buildParts = (schemaHint) => {
      const p = [{ text: buildPrompt(Boolean(aiSuggest), schemaHint) }];
      if (mode === 'text') {
        p.push({ text: `\n--- NỘI DUNG TÀI LIỆU ---\n${String(textContent).trim()}` });
      } else {
        const pureBase64 = String(imageBase64 || '').includes(',') ? String(imageBase64).split(',')[1] : String(imageBase64 || '');
        p.push({ inline_data: { mime_type: mimeType || 'image/jpeg', data: pureBase64 } });
      }
      return p;
    };

    const tried = new Set();
    const modelsToTry = getModelOrder();
    let lastError = null;
    let parsedResult = null;
    let usedModel = '';
    const fallbackLog = [];

    const runModels = async (list) => {
      for (const model of list) {
        if (tried.has(model)) continue;
        tried.add(model);
        try {
          parsedResult = await callGeminiOnce(model, apiKey, buildParts(false), { useStrictSchema: true, disableThinking: true });
          usedModel = model;
          return true;
        } catch (err) {
          lastError = err;
          if (isInvalidApiKeyError(err)) return false;

          if (err.status === 400 && /thinking|schema|nullable|property|token/i.test(err.message || '')) {
            try {
              parsedResult = await callGeminiOnce(model, apiKey, buildParts(true), { useStrictSchema: false, disableThinking: false });
              usedModel = model;
              return true;
            } catch (err2) {
              lastError = err2;
              if (isInvalidApiKeyError(err2)) return false;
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

    const { questions, skippedCount } = sanitizeQuestions(parsedResult.questions);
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
