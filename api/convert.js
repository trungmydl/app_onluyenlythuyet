// Vercel Serverless Function v5: Chuyển đổi Ảnh / PDF / Word / Văn bản sang JSON câu hỏi chuẩn
// Chiến lược model tối ưu cho gói MIỄN PHÍ Google AI Studio (hỗ trợ cả khóa mới AQ. và khóa cũ AIza):
// - Word / Văn bản (text): ưu tiên gemini-2.5-flash-lite (nhanh, ít lỗi 503, ít tốn hạn mức) -> dự phòng gemini-2.5-flash -> gemini-2.0-flash
// - Chụp ảnh / PDF scan (OCR): ưu tiên gemini-2.5-flash (đọc chữ mờ, dấu khoanh chuẩn nhất) -> dự phòng gemini-2.5-flash-lite -> gemini-2.0-flash
// - Tắt thinkingBudget=0 để giảm 40-60% token, tăng tốc gấp đôi và tránh cắt cụt JSON
// - Tự động phục hồi từng câu hỏi hợp lệ nếu JSON bị lỗi ở giữa/cuối (câu lỗi tự bỏ qua, không hỏng cả phần)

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
          type: {
            type: "STRING",
            enum: ["mcq", "tf"],
            description: "mcq = trắc nghiệm nhiều lựa chọn 4 phương án A,B,C,D; tf = trắc nghiệm Đúng/Sai gồm 4 ý a,b,c,d"
          },
          question: {
            type: "STRING",
            description: "Nguyên văn nội dung câu hỏi (bỏ chữ 'Câu 1:' ở đầu)"
          },
          options: {
            type: "ARRAY",
            items: { type: "STRING" },
            description: "4 phương án trả lời cho câu mcq (bỏ A., B., C., D.). Để [] nếu là câu tf."
          },
          answer: {
            type: "INTEGER",
            nullable: true,
            description: "Chỉ số đáp án đúng của câu mcq: 0=A, 1=B, 2=C, 3=D; null nếu chưa rõ hoặc là câu tf."
          },
          statements: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                text: { type: "STRING", description: "Nguyên văn ý a, b, c, d (bỏ tiền tố a), b))" },
                answer: { type: "BOOLEAN", nullable: true, description: "true=Đúng, false=Sai, null=chưa rõ" }
              },
              required: ["text"]
            },
            description: "4 ý a, b, c, d cho câu tf. Để [] nếu là câu mcq."
          },
          source: {
            type: "STRING",
            enum: ["paper", "ai", "none"],
            description: "paper = đáp án đã đánh dấu sẵn trong tài liệu; ai = AI tự gợi ý; none = chưa có đáp án"
          },
          hint: {
            type: "STRING",
            description: "Gợi ý ngắn gọn 1 câu nhắc từ khóa kiến thức (không nói thẳng đáp án)."
          }
        },
        required: ["type", "question", "source", "hint"]
      }
    }
  },
  required: ["questions"]
};

function buildPrompt(aiSuggest, includeSchemaHint = false) {
  const answerRule = aiSuggest
    ? `3. ĐÁP ÁN (Ưu tiên đề cương, AI gợi ý câu trống):
   - Kiểm tra kỹ dấu đáp án sẵn: khoanh tròn, gạch chân, in đậm (<b>/<strong>), tô màu, dấu tích, chữ đỏ, bảng đáp án.
   - Có dấu sẵn -> lấy đúng đáp án và đặt "source": "paper".
   - Chưa có dấu sẵn -> dùng kiến thức chuẩn SGK phổ thông chọn đáp án đúng và đặt "source": "ai".`
    : `3. ĐÁP ÁN (Chỉ lấy đáp án sẵn, không tự đoán):
   - Có dấu đáp án sẵn -> lấy đúng đáp án và đặt "source": "paper".
   - Không có dấu rõ ràng -> đặt "answer": null và "source": "none".`;

  const schemaReminder = includeSchemaHint
    ? `\n6. ĐỊNH DẠNG JSON BẮT BUỘC:
{"questions":[{"type":"mcq","question":"...","options":["...","...","...","..."],"answer":0,"statements":[],"source":"paper","hint":"..."},{"type":"tf","question":"...","options":[],"answer":null,"statements":[{"text":"...","answer":true},{"text":"...","answer":false},{"text":"...","answer":true},{"text":"...","answer":false}],"source":"paper","hint":"..."}]}`
    : `\n5. CHỈ TRẢ VỀ JSON HỢP LỆ THEO SCHEMA. Gợi ý "hint" viết cực ngắn gọn (tối đa 1 câu) để tiết kiệm token.`;

  return `Bạn là chuyên gia số hóa đề cương THPT Việt Nam. Trích xuất ĐẦY ĐỦ và NGUYÊN VĂN tất cả câu hỏi trắc nghiệm từ tài liệu gửi kèm.

QUY TẮC:
1. CHÍNH XÁC NGUYÊN VĂN:
   - Giữ đúng chữ tiếng Việt có dấu, tên riêng, địa danh, năm lịch sử, số liệu, công thức (đặt công thức trong $...$).
   - Không rút gọn, không bịa thêm, bỏ tiêu đề trường/số trang/câu tự luận không có phương án.
   - Bỏ tiền tố "Câu 1.", "A.", "B.", "C.", "D.", "a)", "b)", "c)", "d)".
2. PHÂN LOẠI 2 DẠNG:
   - "mcq": Trắc nghiệm nhiều lựa chọn 4 phương án A, B, C, D.
   - "tf": Trắc nghiệm Đúng/Sai gồm câu dẫn và 4 ý a, b, c, d.
${answerRule}
4. GỢI Ý ("hint"): 1 câu thật ngắn nhắc từ khóa/mốc sự kiện giúp học sinh tự nhớ bài (không lộ đáp án).
${schemaReminder}`;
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

// Bộ phân tích & phục hồi JSON thông minh:
// Nếu cả khối JSON chuẩn -> parse 1 lần.
// Nếu JSON bị lỗi cú pháp hoặc cắt ngang ở câu nào đó -> bóc tách từng object câu hỏi {...} hợp lệ và BỎ QUA câu lỗi!
function parseQuestionsResilient(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) throw new Error('AI trả về nội dung rỗng.');

  const stripped = txt
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  // Thử parse chuẩn trước
  try {
    const parsed = JSON.parse(stripped);
    if (parsed && Array.isArray(parsed.questions)) {
      return { questions: parsed.questions, recovered: false };
    }
    if (Array.isArray(parsed)) {
      return { questions: parsed, recovered: false };
    }
  } catch (e) {}

  // Thử sửa lỗi dấu phẩy thừa phổ biến trước ] hoặc }
  try {
    const repaired = stripped.replace(/,\s*([}\]])/g, '$1');
    const parsed = JSON.parse(repaired);
    if (parsed && Array.isArray(parsed.questions)) {
      return { questions: parsed.questions, recovered: true };
    }
  } catch (e) {}

  // Phục hồi từng câu hỏi riêng lẻ trong mảng "questions": [ {...}, {...}, ... ]
  const qKeyIdx = stripped.search(/"questions"\s*:\s*\[/);
  const arrStart = qKeyIdx !== -1 ? stripped.indexOf('[', qKeyIdx) : stripped.indexOf('[');
  if (arrStart === -1) {
    throw new Error('Không tìm thấy danh sách câu hỏi hợp lệ trong phản hồi AI.');
  }

  const recoveredQuestions = [];
  let inString = false;
  let escape = false;
  let depth = 0;
  let objStart = -1;

  for (let i = arrStart + 1; i < stripped.length; i++) {
    const ch = stripped[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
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
            // Bỏ qua đúng câu hỏi bị lỗi cú pháp JSON này, tiếp tục đọc các câu khác!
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

  if (recoveredQuestions.length > 0) {
    return { questions: recoveredQuestions, recovered: true };
  }

  throw new Error('Dữ liệu AI trả về bị lỗi cú pháp JSON. Hãy thử chia nhỏ tài liệu hoặc quét lại!');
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
  if (useStrictSchema) {
    generationConfig.responseSchema = RESPONSE_SCHEMA;
  }
  // Tắt thinking tokens cho dòng Gemini 2.5 Flash / Flash-Lite giúp nhanh gấp đôi, giảm 40-60% token và chống cắt cụt JSON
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
  const finishReason = candidate?.finishReason || '';
  const text = candidate?.content?.parts?.[0]?.text || '';
  if (!text) {
    if (finishReason === 'SAFETY') {
      throw new Error('Nội dung bị bộ lọc an toàn chặn. Hãy chụp rõ hơn hoặc tách trang.');
    }
    throw new Error('AI không trả về dữ liệu văn bản.');
  }

  return parseQuestionsResilient(text);
}

// Lọc sạch câu hỏi: câu nào bị lỗi nặng / thiếu nội dung tự động BỎ QUA an toàn
function sanitizeQuestions(rawList) {
  const valid = [];
  let skipped = 0;

  (rawList || []).forEach(q => {
    try {
      if (!q || typeof q !== 'object' || typeof q.question !== 'string') {
        skipped++;
        return;
      }
      const question = q.question.trim().replace(/^Câu\s*\d+\s*[:.)\-]\s*/i, '').trim();
      if (question.length < 3) {
        skipped++;
        return;
      }

      const type = q.type === 'tf' ? 'tf' : 'mcq';
      const hint = String(q.hint || '').trim();
      const source = ['paper', 'ai', 'none'].includes(q.source) ? q.source : 'none';

      if (type === 'tf') {
        const rawStmts = Array.isArray(q.statements) ? q.statements.slice(0, 4) : [];
        const cleanStmts = rawStmts.map(s => ({
          text: String(s?.text || '').trim().replace(/^[a-dA-D]\s*[.):\-]\s*/, '').trim(),
          answer: typeof s?.answer === 'boolean' ? s.answer : null
        }));
        const nonEmptyCount = cleanStmts.filter(s => s.text.length > 0).length;
        if (nonEmptyCount < 2) {
          skipped++;
          return;
        }
        while (cleanStmts.length < 4) cleanStmts.push({ text: '', answer: null });
        const allNull = cleanStmts.every(s => s.answer === null);
        valid.push({
          type: 'tf',
          question,
          statements: cleanStmts,
          source: allNull ? 'none' : source,
          hint
        });
      } else {
        const rawOpts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        const cleanOpts = rawOpts.map(o => String(o || '').trim().replace(/^[A-Da-d]\s*[.):\-]\s*/, '').trim());
        const nonEmptyCount = cleanOpts.filter(o => o.length > 0).length;
        if (nonEmptyCount < 2) {
          skipped++;
          return;
        }
        while (cleanOpts.length < 4) cleanOpts.push('');
        const ans = (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) ? q.answer : null;
        valid.push({
          type: 'mcq',
          question,
          options: cleanOpts,
          answer: ans,
          source: ans === null ? 'none' : source,
          hint
        });
      }
    } catch (e) {
      skipped++;
    }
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
      message: 'Chưa cấu hình biến GEMINI_API_KEY trên Vercel! Vui lòng vào Vercel -> Settings -> Environment Variables dán API Key miễn phí từ Google AI Studio (bắt đầu bằng AQ....) rồi Redeploy.'
    });
  }

  if (apiKey.startsWith('github_pat_') || apiKey.startsWith('ghp_') || apiKey.length < 20) {
    return res.status(400).json({
      success: false,
      code: 'BAD_KEY_FORMAT',
      message: `Biến GEMINI_API_KEY đang gắn trên Vercel (${maskKey(apiKey)}) KHÔNG đúng định dạng khóa Google AI Studio. Khóa chuẩn bắt đầu bằng "AQ...." hoặc "AIza...". Hãy cập nhật trên Vercel rồi Redeploy.`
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
            ? `API Key (${maskKey(apiKey)}) bị Google từ chối ("API key not valid"). Hãy vào aistudio.google.com tạo khóa mới (AQ....), cập nhật biến GEMINI_API_KEY trên Vercel rồi bấm Redeploy!`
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
        p.push({
          text: `\n--- NỘI DUNG TÀI LIỆU ---\nLưu ý: Thẻ <b>, <strong>, <u> trong Word thường đánh dấu đáp án đúng.\n\n${String(textContent).trim()}`
        });
      } else {
        const pureBase64 = String(imageBase64 || '').includes(',') ? String(imageBase64).split(',')[1] : String(imageBase64 || '');
        p.push({
          inline_data: { mime_type: mimeType || 'image/jpeg', data: pureBase64 }
        });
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

          // Nếu lỗi 400 do thinkingConfig hoặc responseSchema -> thử lại cùng model đó ở chế độ tương thích tối đa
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

          // Nếu quá tải 503 (high demand) / 429 / 404 -> tự động chuyển sang model dự phòng tiếp theo ngay!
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
      } catch (e) {
        lastError = e;
      }
    }

    if (!parsedResult) {
      const status = lastError?.status || 500;
      const overloaded = isTransientOverload(lastError);
      let friendly = lastError?.message || 'Lỗi không xác định khi gọi Gemini API.';
      if (isInvalidApiKeyError(lastError)) {
        friendly = `API Key trên Vercel (${maskKey(apiKey)}) không hợp lệ ("API key not valid"). Hãy tạo khóa mới (AQ....) trên aistudio.google.com, dán vào GEMINI_API_KEY trên Vercel rồi Redeploy.`;
      } else if (overloaded) {
        friendly = 'Máy chủ AI miễn phí đang tạm đông (high demand / giới hạn lượt). Hệ thống đã tự thử các model dự phòng nhưng đều bận — hãy đợi 15 giây rồi thử lại phần này!';
      }
      return res.status(overloaded ? 503 : 500).json({
        success: false,
        overloaded,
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
