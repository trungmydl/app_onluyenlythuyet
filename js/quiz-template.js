// Bộ sinh file HTML bài luyện tập độc lập (dựa theo định dạng ÔN TẬP GK 1 - ĐỀ 1 -T12.html)
// Tính năng: A-/A+ (10pt-28pt, mặc định 16pt), hiện từng câu trên màn hình dọc/ngang, mũi tên & vuốt cảm ứng,
// cột trái chọn & kiểm soát câu nhỏ gọn (Đúng/Sai phải đủ 4 ý), nút Gợi ý AI có cảnh báo,
// nộp bài hiện a/b câu đúng + cột câu sai cố định bên phải bấm nhảy câu sai & câu sai tiếp theo.

(function (global) {
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeJsonForScript(obj) {
    return JSON.stringify(obj)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function buildLessonHtml(lessonMeta, questions) {
    const title = lessonMeta?.title || 'BÀI LUYỆN TẬP';
    const subject = lessonMeta?.subject || 'Ôn tập';
    const gradeLabel = lessonMeta?.grade === 'khoi_10' ? 'KHỐI 10' : (lessonMeta?.grade === 'khoi_11' ? 'KHỐI 11' : 'KHỐI 12');
    const lessonId = lessonMeta?.id || 'local_lesson';

    const payload = {
      id: lessonId,
      title: title,
      subject: subject,
      gradeLabel: gradeLabel,
      questions: Array.isArray(questions) ? questions : []
    };

    const jsonData = safeJsonForScript(payload);

    return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <meta name="color-scheme" content="light only">
  <title>${escapeHtml(title)} - ${escapeHtml(gradeLabel)}</title>
  <script>
    window.MathJax = {
      tex: {
        inlineMath: [['$', '$'], ['\\\\(', '\\\\)']],
        displayMath: [['$$', '$$'], ['\\\\[', '\\\\]']],
        macros: { dfrac: ["\\\\frac{#1}{#2}", 2] }
      },
      svg: { fontCache: 'global' },
      chtml: { scale: 1.0 }
    };
  <\/script>
  <script id="MathJax-script" async src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js"><\/script>
  <style>
    :root {
      --primary: #1e40af;
      --primary-hover: #1e3a8a;
      --bg: #f1f5f9;
      --card: #ffffff;
      --text: #1e293b;
      --muted: #64748b;
      --border: #cbd5e1;
      --correct-bg: #dcfce7;
      --correct-border: #16a34a;
      --correct-text: #166534;
      --wrong-bg: #fee2e2;
      --wrong-border: #dc2626;
      --wrong-text: #991b1b;
      --selected-bg: #eff6ff;
      --selected-border: #2563eb;
      --selected-text: #1e40af;
      --base-font-size: 16pt;
    }

    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }

    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      height: 100dvh;
      overflow: hidden;
      background-color: var(--bg);
      color: var(--text);
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    }

    .app-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      height: 100dvh;
      overflow: hidden;
    }

    /* TOP BAR */
    .top-bar {
      background: linear-gradient(90deg, #0f172a 0%, #1e3a8a 60%, #0f766e 100%);
      color: #fff;
      padding: 6px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-shrink: 0;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.2);
      z-index: 20;
    }

    .top-left {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      flex: 1;
    }

    .btn-back {
      background: rgba(255,255,255,0.14);
      border: 1px solid rgba(255,255,255,0.28);
      color: #fff;
      border-radius: 8px;
      padding: 5px 9px;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .btn-back:active { transform: scale(0.95); }

    .title-wrap {
      min-width: 0;
      flex: 1;
    }
    .lesson-title {
      font-size: 13px;
      font-weight: 800;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      line-height: 1.2;
    }
    .lesson-sub {
      font-size: 10px;
      color: #99f6e4;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .top-controls {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .font-ctrl {
      display: inline-flex;
      align-items: center;
      background: rgba(255,255,255,0.14);
      border: 1px solid rgba(255,255,255,0.22);
      border-radius: 8px;
      overflow: hidden;
    }
    .font-btn {
      background: transparent;
      border: none;
      color: #fff;
      font-weight: 900;
      font-size: 12px;
      padding: 5px 8px;
      cursor: pointer;
    }
    .font-btn:hover { background: rgba(255,255,255,0.2); }
    .font-size-tag {
      font-size: 10px;
      font-weight: 800;
      color: #fde68a;
      padding: 0 3px;
      min-width: 30px;
      text-align: center;
    }

    .btn-top-submit {
      background: #dc2626;
      color: #fff;
      border: none;
      border-radius: 8px;
      padding: 6px 11px;
      font-size: 11px;
      font-weight: 900;
      text-transform: uppercase;
      cursor: pointer;
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(220,38,38,0.4);
    }
    .btn-top-submit:hover { background: #b91c1c; }

    .score-pill {
      display: none;
      background: #16a34a;
      color: #fff;
      border-radius: 8px;
      padding: 5px 9px;
      font-size: 12px;
      font-weight: 900;
      white-space: nowrap;
    }

    /* WORKSPACE: 3 CỘT (Trái nhỏ chọn câu | Giữa hiển thị từng câu | Phải nhỏ hiện câu sai sau nộp) */
    .workspace {
      flex: 1;
      display: flex;
      min-height: 0;
      overflow: hidden;
      position: relative;
    }

    /* CỘT TRÁI NHỎ GỌN */
    .left-rail {
      width: 48px;
      background: #ffffff;
      border-right: 1px solid #cbd5e1;
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
      z-index: 10;
    }
    @media (min-width: 768px) {
      .left-rail { width: 64px; }
    }

    .rail-head {
      font-size: 9px;
      font-weight: 900;
      text-align: center;
      color: #1e40af;
      background: #eff6ff;
      padding: 5px 2px;
      border-bottom: 1px solid #dbeafe;
      line-height: 1.2;
      flex-shrink: 0;
    }

    .rail-list {
      flex: 1;
      overflow-y: auto;
      padding: 5px 4px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      -webkit-overflow-scrolling: touch;
    }
    .rail-list::-webkit-scrollbar { width: 3px; }
    .rail-list::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }

    .q-dot {
      width: 36px;
      min-height: 30px;
      border-radius: 8px;
      border: 1.5px solid #cbd5e1;
      background: #f8fafc;
      color: #475569;
      font-size: 11px;
      font-weight: 800;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 2px 1px;
      line-height: 1;
      transition: all 0.12s;
      position: relative;
      flex-shrink: 0;
    }
    @media (min-width: 768px) {
      .q-dot { width: 46px; min-height: 34px; font-size: 12px; }
    }
    .q-dot .q-sub-tag {
      font-size: 7.5px;
      font-weight: 800;
      opacity: 0.85;
      margin-top: 2px;
    }
    .q-dot.is-partial {
      background: #fef3c7;
      border-color: #f59e0b;
      color: #b45309;
    }
    .q-dot.is-done {
      background: #2563eb;
      border-color: #1d4ed8;
      color: #ffffff;
    }
    .q-dot.is-correct {
      background: #16a34a;
      border-color: #15803d;
      color: #ffffff;
    }
    .q-dot.is-wrong {
      background: #dc2626;
      border-color: #b91c1c;
      color: #ffffff;
    }
    .q-dot.is-current {
      box-shadow: 0 0 0 2.5px #0f172a;
      transform: scale(1.06);
    }

    /* KHUNG GIỮA HIỂN THỊ TỪNG CÂU ĐẦY ĐỦ */
    .center-stage {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
      background: var(--bg);
    }

    .result-strip {
      display: none;
      background: #ffffff;
      border-bottom: 2px solid #16a34a;
      padding: 8px 10px;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-shrink: 0;
      box-shadow: 0 2px 6px rgba(0,0,0,0.05);
    }
    .result-summary-text {
      font-size: 13px;
      font-weight: 900;
      color: #166534;
    }
    .result-summary-text .big-ratio {
      color: #b91c1c;
      font-size: 16px;
      margin: 0 4px;
    }
    .result-actions {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    .res-btn {
      border: none;
      border-radius: 8px;
      padding: 6px 10px;
      font-size: 11px;
      font-weight: 800;
      cursor: pointer;
    }
    .res-btn-retry { background: #1e40af; color: #fff; }
    .res-btn-wrong { background: #ea580c; color: #fff; }

    .question-viewport {
      flex: 1;
      overflow-y: auto;
      padding: 10px;
      -webkit-overflow-scrolling: touch;
      touch-action: pan-y;
    }
    @media (min-width: 768px) {
      .question-viewport { padding: 18px 24px; }
    }

    .question-card {
      background: var(--card);
      max-width: 880px;
      margin: 0 auto;
      padding: 16px 14px;
      border-radius: 10px;
      border-left: 5px solid var(--primary);
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.07);
      font-size: var(--base-font-size);
      line-height: 1.55;
      transition: font-size 0.15s ease;
    }
    @media (min-width: 768px) {
      .question-card { padding: 24px 28px; }
    }

    .part-badge {
      display: inline-block;
      font-size: 0.65em;
      font-weight: 800;
      text-transform: uppercase;
      color: var(--primary);
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      padding: 3px 9px;
      border-radius: 6px;
      margin-bottom: 10px;
      letter-spacing: 0.03em;
    }

    .question-text {
      margin-bottom: 14px;
      word-break: break-word;
    }
    .q-prefix {
      color: #b91c1c;
      font-weight: 800;
    }

    /* MCQ OPTIONS - Phong cách ÔN TẬP GK 1 - ĐỀ 1 -T12.html */
    .options {
      display: grid;
      grid-template-columns: 1fr;
      gap: 10px;
      margin-top: 12px;
    }
    @media (min-width: 680px) {
      .options { grid-template-columns: 1fr 1fr; gap: 12px; }
    }

    .option-label {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 11px 12px;
      border: 2px solid var(--border);
      border-radius: 8px;
      cursor: pointer;
      transition: all 0.15s;
      background: #fff;
      word-break: break-word;
    }
    .option-label:hover { border-color: #94a3b8; }
    .option-label input {
      margin-top: 0.25em;
      transform: scale(1.25);
      cursor: pointer;
      flex-shrink: 0;
    }
    .opt-letter {
      font-weight: 800;
      color: var(--primary);
      flex-shrink: 0;
    }
    .option-label.selected-opt {
      background-color: var(--selected-bg);
      color: var(--selected-text);
      border-color: var(--selected-border);
      font-weight: 600;
    }
    .option-label.selected-opt input { accent-color: var(--primary); }

    .option-label.correct-opt {
      background-color: var(--correct-bg) !important;
      border-color: var(--correct-border) !important;
      color: var(--correct-text) !important;
      font-weight: 700;
    }
    .option-label.wrong-opt {
      background-color: var(--wrong-bg) !important;
      border-color: var(--wrong-border) !important;
      color: var(--wrong-text) !important;
      font-weight: 700;
    }

    /* TRUE / FALSE STATEMENTS */
    .tf-container {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 12px;
    }
    .tf-row {
      padding: 11px 12px;
      border: 2px solid var(--border);
      border-radius: 8px;
      background: #f8fafc;
    }
    .tf-text {
      font-weight: 500;
      margin-bottom: 9px;
      word-break: break-word;
    }
    .tf-actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      align-items: center;
    }
    .tf-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      padding: 7px 14px;
      border: 2px solid var(--border);
      border-radius: 8px;
      background: #fff;
      font-weight: 800;
      font-size: 0.85em;
      transition: all 0.15s;
    }
    .tf-label input { transform: scale(1.2); cursor: pointer; }
    .tf-label.selected-opt {
      background-color: var(--selected-bg);
      color: var(--selected-text);
      border-color: var(--selected-border);
    }
    .tf-row.correct-row { background-color: var(--correct-bg); border-color: var(--correct-border); }
    .tf-row.wrong-row { background-color: var(--wrong-bg); border-color: var(--wrong-border); }
    .tf-label.correct-choice { background-color: var(--correct-border) !important; color: #fff !important; border-color: var(--correct-border) !important; }
    .tf-label.wrong-choice { background-color: var(--wrong-border) !important; color: #fff !important; border-color: var(--wrong-border) !important; }
    .tf-status-tag {
      font-size: 0.72em;
      font-weight: 800;
      margin-left: auto;
    }

    /* NÚT GỢI Ý AI (KHÔNG CÓ LỜI GIẢI HAY KIỂM TRA) */
    .hint-area {
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1px dashed #cbd5e1;
    }
    .btn-hint {
      background: #fffbeb;
      border: 1.5px solid #f59e0b;
      color: #b45309;
      padding: 7px 14px;
      font-size: 0.78em;
      font-weight: 800;
      border-radius: 8px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn-hint:hover { background: #fef3c7; }
    .hint-box {
      display: none;
      margin-top: 10px;
      padding: 12px 14px;
      background-color: #fef3c7;
      border-left: 4px solid #f59e0b;
      border-radius: 6px;
      color: #78350f;
      font-size: 0.86em;
      line-height: 1.55;
    }
    .hint-disclaimer {
      margin-top: 8px;
      padding-top: 6px;
      border-top: 1px dashed rgba(180, 83, 9, 0.35);
      font-size: 0.8em;
      font-style: italic;
      font-weight: 700;
      color: #9a3412;
    }

    /* THANH ĐIỀU HƯỚNG MŨI TÊN DƯỚI CÙNG */
    .nav-footer {
      background: #ffffff;
      border-top: 1px solid #cbd5e1;
      padding: 8px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-shrink: 0;
    }
    .nav-btn {
      background: #eff6ff;
      border: 1.5px solid #bfdbfe;
      color: #1e40af;
      border-radius: 10px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 800;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .nav-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
    .nav-btn:not(:disabled):active { transform: scale(0.96); }
    .nav-center {
      text-align: center;
      font-size: 12px;
      font-weight: 800;
      color: #334155;
      line-height: 1.25;
    }
    .swipe-tip {
      font-size: 10px;
      color: #64748b;
      font-weight: 600;
    }

    /* CỘT PHẢI NHỎ CỐ ĐỊNH HIỆN CÁC CÂU SAI SAU KHI NỘP BÀI */
    .right-wrong-rail {
      display: none;
      width: 52px;
      background: #fff5f5;
      border-left: 2px solid #fca5a5;
      flex-direction: column;
      flex-shrink: 0;
      z-index: 12;
    }
    @media (min-width: 768px) {
      .right-wrong-rail { width: 68px; }
    }
    .right-wrong-rail.visible {
      display: flex;
    }
    .wrong-rail-head {
      font-size: 9px;
      font-weight: 900;
      text-align: center;
      color: #ffffff;
      background: #dc2626;
      padding: 5px 2px;
      line-height: 1.2;
      flex-shrink: 0;
    }
    .wrong-rail-head.all-right {
      background: #16a34a;
    }
    .btn-next-wrong {
      background: #991b1b;
      color: #fff;
      border: none;
      padding: 6px 2px;
      font-size: 9px;
      font-weight: 900;
      cursor: pointer;
      text-align: center;
      flex-shrink: 0;
      border-bottom: 1px solid #fecaca;
    }
    .btn-next-wrong:hover { background: #7f1d1d; }
    .wrong-dot {
      width: 38px;
      min-height: 30px;
      border-radius: 8px;
      border: 1.5px solid #dc2626;
      background: #fee2e2;
      color: #991b1b;
      font-size: 11px;
      font-weight: 900;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    @media (min-width: 768px) {
      .wrong-dot { width: 48px; min-height: 34px; font-size: 12px; }
    }
    .wrong-dot.is-current {
      background: #dc2626;
      color: #fff;
      box-shadow: 0 0 0 2px #0f172a;
      transform: scale(1.06);
    }

    @media (max-height: 480px) {
      .top-bar { padding: 4px 8px; }
      .nav-footer { padding: 5px 8px; }
      .nav-btn { padding: 5px 10px; font-size: 12px; }
      .swipe-tip { display: none; }
      .question-viewport { padding: 6px 10px; }
      .question-card { padding: 12px 14px; }
    }
  </style>
</head>
<body>
<div class="app-shell">
  <header class="top-bar">
    <div class="top-left">
      <button type="button" class="btn-back" id="btn-exit" onclick="exitLesson()">← Thoát</button>
      <div class="title-wrap">
        <div class="lesson-title" id="hdr-title"></div>
        <div class="lesson-sub" id="hdr-sub"></div>
      </div>
    </div>
    <div class="top-controls">
      <div class="font-ctrl" title="Chỉnh cỡ chữ từ 10pt đến 28pt">
        <button type="button" class="font-btn" onclick="changeFontSize(-1)">A-</button>
        <span class="font-size-tag" id="font-size-label">16pt</span>
        <button type="button" class="font-btn" onclick="changeFontSize(1)">A+</button>
      </div>
      <span class="score-pill" id="top-score-pill">0/0</span>
      <button type="button" class="btn-top-submit" id="btn-submit" onclick="submitExam()">Nộp bài</button>
    </div>
  </header>

  <div class="workspace">
    <!-- CỘT TRÁI NHỎ CHỌN & KIỂM SOÁT CÂU -->
    <aside class="left-rail" aria-label="Danh sách câu hỏi">
      <div class="rail-head" id="left-rail-head">CÂU<br>0/0</div>
      <div class="rail-list" id="left-rail-list"></div>
    </aside>

    <!-- KHUNG CHÍNH HIỂN THỊ TỪNG CÂU -->
    <main class="center-stage">
      <div class="result-strip" id="result-strip">
        <div class="result-summary-text" id="result-summary-text"></div>
        <div class="result-actions">
          <button type="button" class="res-btn res-btn-wrong" id="btn-retry-wrong" onclick="retryWrongOnly()">🎯 Ôn câu sai</button>
          <button type="button" class="res-btn res-btn-retry" onclick="retryAll()">🔄 Làm lại</button>
        </div>
      </div>

      <div class="question-viewport" id="question-viewport">
        <div class="question-card" id="question-card"></div>
      </div>

      <footer class="nav-footer">
        <button type="button" class="nav-btn" id="btn-prev" onclick="prevQuestion()">◀ Trước</button>
        <div class="nav-center">
          <div id="nav-counter">Câu 1 / 1</div>
          <div class="swipe-tip">Vuốt trái / phải để chuyển câu</div>
        </div>
        <button type="button" class="nav-btn" id="btn-next" onclick="nextQuestion()">Sau ▶</button>
      </footer>
    </main>

    <!-- CỘT PHẢI NHỎ LUÔN HIỂN THỊ CÁC CÂU SAI SAU KHI NỘP BÀI -->
    <aside class="right-wrong-rail" id="right-wrong-rail" aria-label="Danh sách câu sai">
      <div class="wrong-rail-head" id="wrong-rail-head">SAI<br>(0)</div>
      <button type="button" class="btn-next-wrong" id="btn-next-wrong" onclick="jumpNextWrong()" title="Nhảy tới câu sai tiếp theo">Sai tiếp ⏭</button>
      <div class="rail-list" id="wrong-rail-list"></div>
    </aside>
  </div>
</div>

<script>
  const LESSON_DATA = ${jsonData};
  const LETTERS = ['A', 'B', 'C', 'D'];
  const STMT_LETTERS = ['a', 'b', 'c', 'd'];

  let currentFontPt = parseInt(localStorage.getItem('onluyen_font_pt') || '16', 10);
  if (isNaN(currentFontPt) || currentFontPt < 10 || currentFontPt > 28) currentFontPt = 16;

  let activeQuestions = [];
  let userAnswers = {};
  let currentIndex = 0;
  let submitted = false;
  let wrongIndices = [];
  let evalResults = [];

  function applyFontSize() {
    document.documentElement.style.setProperty('--base-font-size', currentFontPt + 'pt');
    document.getElementById('font-size-label').textContent = currentFontPt + 'pt';
    try { localStorage.setItem('onluyen_font_pt', String(currentFontPt)); } catch (e) {}
  }

  function changeFontSize(delta) {
    currentFontPt = Math.min(28, Math.max(10, currentFontPt + delta));
    applyFontSize();
  }

  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function prepareQuestions(sourceList, shouldShuffle) {
    const mcqs = [];
    const tfs = [];
    (sourceList || []).forEach((q, idx) => {
      const copy = JSON.parse(JSON.stringify(q));
      copy._uid = 'q_' + idx + '_' + Math.random().toString(36).slice(2, 6);
      if (copy.type === 'tf') {
        tfs.push(copy);
      } else {
        copy.type = 'mcq';
        if (shouldShuffle && Array.isArray(copy.options) && copy.options.length === 4 && typeof copy.answer === 'number') {
          const tagged = copy.options.map((text, i) => ({ text, isAns: i === copy.answer }));
          const mixed = shuffleArray(tagged);
          copy.options = mixed.map(x => x.text);
          copy.answer = mixed.findIndex(x => x.isAns);
        }
        mcqs.push(copy);
      }
    });
    const list1 = shouldShuffle ? shuffleArray(mcqs) : mcqs;
    const list2 = shouldShuffle ? shuffleArray(tfs) : tfs;
    return [...list1, ...list2];
  }

  function isQuestionAnswered(q, idx) {
    const ans = userAnswers[idx];
    if (q.type === 'tf') {
      if (!ans || typeof ans !== 'object') return false;
      const count = [0, 1, 2, 3].filter(k => ans[k] === true || ans[k] === false).length;
      return count === 4;
    }
    return typeof ans === 'number' && ans >= 0 && ans <= 3;
  }

  function getTfSelectedCount(idx) {
    const ans = userAnswers[idx];
    if (!ans || typeof ans !== 'object') return 0;
    return [0, 1, 2, 3].filter(k => ans[k] === true || ans[k] === false).length;
  }

  function renderLeftRail() {
    const listEl = document.getElementById('left-rail-list');
    const headEl = document.getElementById('left-rail-head');
    let doneCount = 0;

    listEl.innerHTML = '';
    activeQuestions.forEach((q, idx) => {
      const done = isQuestionAnswered(q, idx);
      if (done) doneCount++;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q-dot';

      if (submitted) {
        const ev = evalResults[idx];
        btn.classList.add(ev && ev.isCorrect ? 'is-correct' : 'is-wrong');
      } else {
        if (done) {
          btn.classList.add('is-done');
        } else if (q.type === 'tf' && getTfSelectedCount(idx) > 0) {
          btn.classList.add('is-partial');
        }
      }

      if (idx === currentIndex) btn.classList.add('is-current');

      let subTag = '';
      if (q.type === 'tf') {
        const c = getTfSelectedCount(idx);
        subTag = submitted ? 'Đ/S' : (c > 0 && c < 4 ? (c + '/4') : 'Đ/S');
      }
      btn.innerHTML = '<span>' + (idx + 1) + '</span>' + (subTag ? '<span class="q-sub-tag">' + subTag + '</span>' : '');
      btn.onclick = () => goToQuestion(idx);
      listEl.appendChild(btn);
    });

    headEl.innerHTML = 'CÂU<br>' + doneCount + '/' + activeQuestions.length;

    const curBtn = listEl.children[currentIndex];
    if (curBtn) curBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function renderRightWrongRail() {
    const rail = document.getElementById('right-wrong-rail');
    const head = document.getElementById('wrong-rail-head');
    const list = document.getElementById('wrong-rail-list');
    const nextBtn = document.getElementById('btn-next-wrong');

    if (!submitted) {
      rail.classList.remove('visible');
      return;
    }

    rail.classList.add('visible');
    list.innerHTML = '';

    if (wrongIndices.length === 0) {
      head.className = 'wrong-rail-head all-right';
      head.innerHTML = '✓<br>100%';
      nextBtn.style.display = 'none';
      const okDiv = document.createElement('div');
      okDiv.style.cssText = 'font-size:10px;font-weight:800;color:#15803d;text-align:center;padding:8px 2px;';
      okDiv.textContent = 'Đúng hết!';
      list.appendChild(okDiv);
      return;
    }

    head.className = 'wrong-rail-head';
    head.innerHTML = 'SAI<br>(' + wrongIndices.length + ')';
    nextBtn.style.display = 'block';

    wrongIndices.forEach(qIdx => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'wrong-dot' + (qIdx === currentIndex ? ' is-current' : '');
      b.textContent = String(qIdx + 1);
      b.title = 'Nhảy tới Câu ' + (qIdx + 1) + ' bị sai';
      b.onclick = () => goToQuestion(qIdx);
      list.appendChild(b);
    });

    const curWrong = list.querySelector('.wrong-dot.is-current');
    if (curWrong) curWrong.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function jumpNextWrong() {
    if (!submitted || wrongIndices.length === 0) return;
    const nextIdx = wrongIndices.find(idx => idx > currentIndex);
    const target = nextIdx !== undefined ? nextIdx : wrongIndices[0];
    goToQuestion(target);
  }

  function renderCurrentQuestion() {
    const card = document.getElementById('question-card');
    const total = activeQuestions.length;

    if (total === 0) {
      card.innerHTML = '<div style="text-align:center;padding:30px;color:#64748b;font-weight:700;">Chưa có câu hỏi nào trong bài này.</div>';
      return;
    }

    const q = activeQuestions[currentIndex];
    const ans = userAnswers[currentIndex];
    const partText = q.type === 'tf'
      ? 'PHẦN II. Trắc nghiệm Đúng / Sai (chọn đủ 4 ý)'
      : 'PHẦN I. Trắc nghiệm nhiều phương án lựa chọn';

    let html = '<div class="part-badge">' + partText + '</div>';
    html += '<div class="question-text"><span class="q-prefix">Câu ' + (currentIndex + 1) + ':</span> ' + formatRichText(q.question) + '</div>';

    if (q.type === 'mcq') {
      html += '<div class="options">';
      (q.options || []).forEach((optText, optIdx) => {
        const checked = ans === optIdx;
        let cls = 'option-label';
        if (!submitted && checked) cls += ' selected-opt';
        if (submitted) {
          if (optIdx === q.answer) cls += ' correct-opt';
          else if (checked && optIdx !== q.answer) cls += ' wrong-opt';
        }
        const disabledAttr = submitted ? 'disabled' : '';
        const checkedAttr = checked ? 'checked' : '';
        html += '<label class="' + cls + '" onclick="event.preventDefault(); selectMcq(' + optIdx + ')">'
          + '<input type="radio" name="mcq_' + currentIndex + '" value="' + optIdx + '" ' + checkedAttr + ' ' + disabledAttr + '>'
          + '<span class="opt-letter">' + LETTERS[optIdx] + '.</span>'
          + '<span>' + formatRichText(optText) + '</span>'
          + '</label>';
      });
      html += '</div>';
    } else {
      html += '<div class="tf-container">';
      (q.statements || []).forEach((stmt, sIdx) => {
        const chosen = (ans && typeof ans === 'object') ? ans[sIdx] : undefined;
        let rowCls = 'tf-row';
        let trueCls = 'tf-label';
        let falseCls = 'tf-label';
        let statusHtml = '';

        if (!submitted) {
          if (chosen === true) trueCls += ' selected-opt';
          if (chosen === false) falseCls += ' selected-opt';
        } else {
          const isSubRight = (chosen === stmt.answer) && (stmt.answer === true || stmt.answer === false);
          rowCls += isSubRight ? ' correct-row' : ' wrong-row';
          if (stmt.answer === true) trueCls += ' correct-choice';
          if (stmt.answer === false) falseCls += ' correct-choice';
          if (chosen === true && stmt.answer !== true) trueCls += ' wrong-choice';
          if (chosen === false && stmt.answer !== false) falseCls += ' wrong-choice';
          statusHtml = isSubRight
            ? '<span class="tf-status-tag" style="color:#166534;">✓ Đúng</span>'
            : '<span class="tf-status-tag" style="color:#991b1b;">✗ Sai (Đ/A: ' + (stmt.answer === true ? 'Đúng' : (stmt.answer === false ? 'Sai' : 'Chưa có')) + ')</span>';
        }

        const dis = submitted ? 'disabled' : '';
        html += '<div class="' + rowCls + '">'
          + '<div class="tf-text"><strong>' + STMT_LETTERS[sIdx] + ')</strong> ' + formatRichText(stmt.text) + '</div>'
          + '<div class="tf-actions">'
          + '<label class="' + trueCls + '" onclick="event.preventDefault(); selectTf(' + sIdx + ', true)">'
          + '<input type="radio" name="tf_' + currentIndex + '_' + sIdx + '" ' + (chosen === true ? 'checked' : '') + ' ' + dis + '> Đúng</label>'
          + '<label class="' + falseCls + '" onclick="event.preventDefault(); selectTf(' + sIdx + ', false)">'
          + '<input type="radio" name="tf_' + currentIndex + '_' + sIdx + '" ' + (chosen === false ? 'checked' : '') + ' ' + dis + '> Sai</label>'
          + statusHtml
          + '</div></div>';
      });
      html += '</div>';
    }

    const hintText = (q.hint && q.hint.trim()) ? formatRichText(q.hint) : 'Hãy nhớ lại kiến thức trọng tâm trong sách giáo khoa và các từ khóa chính trong câu hỏi.';
    html += '<div class="hint-area">'
      + '<button type="button" class="btn-hint" onclick="toggleHint()">💡 Gợi ý</button>'
      + '<div class="hint-box" id="cur-hint-box">'
      + '<strong>Gợi ý ôn bài:</strong><br>' + hintText
      + '<div class="hint-disclaimer">⚠️ Gợi ý do AI tạo ra có thể mắc sai sót, cần kiểm tra lại.</div>'
      + '</div></div>';

    card.innerHTML = html;

    document.getElementById('nav-counter').textContent = 'Câu ' + (currentIndex + 1) + ' / ' + total;
    document.getElementById('btn-prev').disabled = currentIndex === 0;
    document.getElementById('btn-next').disabled = currentIndex === total - 1;
    document.getElementById('question-viewport').scrollTop = 0;

    renderLeftRail();
    renderRightWrongRail();

    if (window.MathJax && typeof window.MathJax.typesetPromise === 'function') {
      window.MathJax.typesetPromise([card]).catch(() => {});
    }
  }

  function formatRichText(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>');
  }

  function toggleHint() {
    const box = document.getElementById('cur-hint-box');
    if (!box) return;
    box.style.display = box.style.display === 'block' ? 'none' : 'block';
  }

  function selectMcq(optIdx) {
    if (submitted) return;
    userAnswers[currentIndex] = optIdx;
    renderCurrentQuestion();
  }

  function selectTf(stmtIdx, val) {
    if (submitted) return;
    if (!userAnswers[currentIndex] || typeof userAnswers[currentIndex] !== 'object') {
      userAnswers[currentIndex] = {};
    }
    userAnswers[currentIndex][stmtIdx] = val;
    renderCurrentQuestion();
  }

  function goToQuestion(idx) {
    if (idx < 0 || idx >= activeQuestions.length) return;
    currentIndex = idx;
    renderCurrentQuestion();
  }

  function prevQuestion() {
    if (currentIndex > 0) goToQuestion(currentIndex - 1);
  }

  function nextQuestion() {
    if (currentIndex < activeQuestions.length - 1) goToQuestion(currentIndex + 1);
  }

  function submitExam() {
    if (submitted) return;
    const total = activeQuestions.length;
    let answeredCount = 0;
    activeQuestions.forEach((q, idx) => { if (isQuestionAnswered(q, idx)) answeredCount++; });

    if (answeredCount < total) {
      const ok = confirm('Em mới hoàn thành ' + answeredCount + '/' + total + ' câu (câu Đúng/Sai phải chọn đủ 4 ý). Em có chắc chắn muốn nộp bài ngay không?');
      if (!ok) return;
    }

    submitted = true;
    wrongIndices = [];
    evalResults = [];
    let correctCount = 0;

    activeQuestions.forEach((q, idx) => {
      const ans = userAnswers[idx];
      let isCorrect = false;

      if (q.type === 'mcq') {
        isCorrect = (typeof ans === 'number' && ans === q.answer);
      } else {
        let subRight = 0;
        (q.statements || []).forEach((s, sIdx) => {
          if (ans && ans[sIdx] === s.answer && (s.answer === true || s.answer === false)) {
            subRight++;
          }
        });
        isCorrect = (subRight === 4);
      }

      evalResults.push({ isCorrect });
      if (isCorrect) correctCount++;
      else wrongIndices.push(idx);
    });

    try {
      const key = 'onluyen_local_history_v1';
      const hist = JSON.parse(localStorage.getItem(key) || '{}');
      hist[LESSON_DATA.id] = {
        correct: correctCount,
        total: total,
        wrongCount: wrongIndices.length,
        time: Date.now()
      };
      localStorage.setItem(key, JSON.stringify(hist));
    } catch (e) {}

    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'ONLUYEN_LOCAL_RESULT',
          lessonId: LESSON_DATA.id,
          correct: correctCount,
          total: total
        }, '*');
      }
    } catch (e) {}

    document.getElementById('btn-submit').style.display = 'none';
    const pill = document.getElementById('top-score-pill');
    pill.textContent = 'Đúng ' + correctCount + '/' + total;
    pill.style.display = 'inline-block';

    const strip = document.getElementById('result-strip');
    strip.style.display = 'flex';
    document.getElementById('result-summary-text').innerHTML =
      'Số câu đúng: <span class="big-ratio">' + correctCount + '/' + total + '</span>'
      + (wrongIndices.length > 0 ? ' • Sai ' + wrongIndices.length + ' câu (bấm cột bên phải để xem)' : ' • Xuất sắc! Thuộc 100%!');

    document.getElementById('btn-retry-wrong').style.display = wrongIndices.length > 0 ? 'inline-block' : 'none';

    if (wrongIndices.length > 0) {
      currentIndex = wrongIndices[0];
    }
    renderCurrentQuestion();
  }

  function resetSession(questionList, shouldShuffle) {
    activeQuestions = prepareQuestions(questionList, shouldShuffle);
    userAnswers = {};
    currentIndex = 0;
    submitted = false;
    wrongIndices = [];
    evalResults = [];

    document.getElementById('btn-submit').style.display = 'inline-block';
    document.getElementById('top-score-pill').style.display = 'none';
    document.getElementById('result-strip').style.display = 'none';
    document.getElementById('right-wrong-rail').classList.remove('visible');
    renderCurrentQuestion();
  }

  function retryAll() {
    resetSession(LESSON_DATA.questions, true);
  }

  function retryWrongOnly() {
    if (wrongIndices.length === 0) return;
    const onlyWrong = wrongIndices.map(i => activeQuestions[i]);
    resetSession(onlyWrong, true);
  }

  function exitLesson() {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'ONLUYEN_CLOSE_LESSON' }, '*');
    } else {
      window.close();
    }
  }

  // Hỗ trợ vuốt cảm ứng trái / phải trên điện thoại để chuyển câu
  let touchStartX = 0, touchStartY = 0;
  const vp = document.getElementById('question-viewport');
  vp.addEventListener('touchstart', function (e) {
    if (!e.touches || e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  vp.addEventListener('touchend', function (e) {
    if (!e.changedTouches || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) nextQuestion();
      else prevQuestion();
    }
  }, { passive: true });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') nextQuestion();
    else if (e.key === 'ArrowLeft') prevQuestion();
  });

  window.onload = function () {
    document.getElementById('hdr-title').textContent = LESSON_DATA.title;
    document.getElementById('hdr-sub').textContent = LESSON_DATA.gradeLabel + ' • ' + LESSON_DATA.subject;
    if (window.parent === window) {
      document.getElementById('btn-exit').style.display = 'none';
    }
    applyFontSize();
    resetSession(LESSON_DATA.questions, false);
  };
<\/script>
</body>
</html>`;
  }

  function downloadLessonHtml(lessonMeta, questions) {
    const html = buildLessonHtml(lessonMeta, questions);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = String(lessonMeta?.title || 'Bai_On_Tap')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim();
    a.href = url;
    a.download = safeName + '.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  global.QuizTemplateEngine = {
    buildLessonHtml,
    downloadLessonHtml
  };
})(window);
