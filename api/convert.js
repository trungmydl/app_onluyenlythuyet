// Vercel Serverless Function: Chuyển đổi ảnh chụp đề cương / PDF / Word sang JSON câu hỏi chuẩn
// Sử dụng Gemini API MIỄN PHÍ từ Google AI Studio (không cần tài khoản Pro)
// Hỗ trợ tự động dò model Flash mới nhất nếu model cũ thay đổi tên

const DEFAULT_MODELS = [
  process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash'
];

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
            description: "Nguyên văn nội dung câu hỏi (không ghi chữ 'Câu 1:' ở đầu)"
          },
          options: {
            type: "ARRAY",
            items: { type: "STRING" },
            description: "Danh sách 4 phương án trả lời cho câu mcq (bỏ tiền tố A., B., C., D.). Để mảng rỗng nếu là câu tf."
          },
          answer: {
            type: "INTEGER",
            nullable: true,
            description: "Chỉ số đáp án đúng của câu mcq: 0=A, 1=B, 2=C, 3=D. Trả về null nếu không xác định được đáp án hoặc câu là tf."
          },
          statements: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                text: { type: "STRING", description: "Nguyên văn nội dung ý a, b, c, d (không ghi chữ a), b) ở đầu)" },
                answer: { type: "BOOLEAN", nullable: true, description: "true nếu Đúng, false nếu Sai, null nếu chưa có đáp án" }
              },
              required: ["text"]
            },
            description: "Danh sách 4 ý a, b, c, d cho câu tf. Để mảng rỗng nếu là câu mcq."
          },
          source: {
            type: "STRING",
            enum: ["paper", "ai", "none"],
            description: "paper = đáp án đã được đánh dấu/in đậm/gạch chân/khoanh tròn sẵn trong tài liệu; ai = tài liệu chưa có đáp án và AI tự gợi ý; none = chưa có đáp án"
          },
          hint: {
            type: "STRING",
            description: "Gợi ý ngắn gọn 1-2 câu giúp học sinh nhớ kiến thức để tự chọn đáp án (KHÔNG nói thẳng 'Chọn A' hay 'Đáp án là B')."
          }
        },
        required: ["type", "question", "source", "hint"]
      }
    }
  },
  required: ["questions"]
};

function buildPrompt(aiSuggest) {
  const answerRule = aiSuggest
    ? `3. VỀ ĐÁP ÁN (Chế độ: Ưu tiên đề cương, AI tự gợi ý câu chưa có đáp án):
   - Trước hết, hãy kiểm tra kỹ xem trong ảnh/tài liệu có dấu hiệu đáp án sẵn không: khoanh tròn, gạch chân, in đậm (<b>/<strong>), tô màu, dấu tích, chữ đỏ, hoặc bảng đáp án ở cuối.
   - Nếu CÓ dấu hiệu đáp án sẵn -> lấy đúng đáp án đó và đặt "source": "paper".
   - Nếu CHƯA có dấu hiệu đáp án sẵn -> dùng kiến thức chuẩn SGK phổ thông để chọn đáp án chính xác nhất và đặt "source": "ai".`
    : `3. VỀ ĐÁP ÁN (Chế độ: CHỈ lấy đáp án đã có sẵn trên tài liệu, KHÔNG tự đoán):
   - Kiểm tra kỹ xem trong ảnh/tài liệu có dấu hiệu đáp án sẵn không: khoanh tròn, gạch chân, in đậm (<b>/<strong>), tô màu, dấu tích, chữ đỏ, hoặc bảng đáp án.
   - Nếu CÓ dấu hiệu đáp án sẵn -> lấy đúng đáp án đó và đặt "source": "paper".
   - Nếu KHÔNG thấy dấu hiệu đáp án rõ ràng -> tuyệt đối KHÔNG tự đoán: đặt "answer": null (với mcq) hoặc từng ý "answer": null (với tf), và đặt "source": "none".`;

  return `Bạn là chuyên gia số hóa đề cương ôn tập THPT Việt Nam với độ chính xác OCR tuyệt đối.
Hãy đọc kỹ từng dòng trong ảnh hoặc tài liệu được gửi kèm và trích xuất ĐẦY ĐỦ, CHÍNH XÁC TẤT CẢ các câu hỏi trắc nghiệm.

QUY TẮC BẮT BUỘC:
1. CHÍNH XÁC NGUYÊN VĂN 100%:
   - Sao chép nguyên văn từng chữ tiếng Việt có dấu, tên riêng, địa danh, mốc năm lịch sử, số liệu, đơn vị, công thức (công thức toán/lý/hóa đặt trong cặp dấu $...$).
   - TUYỆT ĐỐI KHÔNG tự ý rút gọn, không diễn đạt lại câu hỏi, không bỏ sót câu nào, không bịa thêm câu hỏi không có trong ảnh/tài liệu.
   - Nếu câu hỏi có đoạn tư liệu hoặc bảng số liệu ngắn, giữ nguyên đầy đủ nội dung trong trường "question".
   - Bỏ qua tiêu đề trường, số trang, lời chào không phải câu hỏi.
   - Bỏ tiền tố "Câu 1.", "Câu 2:" ở đầu "question", bỏ "A.", "B.", "C.", "D." ở đầu mỗi phương án trong "options", bỏ "a)", "b)", "c)", "d)" ở đầu mỗi ý trong "statements".

2. PHÂN LOẠI ĐÚNG 2 DẠNG:
   - Dạng 1 ("type": "mcq"): Câu trắc nghiệm nhiều lựa chọn 4 phương án A, B, C, D. Điền đủ 4 phần tử vào "options", để "statements": [].
   - Dạng 2 ("type": "tf"): Câu trắc nghiệm Đúng / Sai có câu dẫn và 4 ý nhỏ a, b, c, d. Điền đủ 4 ý vào "statements", để "options": [], "answer": null.

${answerRule}

4. TẠO GỢI Ý HỌC BÀI ("hint"):
   - Với MỖI câu hỏi, viết 1 gợi ý ngắn gọn (1-2 câu) nhắc lại từ khóa, mốc sự kiện, quy luật hoặc khái niệm cốt lõi để học sinh tự suy luận.
   - KHÔNG viết lộ đáp án kiểu "Đáp án đúng là A" hay "Chọn C".

5. CHỈ TRẢ VỀ JSON HỢP LỆ THEO ĐÚNG SCHEMA ĐÃ ĐỊNH NGHĨA.`;
}

async function discoverFlashModels(apiKey) {
  try {
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    const list = (data.models || [])
      .filter(m =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /flash/i.test(m.name || '') &&
        !/audio|tts|image-generation|live|thinking-exp/i.test(m.name || '')
      )
      .map(m => String(m.name).replace(/^models\//, ''))
      .sort()
      .reverse();
    return list.slice(0, 4);
  } catch (e) {
    return [];
  }
}

async function callGeminiOnce(model, apiKey, parts) {
  const cleanModel = String(model).replace(/^models\//, '');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.05,
      topP: 0.9,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA
    }
  };

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = data?.error?.message || `HTTP ${resp.status}`;
    const err = new Error(errMsg);
    err.status = resp.status;
    throw err;
  }

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) {
    throw new Error('AI không trả về dữ liệu văn bản.');
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    parsed = JSON.parse(cleaned);
  }

  if (!parsed || !Array.isArray(parsed.questions)) {
    throw new Error('Định dạng JSON trả về không đúng cấu trúc questions.');
  }
  return parsed.questions;
}

function sanitizeQuestions(rawList) {
  return (rawList || [])
    .filter(q => q && typeof q.question === 'string' && q.question.trim().length > 0)
    .map(q => {
      const type = q.type === 'tf' ? 'tf' : 'mcq';
      const question = q.question.trim().replace(/^Câu\s*\d+\s*[:.)\-]\s*/i, '').trim();
      const hint = (q.hint || '').trim();
      const source = ['paper', 'ai', 'none'].includes(q.source) ? q.source : 'none';

      if (type === 'tf') {
        const stmts = Array.isArray(q.statements) ? q.statements.slice(0, 4) : [];
        while (stmts.length < 4) stmts.push({ text: '', answer: null });
        const cleanStmts = stmts.map(s => ({
          text: String(s?.text || '').trim().replace(/^[a-dA-D]\s*[.):\-]\s*/, '').trim(),
          answer: typeof s?.answer === 'boolean' ? s.answer : null
        }));
        const allNull = cleanStmts.every(s => s.answer === null);
        return {
          type: 'tf',
          question,
          statements: cleanStmts,
          source: allNull ? 'none' : source,
          hint
        };
      } else {
        const opts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
        while (opts.length < 4) opts.push('');
        const cleanOpts = opts.map(o => String(o || '').trim().replace(/^[A-Da-d]\s*[.):\-]\s*/, '').trim());
        const ans = (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) ? q.answer : null;
        return {
          type: 'mcq',
          question,
          options: cleanOpts,
          answer: ans,
          source: ans === null ? 'none' : source,
          hint
        };
      }
    });
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(500).json({
      success: false,
      message: 'Chưa cấu hình GEMINI_API_KEY trên Vercel! Vui lòng vào Vercel -> Settings -> Environment Variables để dán API Key miễn phí từ Google AI Studio.'
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { mode = 'image', imageBase64, mimeType = 'image/jpeg', textContent = '', aiSuggest = true } = body;

    const parts = [{ text: buildPrompt(Boolean(aiSuggest)) }];

    if (mode === 'text') {
      const cleanText = String(textContent || '').trim();
      if (!cleanText) return res.status(400).json({ success: false, message: 'Nội dung tài liệu trống.' });
      parts.push({
        text: `\n--- NỘI DUNG TÀI LIỆU ĐỀ CƯƠNG ---\nLưu ý: Các thẻ <b>, <strong>, <u> trong tài liệu Word (nếu có) thường đánh dấu đáp án đúng.\n\n${cleanText}`
      });
    } else {
      if (!imageBase64) return res.status(400).json({ success: false, message: 'Không nhận được dữ liệu ảnh/file.' });
      const pureBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      parts.push({
        inline_data: {
          mime_type: mimeType || 'image/jpeg',
          data: pureBase64
        }
      });
    }

    const tried = new Set();
    let modelsToTry = Array.from(new Set(DEFAULT_MODELS.filter(Boolean)));
    let lastError = null;
    let questions = null;
    let usedModel = '';

    const runModels = async (list) => {
      for (const model of list) {
        if (tried.has(model)) continue;
        tried.add(model);
        try {
          questions = await callGeminiOnce(model, apiKey, parts);
          usedModel = model;
          return true;
        } catch (err) {
          lastError = err;
          if (err.status === 404 || err.status === 429 || err.status === 503) {
            continue;
          }
          if (err.status === 400 || err.status === 403) {
            return false;
          }
        }
      }
      return false;
    };

    const okFirst = await runModels(modelsToTry);
    // Nếu các model mặc định đều báo 404 (đổi phiên bản mới trên AI Studio), tự động dò danh sách model Flash đang mở!
    if (!okFirst && (!lastError || lastError.status === 404)) {
      const discovered = await discoverFlashModels(apiKey);
      if (discovered.length > 0) {
        await runModels(discovered);
      }
    }

    if (!questions) {
      const status = lastError?.status || 500;
      let friendly = lastError?.message || 'Lỗi không xác định khi gọi Gemini API.';
      if (status === 429) {
        friendly = 'API miễn phí đang tạm chạm giới hạn lượt/phút (429). Em vui lòng đợi 15-20 giây rồi bấm thử lại nhé!';
      } else if (status === 403 || status === 400) {
        friendly = 'GEMINI_API_KEY chưa đúng hoặc chưa được cấp quyền trên Google AI Studio. (' + friendly + ')';
      }
      return res.status(status === 429 ? 429 : 500).json({
        success: false,
        rateLimited: status === 429,
        message: friendly
      });
    }

    const cleanQuestions = sanitizeQuestions(questions);
    return res.status(200).json({
      success: true,
      model: usedModel,
      count: cleanQuestions.length,
      questions: cleanQuestions
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xử lý tại máy chủ: ' + (err.message || String(err))
    });
  }
};
