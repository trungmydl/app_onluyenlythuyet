// Vercel Serverless Function v7: Tăng tốc trích xuất Ảnh / PDF / Word / Văn bản -> JSON câu hỏi chuẩn
// - Word / Văn bản: ưu tiên gemini-2.5-flash-lite (siêu nhanh, ít 503) -> gemini-2.5-flash -> gemini-2.0-flash
// - Ảnh chụp / PDF: ưu tiên gemini-2.5-flash -> gemini-2.5-flash-lite -> gemini-2.0-flash
// - Tắt thinkingBudget: 0 để tăng tốc gấp đôi & giảm 40-60% token
// - Tự động chuyển model dự phòng ngay lập tức khi gặp lỗi 503 (high demand)

function getModelOrder(mode) {
  const custom = (process.env.GEMINI_MODEL || '').trim();
  const base = mode === 'text'
    ? ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash']
    : ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
  return Array.from(new Set([custom, ...base].filter(Boolean)));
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
          hint: { type: "STRING" }
        },
        required: ["type", "question", "source", "hint"]
      }
    }
  },
  required: ["questions"]
};

function buildPrompt(aiSuggest, includeSchemaHint = false) {
  const ansRule = aiSuggest
    ? `Đáp án: có dấu khoanh/gạch chân/in đậm(<b>/<strong>)/tô màu/bảng đáp án -> lấy đúng và source="paper"; chưa có -> chọn đúng theo SGK THPT và source="ai".`
    : `Đáp án: chỉ lấy đáp án đã đánh dấu sẵn (source="paper"); không thấy dấu rõ -> answer=null, source="none".`;

  const schemaNote = includeSchemaHint
    ? `\nJSON mẫu: {"questions":[{"type":"mcq","question":"...","options":["...","...","...","..."],"answer":0,"statements":[],"source":"paper","hint":"..."},{"type":"tf","question":"...","options":[],"answer":null,"statements":[{"text":"...","answer":true},{"text":"...","answer":false},{"text":"...","answer":true},{"text":"...","answer":false}],"source":"paper","hint":"..."}]}`
    : '';

  return `Trích xuất NGUYÊN VĂN tất cả câu hỏi trắc nghiệm từ tài liệu THPT sau sang JSON.
- Giữ nguyên tiếng Việt có dấu, tên riêng, số liệu, công thức ($...$); bỏ "Câu 1.", "A.", "B.", "C.", "D.", "a)", "b)", "c)", "d)"; bỏ tiêu đề trường/số trang/câu tự luận.
- "mcq": 4 phương án A-D trong options (answer: 0=A,1=B,2=C,3=D), statements=[].
- "tf": câu dẫn + 4 ý a-d trong statements (answer: true/false), options=[], answer=null.
- ${ansRule}
- "hint": 1 câu ngắn gọn (<18 từ) nhắc từ khóa/mốc sự kiện giúp nhớ bài, không lộ đáp án.${schemaNote}`;
}

async function discoverFlashModels(apiKey) {
  const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
    headers: { 'x-goog-api-key': apiKey }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error?.message || `HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  return (data.models || [])
    .filter(m =>
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.includes('generateContent') &&
      /flash/i.test(m.name || '') &&
      !/audio|tts|image-generation|live|embedding/i.test(m.name || '')
    )
    .map(m => String(m.name).replace(/^models\//, ''))
    .sort()
    .reverse();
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
    maxOutputTokens: 8192,
    responseMimeType: 'application/json'
  };
  if (useStrictSchema) generationConfig.responseSchema = RESPONSE_SCHEMA;
  if (disableThinking && /gemini-2\.5-flash/i.test(cleanModel)) {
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
      const question = q.question.trim().replace(/^Câu\s*\d+\s*[:.)\-]\s*/i, '').trim();
      if (question.length < 3) { skipped++; return; }

      const type = q.type === 'tf' ? 'tf' : 'mcq';
      const hint = String(q.hint || '').trim();
      const source = ['paper', 'ai', 'none'].includes(q.source) ? q.source : 'none';

      if (type === 'tf') {
        const rawStmts = Array.isArray(q.statements) ? q.statements.slice(0, 4) : [];
        const cleanStmts = rawStmts.map(s => ({
          text: String(s?.text || '').trim().replace(/^[a-dA-D]\s*[.):\-]\s*/, '').trim(),
          answer: typeof s?.answer === 'boolean' ? s.answer : null
        }));
        if (cleanStmts.filter(s => s.text.length > 0).length < 2) { skipped++; return; }
        while (cleanStmts.length < 4) cleanStmts.push({ text: '', answer: null });
        const allNull = cleanStmts.every(s => s.answer === null);
        valid.push({ type: 'tf', question, statements: cleanStmts, source: allNull ? 'none' : source, hint });
      } else {
        const rawOpts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        const cleanOpts = rawOpts.map(o => String(o || '').trim().replace(/^[A-Da-d]\s*[.):\-]\s*/, '').trim());
        if (cleanOpts.filter(o => o.length > 0).length < 2) { skipped++; return; }
        while (cleanOpts.length < 4) cleanOpts.push('');
        const ans = (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) ? q.answer : null;
        valid.push({ type: 'mcq', question, options: cleanOpts, answer: ans, source: ans === null ? 'none' : source, hint });
      }
    } catch (e) { skipped++; }
  });

  return { questions: valid, skippedCount: skipped };
}

function isInvalidApiKeyError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('api key not valid') || msg.includes('api_key_invalid') || msg.includes('invalid api key') || msg.includes('permission denied');
}

function isTransientOverload(err) {
  const msg = String(err?.message || '').toLowerCase();
  return err?.status === 503 || err?.status === 429 || err?.status === 500 || msg.includes('high demand') || msg.includes('overloaded') || msg.includes('temporarily unavailable');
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
        const models = await discoverFlashModels(apiKey);
        return res.status(200).json({
          success: true,
          keyHint: maskKey(apiKey),
          models: models.slice(0, 6),
          message: `API Key (${maskKey(apiKey)}) hợp lệ! Sẵn sàng quét với ${models.slice(0, 3).join(', ') || 'Gemini Flash'}.`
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
        p.push({ text: `\n--- TÀI LIỆU ---\n${String(textContent).trim()}` });
      } else {
        const pureBase64 = String(imageBase64 || '').includes(',') ? String(imageBase64).split(',')[1] : String(imageBase64 || '');
        p.push({ inline_data: { mime_type: mimeType || 'image/jpeg', data: pureBase64 } });
      }
      return p;
    };

    const tried = new Set();
    const modelsToTry = getModelOrder(mode);
    let lastError = null;
    let parsedResult = null;
    let usedModel = '';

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

          if (err.status === 400 && /thinking|schema|nullable|property/i.test(err.message || '')) {
            try {
              parsedResult = await callGeminiOnce(model, apiKey, buildParts(true), { useStrictSchema: false, disableThinking: false });
              usedModel = model;
              return true;
            } catch (err2) {
              lastError = err2;
              if (isInvalidApiKeyError(err2)) return false;
            }
          }

          if (err.status === 404 || isTransientOverload(err)) {
            continue;
          }
        }
      }
      return false;
    };

    const okFirst = await runModels(modelsToTry);
    if (!okFirst && lastError && !isInvalidApiKeyError(lastError) && (lastError.status === 404 || lastError.status === 400)) {
      try {
        const discovered = await discoverFlashModels(apiKey);
        if (discovered.length > 0) await runModels(discovered.slice(0, 4));
      } catch (e) { lastError = e; }
    }

    if (!parsedResult) {
      const overloaded = isTransientOverload(lastError);
      const httpCode = overloaded ? (lastError?.status === 429 ? 429 : 503) : 500;
      let friendly = lastError?.message || 'Lỗi không xác định khi gọi Gemini API.';
      if (isInvalidApiKeyError(lastError)) {
        friendly = `API Key trên Vercel (${maskKey(apiKey)}) không hợp lệ ("API key not valid"). Hãy tạo khóa mới (AQ....) trên aistudio.google.com rồi cập nhật lên Vercel.`;
      } else if (overloaded) {
        friendly = 'Máy chủ AI đang tạm bận (503). Đang chờ 5 giây để tiếp tục...';
      }
      return res.status(httpCode).json({
        success: false,
        overloaded,
        retryAfterSec: 5,
        invalidKey: isInvalidApiKeyError(lastError),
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
