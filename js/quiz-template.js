// Bộ sinh file HTML bài luyện tập độc lập v12:
// - Thay MathJax chậm bằng KaTeX 0.16.11 siêu tốc (< 5ms, không nháy dấu $, hiển thị công thức chuẩn 100%)
// - Xáo trộn mỗi lần mở đề: xáo câu & xáo đáp án trong Phần I, xáo câu & xáo ý trong Phần II, xáo câu trong Phần III — GIỮ NGUYÊN THỨ TỰ CÁC PHẦN I -> II -> III
// - Quy tắc gợi ý & lời giải: Phần I & II chỉ hiện Gợi ý; Phần III hiện Gợi ý + Lời giải ngắn gọn (chỉ hiện sau khi bấm Nộp bài)
// - Hỗ trợ phóng to hình minh họa / SVG vector siêu nét & tải hình vẽ lại chuẩn 500 DPI PNG thực thụ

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

  // mode: 'practice' (mặc định: xáo đề làm mới) | 'resume' (tiếp tục bài làm dở) | 'review' (xem lại bài đã nộp)
  function buildLessonHtml(lessonMeta, questions, options) {
    const opts = options || {};
    const title = lessonMeta?.title || 'BÀI LUYỆN TẬP';
    const subject = lessonMeta?.subject || 'Ôn tập';
    const gradeLabel = lessonMeta?.grade === 'khoi_10' ? 'KHỐI 10' : (lessonMeta?.grade === 'khoi_11' ? 'KHỐI 11' : 'KHỐI 12');
    const lessonId = lessonMeta?.id || 'local_lesson';

    const initMode = opts.mode === 'review' ? 'review' : (opts.mode === 'resume' ? 'resume' : 'practice');

    const payload = {
      id: lessonId,
      title: title,
      subject: subject,
      gradeLabel: gradeLabel,
      initialMode: initMode,
      initialReviewIndex: Number(opts.reviewIndex) === 1 ? 1 : 0,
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
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" onload="window.__onKatexReady && window.__onKatexReady()"><\/script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" onload="window.__onKatexReady && window.__onKatexReady()"><\/script>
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
      --selected-bg: #dbeafe;
      --selected-border: #1d4ed8;
      --selected-text: #1e3a8a;
      --base-font-size: 12pt;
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

    .top-left { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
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
    .title-wrap { min-width: 0; flex: 1; }
    .lesson-title { font-size: 13px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; }
    .lesson-sub { font-size: 10px; color: #99f6e4; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .top-controls { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
    .font-ctrl {
      display: inline-flex; align-items: center;
      background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.22);
      border-radius: 8px; overflow: hidden;
    }
    .font-btn { background: transparent; border: none; color: #fff; font-weight: 900; font-size: 12px; padding: 5px 7px; cursor: pointer; }
    .font-btn:hover { background: rgba(255,255,255,0.2); }
    .font-size-tag { font-size: 10px; font-weight: 800; color: #fde68a; padding: 0 2px; min-width: 28px; text-align: center; }

    .btn-top-submit {
      background: #dc2626; color: #fff; border: none; border-radius: 8px;
      padding: 6px 11px; font-size: 11px; font-weight: 900; text-transform: uppercase;
      cursor: pointer; white-space: nowrap; box-shadow: 0 2px 6px rgba(220,38,38,0.4);
    }
    .btn-top-submit:hover { background: #b91c1c; }
    .score-pill {
      display: none; background: #16a34a; color: #fff; border-radius: 8px;
      padding: 5px 9px; font-size: 12px; font-weight: 900; white-space: nowrap;
    }

    /* WORKSPACE */
    .workspace { flex: 1; display: flex; min-height: 0; overflow: hidden; position: relative; }

    /* CỘT TRÁI NHỎ GỌN PHÂN NHÓM PHẦN I / PHẦN II / PHẦN III */
    .left-rail {
      width: 50px; background: #ffffff; border-right: 1px solid #cbd5e1;
      display: flex; flex-direction: column; flex-shrink: 0; z-index: 10;
    }
    @media (min-width: 768px) { .left-rail { width: 66px; } }

    .rail-head {
      font-size: 9px; font-weight: 900; text-align: center; color: #1e40af;
      background: #eff6ff; padding: 5px 2px; border-bottom: 1px solid #dbeafe;
      line-height: 1.2; flex-shrink: 0;
    }
    .rail-list {
      flex: 1; overflow-y: auto; padding: 5px 4px;
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      -webkit-overflow-scrolling: touch;
    }
    .rail-list::-webkit-scrollbar { width: 3px; }
    .rail-list::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }

    .rail-part-sep {
      width: 100%; font-size: 8px; font-weight: 900; text-align: center;
      text-transform: uppercase; padding: 3px 2px; border-radius: 5px;
      margin-top: 3px; margin-bottom: 1px; flex-shrink: 0; letter-spacing: 0.02em;
    }
    .rail-part-sep.p1 { background: #dbeafe; color: #1e3a8a; }
    .rail-part-sep.p2 { background: #ffedd5; color: #9a3412; }
    .rail-part-sep.p3 { background: #f3e8ff; color: #6b21a8; }

    .q-dot {
      width: 38px; min-height: 29px; border-radius: 8px;
      border: 1.5px solid #cbd5e1; background: #f8fafc; color: #475569;
      font-size: 11px; font-weight: 800; display: flex; flex-direction: column;
      align-items: center; justify-content: center; cursor: pointer;
      padding: 2px 1px; line-height: 1; transition: all 0.12s; flex-shrink: 0;
    }
    @media (min-width: 768px) { .q-dot { width: 48px; min-height: 33px; font-size: 12px; } }
    .q-dot .q-sub-tag { font-size: 7.5px; font-weight: 800; opacity: 0.85; margin-top: 2px; }
    .q-dot.is-partial { background: #fef3c7; border-color: #f59e0b; color: #b45309; }
    .q-dot.is-done { background: #1d4ed8; border-color: #1e3a8a; color: #ffffff; }
    .q-dot.is-correct { background: #16a34a; border-color: #15803d; color: #ffffff; }
    .q-dot.is-wrong { background: #dc2626; border-color: #b91c1c; color: #ffffff; }
    .q-dot.is-selfcheck { background: #1d4ed8; border-color: #1e3a8a; color: #ffffff; }
    .q-dot.is-current { box-shadow: 0 0 0 2.5px #0f172a; transform: scale(1.06); }

    /* KHUNG GIỮA */
    .center-stage {
      flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0;
      overflow: hidden; background: var(--bg);
    }

    .part-banner {
      background: #eff6ff;
      border-bottom: 2px solid #1e40af;
      color: #1e3a8a;
      padding: 5px 10px;
      font-size: 11.5px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.015em;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-shrink: 0;
      line-height: 1.25;
    }
    .part-banner.part-2 { background: #fff7ed; border-bottom-color: #c2410c; color: #9a3412; }
    .part-banner.part-3 { background: #faf5ff; border-bottom-color: #7e22ce; color: #6b21a8; }
    .part-banner-count { font-size: 10.5px; font-weight: 800; opacity: 0.9; white-space: nowrap; }

    /* THANH KẾT QUẢ */
    .result-strip {
      display: none; background: #ffffff; border-bottom: 2px solid #16a34a;
      padding: 6px 10px; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 6px; flex-shrink: 0; box-shadow: 0 2px 6px rgba(0,0,0,0.05);
    }
    .result-summary-text { font-size: 12.5px; font-weight: 900; color: #166534; }
    .result-summary-text .big-ratio { color: #b91c1c; font-size: 15px; margin: 0 3px; }
    .result-actions { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
    .res-btn { border: none; border-radius: 7px; padding: 5px 9px; font-size: 11px; font-weight: 800; cursor: pointer; }
    .res-btn-retry { background: #1e40af; color: #fff; }
    .res-btn-wrong { background: #ea580c; color: #fff; }
    .res-btn-tab { background: #e2e8f0; color: #334155; border: 1px solid #cbd5e1; }
    .res-btn-tab.active { background: #0f766e; color: #fff; border-color: #0f766e; }

    .question-viewport {
      flex: 1; overflow-y: auto; padding: 7px 8px 10px;
      -webkit-overflow-scrolling: touch; touch-action: pan-y;
    }
    @media (min-width: 768px) { .question-viewport { padding: 12px 20px; } }

    .question-card {
      background: var(--card); max-width: 880px; margin: 0 auto;
      padding: 12px 12px; border-radius: 10px; border-left: 4px solid var(--primary);
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.07);
      font-size: var(--base-font-size);
      line-height: 1.38;
      transition: font-size 0.15s ease;
    }
    .question-card.is-part-2 { border-left-color: #c2410c; }
    .question-card.is-part-3 { border-left-color: #7e22ce; }

    /* KaTeX siêu nét & chống tràn màn hình điện thoại */
    .katex { font-size: 1.06em !important; }
    .katex-display { overflow-x: auto; overflow-y: hidden; padding: 4px 0; max-width: 100%; }

    /* SHORT ANSWER (PHẦN III) */
    .short-box { margin-top: 9px; display: flex; flex-direction: column; gap: 6px; }
    .short-label { font-size: 0.8em; font-weight: 800; color: #6b21a8; }
    .short-input {
      width: 100%; max-width: 400px; padding: 9px 12px;
      border: 1.5px solid #cbd5e1; border-radius: 8px;
      font-size: 0.95em; font-weight: 700; color: #0f172a; background: #fff; outline: none; font-family: inherit;
    }
    .short-textarea {
      width: 100%; padding: 9px 12px; border: 1.5px solid #cbd5e1; border-radius: 8px;
      font-size: 0.95em; font-weight: 600; color: #0f172a; background: #fff; outline: none;
      resize: vertical; font-family: inherit; line-height: 1.42;
    }
    .short-input:focus, .short-textarea:focus { border-color: #7e22ce; background: #faf5ff; }
    .short-input.correct-short { background: var(--correct-bg); border-color: var(--correct-border); color: var(--correct-text); }
    .short-input.wrong-short { background: var(--wrong-bg); border-color: var(--wrong-border); color: var(--wrong-text); }
    .short-textarea.selfcheck-short { background: #eff6ff; border-color: #1d4ed8; color: #1e3a8a; }
    .short-key-tag { font-size: 0.84em; font-weight: 800; padding: 6px 10px; border-radius: 8px; display: inline-block; width: fit-content; }
    .short-key-tag.ok { background: var(--correct-bg); color: var(--correct-text); }
    .short-key-tag.bad { background: var(--wrong-bg); color: var(--wrong-text); }
    .short-key-tag.info { background: #dbeafe; color: #1e3a8a; }
    @media (min-width: 768px) { .question-card { padding: 18px 24px; } }

    .question-text { margin-bottom: 9px; line-height: 1.38; word-break: normal; overflow-wrap: break-word; }
    .q-prefix { color: #b91c1c; font-weight: 800; }

    /* MCQ OPTIONS — Bỏ vòng tròn radio, thu hẹp khoảng cách giữa các ô để gọn trong khung hình */
    .options { display: grid; grid-template-columns: 1fr; gap: 6px; margin-top: 8px; }
    @media (min-width: 680px) { .options:not(.options-1col) { grid-template-columns: 1fr 1fr; gap: 8px; } }
    .options.options-1col { grid-template-columns: 1fr !important; }

    .option-label {
      display: flex; align-items: flex-start; gap: 7px; padding: 7px 10px;
      border: 1.5px solid var(--border); border-radius: 8px; cursor: pointer;
      transition: all 0.14s; background: #fff; user-select: none;
      word-break: normal; overflow-wrap: break-word; line-height: 1.35;
    }
    .option-label:hover { border-color: #94a3b8; }
    .option-label input { display: none; }
    .opt-letter { font-weight: 800; color: var(--primary); flex-shrink: 0; }
    .option-label.selected-opt { background-color: var(--selected-bg); color: var(--selected-text); border-color: var(--selected-border); font-weight: 600; }
    .option-label.correct-opt { background-color: var(--correct-bg) !important; border-color: var(--correct-border) !important; color: var(--correct-text) !important; font-weight: 700; }
    .option-label.wrong-opt { background-color: var(--wrong-bg) !important; border-color: var(--wrong-border) !important; color: var(--wrong-text) !important; font-weight: 700; }

    /* TRUE / FALSE STATEMENTS — Thu hẹp khoảng cách & thu nhỏ nút Đúng/Sai còn ~0.7 lần */
    .tf-container { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
    .tf-row { padding: 7px 10px; border: 1.5px solid var(--border); border-radius: 8px; background: #f8fafc; }
    .tf-text { font-weight: 500; margin-bottom: 5px; word-break: normal; overflow-wrap: break-word; line-height: 1.36; }
    .tf-actions { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; }
    .tf-label {
      display: inline-flex; align-items: center; gap: 4px; cursor: pointer;
      padding: 4px 9px; border: 1.5px solid var(--border); border-radius: 6px;
      background: #fff; font-weight: 800; font-size: 0.7em; transition: all 0.14s; user-select: none;
    }
    .tf-label input { transform: scale(0.82); cursor: pointer; margin: 0; }
    .tf-label.selected-opt { background-color: var(--selected-bg); color: var(--selected-text); border-color: var(--selected-border); }
    .tf-row.correct-row { background-color: var(--correct-bg); border-color: var(--correct-border); }
    .tf-row.wrong-row { background-color: var(--wrong-bg); border-color: var(--wrong-border); }
    .tf-label.correct-choice { background-color: var(--correct-border) !important; color: #fff !important; border-color: var(--correct-border) !important; }
    .tf-label.wrong-choice { background-color: var(--wrong-border) !important; color: #fff !important; border-color: var(--wrong-border) !important; }
    .tf-status-tag { font-size: 0.72em; font-weight: 800; margin-left: auto; }

    /* KHUNG HÌNH VẼ SVG / ẢNH GỐC CHUẨN 500 DPI + PHÓNG TO */
    .diagram-box {
      margin: 10px auto 14px;
      padding: 10px;
      background: #ffffff;
      border: 1.5px solid #e2e8f0;
      border-radius: 10px;
      text-align: center;
      overflow-x: auto;
      position: relative;
    }
    .diagram-box svg,
    .diagram-box img {
      max-width: 100%;
      width: auto;
      height: auto;
      max-height: 320px;
      display: inline-block;
      margin: 0 auto;
      border-radius: 6px;
      cursor: zoom-in;
    }
    .diagram-tools {
      margin-top: 6px;
      display: flex;
      justify-content: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .diag-btn {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      color: #334155;
      border-radius: 6px;
      padding: 3px 9px;
      font-size: 11px;
      font-weight: 800;
      cursor: pointer;
    }
    .diag-btn:hover { background: #e0f2fe; border-color: #0284c7; color: #0369a1; }

    /* LIGHTBOX PHÓNG TO HÌNH */
    .img-lightbox {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.88);
      z-index: 999;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .img-lightbox.open { display: flex; }
    .lightbox-inner {
      background: #fff;
      border-radius: 14px;
      padding: 14px;
      max-width: 96vw;
      max-height: 92vh;
      overflow: auto;
      text-align: center;
      position: relative;
    }
    .lightbox-inner img, .lightbox-inner svg {
      max-width: 100%;
      max-height: 80vh;
      width: auto;
      height: auto;
      display: block;
      margin: 0 auto;
    }
    .lightbox-close {
      margin-top: 10px;
      background: #dc2626;
      color: #fff;
      border: none;
      border-radius: 8px;
      padding: 6px 16px;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
    }

    /* GỢI Ý & LỜI GIẢI NGẮN GỌN PHẦN III */
    .hint-area { margin-top: 14px; padding-top: 12px; border-top: 1px dashed #cbd5e1; }
    .aid-btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .btn-hint {
      background: #fffbeb; border: 1.5px solid #f59e0b; color: #b45309;
      padding: 6px 13px; font-size: 0.78em; font-weight: 800; border-radius: 8px;
      cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
    }
    .btn-hint:hover { background: #fef3c7; }
    .btn-solution {
      background: #ecfdf5; border: 1.5px solid #059669; color: #065f46;
      padding: 6px 13px; font-size: 0.78em; font-weight: 800; border-radius: 8px;
      cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
    }
    .btn-solution:hover { background: #d1fae5; }
    .hint-box {
      display: none; margin-top: 9px; padding: 11px 13px;
      background-color: #fef3c7; border-left: 4px solid #f59e0b; border-radius: 6px;
      color: #78350f; font-size: 0.88em; line-height: 1.5;
    }
    .solution-box {
      display: block; margin-top: 9px; padding: 10px 12px;
      background-color: #f0fdf4; border: 1.5px solid #86efac; border-left: 4px solid #16a34a;
      border-radius: 8px; color: #14532d; font-size: 0.86em; line-height: 1.48;
      word-break: break-word; overflow-x: auto; max-width: 100%;
    }
    .solution-title {
      font-weight: 900; color: #166534; margin-bottom: 5px;
      display: flex; align-items: center; gap: 6px;
    }
    .hint-disclaimer {
      margin-top: 7px; padding-top: 6px; border-top: 1px dashed rgba(180, 83, 9, 0.35);
      font-size: 0.78em; font-style: italic; font-weight: 700; color: #9a3412;
    }

    /* NAV FOOTER */
    .nav-footer {
      background: #ffffff; border-top: 1px solid #cbd5e1;
      padding: 8px 12px calc(8px + env(safe-area-inset-bottom, 0px));
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-shrink: 0;
    }
    .nav-btn {
      background: #eff6ff; border: 1.5px solid #bfdbfe; color: #1e40af;
      border-radius: 10px; padding: 8px 18px; font-size: 13px; font-weight: 800;
      cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
      min-width: 96px; justify-content: center;
    }
    .nav-btn:disabled { opacity: 0.38; cursor: not-allowed; }
    .nav-btn:not(:disabled):active { transform: scale(0.96); }

    /* Đã bỏ cột phải SAI để mở rộng tối đa khung đọc câu hỏi (cột trái đã báo đỏ câu sai/chưa làm) */

    @media (max-height: 500px) {
      .top-bar { padding: 3px 8px; }
      .lesson-sub { display: none; }
      .part-banner { padding: 3px 10px; font-size: 10.5px; }
      .result-strip { padding: 4px 8px; }
      .nav-footer { padding: 4px 10px; }
      .nav-btn { padding: 5px 12px; font-size: 12px; min-width: 82px; }
      .question-viewport { padding: 6px 10px; }
      .question-card { padding: 10px 14px; }
      .options:not(.options-1col) { grid-template-columns: 1fr 1fr; gap: 7px; margin-top: 8px; }
      .option-label { padding: 8px 10px; }
      .tf-row { padding: 8px 10px; }
      .tf-text { margin-bottom: 5px; }
      .hint-area { margin-top: 10px; padding-top: 8px; }
    }
    @media (min-width: 1024px) {
      .left-rail { width: 78px; }
      .q-dot { width: 56px; min-height: 36px; font-size: 13px; }
      .question-card { max-width: 980px; padding: 24px 30px; }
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
      <div class="font-ctrl" title="Chỉnh cỡ chữ từ 8pt đến 28pt">
        <button type="button" class="font-btn" onclick="changeFontSize(-1)">A-</button>
        <span class="font-size-tag" id="font-size-label">12pt</span>
        <button type="button" class="font-btn" onclick="changeFontSize(1)">A+</button>
      </div>
      <span class="score-pill" id="top-score-pill">0/0</span>
      <button type="button" class="btn-top-submit" id="btn-submit" onclick="submitExam()">Nộp bài</button>
    </div>
  </header>

  <div class="workspace">
    <aside class="left-rail" aria-label="Danh sách câu hỏi">
      <div class="rail-head" id="left-rail-head">CÂU<br>0/0</div>
      <div class="rail-list" id="left-rail-list"></div>
    </aside>

    <main class="center-stage">
      <div class="part-banner" id="part-banner">
        <span id="part-banner-title">PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN</span>
        <span class="part-banner-count" id="part-banner-count"></span>
      </div>

      <div class="result-strip" id="result-strip">
        <div class="result-summary-text" id="result-summary-text"></div>
        <div class="result-actions" id="result-actions"></div>
      </div>

      <div class="question-viewport" id="question-viewport">
        <div class="question-card" id="question-card"></div>
      </div>

      <footer class="nav-footer">
        <button type="button" class="nav-btn" id="btn-prev" onclick="prevQuestion()">◀ Trước</button>
        <button type="button" class="nav-btn" id="btn-next" onclick="nextQuestion()">Sau ▶</button>
      </footer>
    </main>


  </div>
</div>

<!-- Lightbox phóng to hình minh họa -->
<div class="img-lightbox" id="img-lightbox" onclick="closeLightbox(event)">
  <div class="lightbox-inner" onclick="event.stopPropagation()">
    <div id="lightbox-content"></div>
    <button type="button" class="lightbox-close" onclick="closeLightbox()">✕ Đóng hình</button>
  </div>
</div>

<script>
  const LESSON_DATA = ${jsonData};
  const LETTERS = ['A', 'B', 'C', 'D'];
  const STMT_LETTERS = ['a', 'b', 'c', 'd'];
  const ATTEMPTS_STORE_KEY = 'onluyen_attempts_v2';
  const DRAFTS_STORE_KEY = 'onluyen_drafts_v1';
  const SUMMARY_STORE_KEY = 'onluyen_local_history_v1';
  const MAX_SAVED_PER_LESSON = 2;

  function getDefaultFontPt() {
    try {
      return (window.innerWidth <= 540) ? 12 : 14;
    } catch (e) { return 12; }
  }
  const savedFontRaw = localStorage.getItem('onluyen_font_pt_v2');
  let currentFontPt = savedFontRaw ? parseInt(savedFontRaw, 10) : getDefaultFontPt();
  if (isNaN(currentFontPt) || currentFontPt < 8 || currentFontPt > 28) currentFontPt = getDefaultFontPt();

  // Nhận diện môn Xã hội (Phần III nhập lời văn và học sinh tự đối chiếu lời giải, không chấm điểm tự động)
  function isSocialSubject(subj) {
    const s = String(subj || '').toLowerCase()
      .normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/đ/g, 'd');
    if (/\\b(toan|vat li|vat ly|hoa hoc|sinh hoc|tin hoc|cong nghe|khtn)\\b/.test(s)) return false;
    return /(lich su|dia li|dia ly|ngu van|gdcd|gdkt|kinh te|phap luat|giao duc cong dan|gdqp|quoc phong|tieng anh|ngoai ngu|khxh|xa hoi)/.test(s);
  }
  const IS_SOCIAL_SUBJECT = isSocialSubject(LESSON_DATA.subject);

  let activeQuestions = [];
  let part1Count = 0;
  let part2Count = 0;
  let part3Count = 0;
  let userAnswers = {};
  let currentIndex = 0;
  let submitted = false;
  let wrongIndices = [];
  let evalResults = [];
  let viewingAttemptIdx = 0;

  function applyFontSize() {
    document.documentElement.style.setProperty('--base-font-size', currentFontPt + 'pt');
    document.getElementById('font-size-label').textContent = currentFontPt + 'pt';
    try { localStorage.setItem('onluyen_font_pt_v2', String(currentFontPt)); } catch (e) {}
  }

  function changeFontSize(delta) {
    currentFontPt = Math.min(28, Math.max(8, currentFontPt + delta));
    applyFontSize();
    if (typeof renderCurrentQuestion === 'function' && activeQuestions.length > 0) {
      renderCurrentQuestion();
    }
  }

  // Chuẩn hóa LaTeX & render KaTeX siêu tốc (< 5ms)
  function normalizeLatexString(text) {
    var s = String(text == null ? '' : text);
    s = s
      .replace(new RegExp(String.fromCharCode(12) + '(?=[a-zA-Z])', 'g'), '\\\\f')
      .replace(new RegExp(String.fromCharCode(8) + '(?=[a-zA-Z])', 'g'), '\\\\b')
      .replace(new RegExp(String.fromCharCode(9) + '(?=(?:imes|ext|an|heta|o\\\\b|au|frac|dfrac))', 'g'), '\\\\t')
      .replace(new RegExp(String.fromCharCode(13) + '(?=(?:ight|ho|angle))', 'g'), '\\\\r')
      .replace(/\\\\\\\\(int|iint|iiint|oint|dfrac|frac|sqrt|sum|lim|prod|overline|overrightarrow|widehat|vec|times|cdot|mathrm|text|left|right|limits|le|ge|ne|approx|infty|pm|pi|mu|alpha|beta|gamma|delta|Delta|Omega|varphi|omega|circ|Rightarrow|Leftrightarrow|to)\\b/g, '\\\\$1');

    if (/\\\\(?:int|iint|iiint|oint|dfrac|frac|sqrt|sum|lim|overline|overrightarrow)\\b/.test(s) && !/\\$|\\\\\\(|\\\\\\[/.test(s)) {
      s = s.replace(/(\\\\(?:d?frac|sqrt|i?i?int|oint|sum|lim|overline|overrightarrow)[^.,;!?]*)/g, '$$$1$$');
    }
    return s;
  }

  // Tự động sửa lỗi cách chữ tiếng Việt (VD: "Ch ủ trương nh ấ t quán" -> "Chủ trương nhất quán") ngay cả với đề cũ đã tải lên
  function repairViSpacingRuntime(input) {
    if (!input || typeof input !== 'string') return input;
    var parts = input.split(new RegExp('(\\\\$\\\\$[\\\\s\\\\S]*?\\\\$\\\\$|\\\\$(?:\\\\\\\\.|[^\\\\$\\\\\\\\])+\\\\$)', 'g'));
    var ACC = 'àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ';
    var VOWEL_ALL = 'aeiouyAEIOUY' + ACC + ACC.toUpperCase();
    var rOnsetAcc = new RegExp('(^|[\\\\s(\\\\[{"\\'“‘,;:.!?–—-])((?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdfghklmnpqrstvxđ]))\\\\s+([' + ACC + '])', 'gi');
    var rD1 = new RegExp('([a-zA-ZđĐ]+i)\\\\s+([ềếểễệ])', 'gi');
    var rD2 = new RegExp('([a-zA-ZđĐ]+ư)\\\\s+([ờớởỡợ])', 'gi');
    var rD3 = new RegExp('([a-zA-ZđĐ]+u)\\\\s+([ồốổỗộầấẩẫậềếểễệ])', 'gi');
    var rD4 = new RegExp('([a-zA-ZđĐ]+y)\\\\s+([ềếểễệ])', 'gi');
    var rD5 = new RegExp('((?:^|[\\\\s(\\\\[{"\\'“‘])(?:h|t|l|th|kh|d|s|ng|tr|ch|x|q|n|m|v|ph|b|c|đ)o)\\\\s+([àáảãạằắẳẵặèéẻẽẹ])', 'gi');
    var rCoda = new RegExp('([a-zA-ZđĐ]*[' + VOWEL_ALL + '])\\\\s+(ng|nh|ch|[cmnpt])(?=$|[\\\\s)\\\\]}"\\'”’,;:.!?–—-])', 'g');
    var rGlide = new RegExp('([' + ACC + '])\\\\s+([aiou])(?=$|[\\\\s\\\\]}"\\'”’,;:.!?–—-])', 'g');
    var rGlideY = new RegExp('([' + ACC + '])\\\\s+(y)(?=$|[\\\\s\\\\]}"\\'”’,;:.!?–—-])(?!\\\\s+(?:tế|học|sĩ|sỹ|bác|khoa|tá|dược|như|nguyên|hệt|chang))', 'gi');

    return parts.map(function (seg, idx) {
      if (idx % 2 === 1) return seg;
      var s = seg;
      for (var pass = 0; pass < 3; pass++) {
        var prev = s;
        s = s.replace(rOnsetAcc, '$1$2$3');
        s = s.replace(rD1, '$1$2');
        s = s.replace(rD2, function (m, p1, p2, offset, full) {
          if (/^như$/i.test(p1) && p2 === 'ở') {
            var after = full.slice(offset + m.length);
            if (!/^[a-zA-Zà-ỹ]/.test(after)) return m;
          }
          return p1 + p2;
        });
        s = s.replace(rD3, '$1$2');
        s = s.replace(rD4, '$1$2');
        s = s.replace(rD5, '$1$2');
        s = s.replace(rCoda, function (m, p1, p2) { return (p1.length === 1 && /^[A-Z]$/.test(p1)) ? m : (p1 + p2); });
        s = s.replace(rGlide, '$1$2');
        s = s.replace(rGlideY, '$1$2');
        if (s === prev) break;
      }
      return s;
    }).join('');
  }

  function formatRichText(text) {
    var s = normalizeLatexString(repairViSpacingRuntime(text));
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .split(String.fromCharCode(13)).join('')
      .split(String.fromCharCode(10)).join('<br>');
  }

  function renderMathFast(el) {
    if (!el) return;
    if (typeof window.renderMathInElement === 'function') {
      try {
        window.renderMathInElement(el, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '\\\\[', right: '\\\\]', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\\\(', right: '\\\\)', display: false }
          ],
          throwOnError: false,
          strict: false,
          trust: true,
          macros: {
            '\\\\dfrac': '\\\\displaystyle\\\\frac',
            '\\\\R': '\\\\mathbb{R}',
            '\\\\N': '\\\\mathbb{N}',
            '\\\\Z': '\\\\mathbb{Z}'
          }
        });
      } catch (e) {}
    }
  }

  window.__onKatexReady = function () {
    var card = document.getElementById('question-card');
    if (card) renderMathFast(card);
  };

  function sanitizeSvgSafe(rawSvg) {
    var s = String(rawSvg || '').trim();
    if (!s) return '';
    var st = s.search(new RegExp('<svg\\\\b', 'i'));
    var en = s.toLowerCase().lastIndexOf('</svg>');
    if (st === -1 || en === -1 || en <= st) return '';
    s = s.slice(st, en + 6);
    s = s
      .replace(new RegExp('<' + 'script[\\\\s\\\\S]*?<' + '/script>', 'gi'), '')
      .replace(new RegExp('<' + 'foreignObject[\\\\s\\\\S]*?<' + '/foreignObject>', 'gi'), '')
      .replace(new RegExp('<' + 'iframe[\\\\s\\\\S]*?<' + '/iframe>', 'gi'), '')
      .replace(new RegExp('\\\\son[a-z]+\\\\s*=\\\\s*("[^"]*"|\\\\x27[^\\\\x27]*\\\\x27|[^\\\\s>]+)', 'gi'), '')
      .replace(new RegExp('javascript\\\\s*:', 'gi'), '');
    if (!/shape-rendering\\s*=/i.test(s)) {
      s = s.replace(/<svg\\b/i, '<svg shape-rendering="geometricPrecision" text-rendering="geometricPrecision"');
    }
    return s;
  }

  // Xuất hình SVG ra PNG 500 DPI thực thụ (ghi chunk pHYs = 19685 px/m)
  function downloadCurrentDiagram500Dpi() {
    var q = activeQuestions[currentIndex];
    if (!q) return;
    if (q.image && /^data:image\\//i.test(q.image)) {
      var a = document.createElement('a');
      a.href = q.image;
      a.download = 'Hinh_Cau_' + q._partIndex + '_500DPI.png';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      return;
    }
    var svgStr = sanitizeSvgSafe(q.svg || '');
    if (!svgStr) return;
    if (!/xmlns\\s*=/i.test(svgStr)) svgStr = svgStr.replace(/<svg\\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    var vbW = 600, vbH = 380;
    var mVb = svgStr.match(/viewBox\\s*=\\s*["']\\s*[\\d.\\-]+\\s+[\\d.\\-]+\\s+([\\d.]+)\\s+([\\d.]+)\\s*["']/i);
    if (mVb) { vbW = Math.max(100, parseFloat(mVb[1]) || 600); vbH = Math.max(80, parseFloat(mVb[2]) || 380); }
    var outW = 2000, outH = Math.round(outW * (vbH / vbW));
    var blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var img = new Image();
    img.onload = function () {
      var cv = document.createElement('canvas');
      cv.width = outW; cv.height = outH;
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, 0, 0, outW, outH);
      URL.revokeObjectURL(url);
      cv.toBlob(function (b) {
        if (!b) return;
        b.arrayBuffer().then(function (ab) {
          var bytes = new Uint8Array(ab);
          var tbl = new Uint32Array(256);
          for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); tbl[n] = c >>> 0; }
          var phys = new Uint8Array(21);
          var dv = new DataView(phys.buffer);
          dv.setUint32(0, 9, false);
          phys[4] = 0x70; phys[5] = 0x48; phys[6] = 0x59; phys[7] = 0x73;
          dv.setUint32(8, 19685, false); dv.setUint32(12, 19685, false); phys[16] = 1;
          var crc = 0xFFFFFFFF;
          for (var i = 4; i < 17; i++) crc = tbl[(crc ^ phys[i]) & 0xFF] ^ (crc >>> 8);
          dv.setUint32(17, (crc ^ 0xFFFFFFFF) >>> 0, false);
          var out = new Uint8Array(bytes.length + 21);
          out.set(bytes.subarray(0, 33), 0); out.set(phys, 33); out.set(bytes.subarray(33), 54);
          var dlUrl = URL.createObjectURL(new Blob([out], { type: 'image/png' }));
          var a = document.createElement('a');
          a.href = dlUrl; a.download = 'Hinh_Cau_' + q._partIndex + '_500DPI.png';
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(dlUrl); }, 1500);
        });
      }, 'image/png');
    };
    img.src = url;
  }

  function openDiagramZoom() {
    var q = activeQuestions[currentIndex];
    if (!q) return;
    var lb = document.getElementById('img-lightbox');
    var content = document.getElementById('lightbox-content');
    if (q.image && /^data:image\\//i.test(q.image)) {
      content.innerHTML = '<img src="' + q.image + '" alt="Hình minh họa">';
    } else if (q.svg) {
      content.innerHTML = sanitizeSvgSafe(q.svg);
    } else return;
    lb.classList.add('open');
  }

  function closeLightbox() {
    var lb = document.getElementById('img-lightbox');
    if (lb) lb.classList.remove('open');
  }

  function formatTimeShort(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hour12: false });
    } catch (e) { return ''; }
  }

  // -------- LƯU NHÁP TỨC THÌ --------
  function getSavedDraft() {
    try {
      const all = JSON.parse(localStorage.getItem(DRAFTS_STORE_KEY) || '{}') || {};
      const d = all[LESSON_DATA.id];
      if (d && Array.isArray(d.questions) && d.questions.length > 0) return d;
    } catch (e) {}
    return null;
  }

  function countAnsweredInState() {
    let c = 0;
    activeQuestions.forEach(function (q, idx) {
      if (isQuestionAnswered(q, idx)) c++;
    });
    return c;
  }

  function persistDraftNow() {
    if (submitted || activeQuestions.length === 0) return;
    try {
      const all = JSON.parse(localStorage.getItem(DRAFTS_STORE_KEY) || '{}') || {};
      const answeredCount = countAnsweredInState();
      all[LESSON_DATA.id] = {
        questions: activeQuestions,
        userAnswers: userAnswers,
        currentIndex: currentIndex,
        answeredCount: answeredCount,
        total: activeQuestions.length,
        updatedAt: Date.now()
      };
      try {
        localStorage.setItem(DRAFTS_STORE_KEY, JSON.stringify(all));
      } catch (qErr) {
        const keys = Object.keys(all).filter(function (k) { return k !== LESSON_DATA.id; });
        for (let i = 0; i < keys.length; i++) {
          delete all[keys[i]];
          try { localStorage.setItem(DRAFTS_STORE_KEY, JSON.stringify(all)); break; } catch (e2) {}
        }
      }
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'ONLUYEN_DRAFT_CHANGED',
          lessonId: LESSON_DATA.id,
          answeredCount: answeredCount,
          total: activeQuestions.length
        }, '*');
      }
    } catch (e) {}
  }

  function clearDraftNow() {
    try {
      const all = JSON.parse(localStorage.getItem(DRAFTS_STORE_KEY) || '{}') || {};
      if (all[LESSON_DATA.id]) {
        delete all[LESSON_DATA.id];
        localStorage.setItem(DRAFTS_STORE_KEY, JSON.stringify(all));
      }
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'ONLUYEN_DRAFT_CHANGED', lessonId: LESSON_DATA.id, cleared: true }, '*');
      }
    } catch (e) {}
  }

  function getSavedAttempts() {
    try {
      const all = JSON.parse(localStorage.getItem(ATTEMPTS_STORE_KEY) || '{}') || {};
      const list = all[LESSON_DATA.id];
      return Array.isArray(list) ? list.slice(0, MAX_SAVED_PER_LESSON) : [];
    } catch (e) { return []; }
  }

  function saveAttemptToStorage(attemptObj) {
    try {
      const all = JSON.parse(localStorage.getItem(ATTEMPTS_STORE_KEY) || '{}') || {};
      const prevList = Array.isArray(all[LESSON_DATA.id]) ? all[LESSON_DATA.id] : [];
      const nextList = [attemptObj, ...prevList].slice(0, MAX_SAVED_PER_LESSON);
      all[LESSON_DATA.id] = nextList;

      try {
        localStorage.setItem(ATTEMPTS_STORE_KEY, JSON.stringify(all));
      } catch (quotaErr) {
        const keys = Object.keys(all).filter(function (k) { return k !== LESSON_DATA.id; });
        for (let i = 0; i < keys.length; i++) {
          delete all[keys[i]];
          try { localStorage.setItem(ATTEMPTS_STORE_KEY, JSON.stringify(all)); break; } catch (e2) {}
        }
      }

      const summary = JSON.parse(localStorage.getItem(SUMMARY_STORE_KEY) || '{}') || {};
      summary[LESSON_DATA.id] = {
        correct: attemptObj.correct,
        total: attemptObj.total,
        wrongCount: attemptObj.wrongCount,
        time: attemptObj.time,
        savedCount: nextList.length
      };
      localStorage.setItem(SUMMARY_STORE_KEY, JSON.stringify(summary));
      return nextList;
    } catch (e) { return []; }
  }

  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function normalizeShortText(val) {
    var s = String(val == null ? '' : val).trim().toLowerCase().replace(/\\s+/g, '').replace(/,/g, '.');
    if (!s) return '';
    if (/^[+-]?\\d+(\\.\\d+)?$/.test(s)) {
      var num = parseFloat(s);
      if (!isNaN(num)) return String(num);
    }
    return s;
  }

  function isShortAnswerCorrect(userVal, keyVal) {
    var u = normalizeShortText(userVal);
    var k = normalizeShortText(keyVal);
    if (!u || !k) return false;
    if (u === k) return true;
    var un = parseFloat(u), kn = parseFloat(k);
    if (!isNaN(un) && !isNaN(kn) && /^[+-]?\\d+(\\.\\d+)?$/.test(u) && /^[+-]?\\d+(\\.\\d+)?$/.test(k)) {
      return Math.abs(un - kn) < 1e-6;
    }
    return false;
  }

  // XÁO TRỘN CHUẨN: xáo câu + xáo đáp án/ý trong từng phần, KHÔNG bao giờ làm xáo trộn thứ tự Phần I -> Phần II -> Phần III
  function prepareQuestions(sourceList, shouldShuffle) {
    const mcqs = [];
    const tfs = [];
    const shorts = [];
    (sourceList || []).forEach(function (q, idx) {
      const copy = JSON.parse(JSON.stringify(q));
      copy._uid = 'q_' + idx + '_' + Math.random().toString(36).slice(2, 6);
      if (copy.type === 'tf') {
        copy._part = 2;
        if (shouldShuffle && Array.isArray(copy.statements) && copy.statements.length > 1) {
          copy.statements = shuffleArray(copy.statements);
        }
        tfs.push(copy);
      } else if (copy.type === 'short') {
        copy._part = 3;
        shorts.push(copy);
      } else {
        copy.type = 'mcq';
        copy._part = 1;
        if (shouldShuffle && Array.isArray(copy.options) && copy.options.length > 1) {
          const tagged = copy.options.map(function (text, i) { return { text: text, isAns: i === copy.answer }; });
          const mixed = shuffleArray(tagged);
          copy.options = mixed.map(function (x) { return x.text; });
          copy.answer = typeof copy.answer === 'number' ? mixed.findIndex(function (x) { return x.isAns; }) : null;
        }
        mcqs.push(copy);
      }
    });

    const list1 = shouldShuffle ? shuffleArray(mcqs) : mcqs;
    const list2 = shouldShuffle ? shuffleArray(tfs) : tfs;
    const list3 = shouldShuffle ? shuffleArray(shorts) : shorts;

    list1.forEach(function (q, i) { q._partIndex = i + 1; q._partTotal = list1.length; });
    list2.forEach(function (q, i) { q._partIndex = i + 1; q._partTotal = list2.length; });
    list3.forEach(function (q, i) { q._partIndex = i + 1; q._partTotal = list3.length; });

    part1Count = list1.length;
    part2Count = list2.length;
    part3Count = list3.length;
    return list1.concat(list2).concat(list3);
  }

  function recountParts(qList) {
    let p1 = 0, p2 = 0, p3 = 0;
    (qList || []).forEach(function (q) {
      if (q.type === 'tf') p2++;
      else if (q.type === 'short') p3++;
      else p1++;
    });
    let i1 = 0, i2 = 0, i3 = 0;
    (qList || []).forEach(function (q) {
      if (q.type === 'tf') { q._part = 2; q._partIndex = ++i2; q._partTotal = p2; }
      else if (q.type === 'short') { q._part = 3; q._partIndex = ++i3; q._partTotal = p3; }
      else { q._part = 1; q._partIndex = ++i1; q._partTotal = p1; }
    });
    part1Count = p1;
    part2Count = p2;
    part3Count = p3;
  }

  function getShortCode(q) {
    const numParts = (part1Count > 0 ? 1 : 0) + (part2Count > 0 ? 1 : 0) + (part3Count > 0 ? 1 : 0);
    if (numParts > 1) return (q._part === 1 ? 'I.' : (q._part === 2 ? 'II.' : 'III.')) + q._partIndex;
    return String(q._partIndex);
  }

  function isQuestionAnswered(q, idx) {
    const ans = userAnswers[idx];
    if (q.type === 'tf') {
      if (!ans || typeof ans !== 'object') return false;
      const count = [0, 1, 2, 3].filter(function (k) { return ans[k] === true || ans[k] === false; }).length;
      return count === 4;
    }
    if (q.type === 'short') {
      return typeof ans === 'string' && ans.trim().length > 0;
    }
    return typeof ans === 'number' && ans >= 0 && ans <= 3;
  }

  function getTfSelectedCount(idx) {
    const ans = userAnswers[idx];
    if (!ans || typeof ans !== 'object') return 0;
    return [0, 1, 2, 3].filter(function (k) { return ans[k] === true || ans[k] === false; }).length;
  }

  let gradedTotalCount = 0;
  let selfCheckCount = 0;

  function evaluateCurrentState() {
    wrongIndices = [];
    evalResults = [];
    let correctCount = 0;
    gradedTotalCount = 0;
    selfCheckCount = 0;

    activeQuestions.forEach(function (q, idx) {
      const ans = userAnswers[idx];
      if (q.type === 'short' && IS_SOCIAL_SUBJECT) {
        selfCheckCount++;
        evalResults.push({ isCorrect: null, isSelfCheck: true });
        return;
      }
      gradedTotalCount++;
      let isCorrect = false;
      if (q.type === 'mcq') {
        isCorrect = (typeof ans === 'number' && ans === q.answer);
      } else if (q.type === 'short') {
        isCorrect = isShortAnswerCorrect(ans, q.shortAnswer);
      } else {
        let subRight = 0;
        (q.statements || []).forEach(function (s, sIdx) {
          if (ans && ans[sIdx] === s.answer && (s.answer === true || s.answer === false)) subRight++;
        });
        isCorrect = (subRight === 4);
      }
      evalResults.push({ isCorrect: isCorrect, isSelfCheck: false });
      if (isCorrect) correctCount++;
      else wrongIndices.push(idx);
    });
    return correctCount;
  }

  function renderResultHeader(correctCount, total, attemptTime) {
    document.getElementById('btn-submit').style.display = 'none';
    const pill = document.getElementById('top-score-pill');
    pill.textContent = 'Đúng ' + correctCount + '/' + total;
    pill.style.display = 'inline-block';

    const strip = document.getElementById('result-strip');
    strip.style.display = 'flex';
    const timeLabel = attemptTime ? (' (' + formatTimeShort(attemptTime) + ')') : '';
    const selfNote = selfCheckCount > 0 ? (' • Phần III: ' + selfCheckCount + ' câu tự đối chiếu') : '';
    document.getElementById('result-summary-text').innerHTML =
      'Đúng <span class="big-ratio">' + correctCount + '/' + total + '</span>' + timeLabel
      + (wrongIndices.length > 0 ? ' • Sai ' + wrongIndices.length + ' câu' : ' • Đúng hết!') + selfNote;

    const saved = getSavedAttempts();
    const actionsEl = document.getElementById('result-actions');
    actionsEl.innerHTML = '';

    if (saved.length > 1) {
      saved.forEach(function (att, aIdx) {
        const tb = document.createElement('button');
        tb.type = 'button';
        tb.className = 'res-btn res-btn-tab' + (viewingAttemptIdx === aIdx ? ' active' : '');
        tb.textContent = (aIdx === 0 ? 'Bài mới nhất' : 'Bài trước') + ' (' + att.correct + '/' + att.total + ')';
        tb.onclick = function () { loadSavedAttemptForReview(aIdx); };
        actionsEl.appendChild(tb);
      });
    }

    if (wrongIndices.length > 0) {
      const btnW = document.createElement('button');
      btnW.type = 'button';
      btnW.className = 'res-btn res-btn-wrong';
      btnW.textContent = '🎯 Ôn câu sai';
      btnW.onclick = retryWrongOnly;
      actionsEl.appendChild(btnW);
    }

    const btnR = document.createElement('button');
    btnR.type = 'button';
    btnR.className = 'res-btn res-btn-retry';
    btnR.textContent = '🔄 Làm lại (xáo đề)';
    btnR.onclick = retryAll;
    actionsEl.appendChild(btnR);
  }

  function renderLeftRail() {
    const listEl = document.getElementById('left-rail-list');
    const headEl = document.getElementById('left-rail-head');
    let doneCount = 0;

    listEl.innerHTML = '';
    let addedP1Sep = false;
    let addedP2Sep = false;
    let addedP3Sep = false;

    activeQuestions.forEach(function (q, idx) {
      if (q._part === 1 && !addedP1Sep) {
        const sep = document.createElement('div');
        sep.className = 'rail-part-sep p1';
        sep.textContent = 'PHẦN I';
        listEl.appendChild(sep);
        addedP1Sep = true;
      }
      if (q._part === 2 && !addedP2Sep) {
        const sep = document.createElement('div');
        sep.className = 'rail-part-sep p2';
        sep.textContent = 'PHẦN II';
        listEl.appendChild(sep);
        addedP2Sep = true;
      }
      if (q._part === 3 && !addedP3Sep) {
        const sep = document.createElement('div');
        sep.className = 'rail-part-sep p3';
        sep.textContent = 'PHẦN III';
        listEl.appendChild(sep);
        addedP3Sep = true;
      }

      const done = isQuestionAnswered(q, idx);
      if (done) doneCount++;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q-dot';

      if (submitted) {
        const ev = evalResults[idx];
        if (ev && ev.isSelfCheck) btn.classList.add('is-selfcheck');
        else btn.classList.add(ev && ev.isCorrect ? 'is-correct' : 'is-wrong');
      } else {
        if (done) btn.classList.add('is-done');
        else if (q.type === 'tf' && getTfSelectedCount(idx) > 0) btn.classList.add('is-partial');
      }

      if (idx === currentIndex) btn.classList.add('is-current');

      let subTag = '';
      if (q.type === 'tf') {
        const c = getTfSelectedCount(idx);
        subTag = submitted ? 'Đ/S' : (c > 0 && c < 4 ? (c + '/4') : 'Đ/S');
      } else if (q.type === 'short') {
        subTag = 'TLN';
      }
      btn.innerHTML = '<span>' + q._partIndex + '</span>' + (subTag ? '<span class="q-sub-tag">' + subTag + '</span>' : '');
      btn.onclick = function () { goToQuestion(idx); };
      listEl.appendChild(btn);
    });

    headEl.innerHTML = 'CÂU<br>' + doneCount + '/' + activeQuestions.length;

    const curBtn = listEl.querySelector('.q-dot.is-current');
    if (curBtn) curBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function renderRightWrongRail() {
    // Đã bỏ cột phải SAI theo yêu cầu — cột trái đã hiển thị đỏ cho câu sai / chưa làm
  }

  function renderCurrentQuestion() {
    const card = document.getElementById('question-card');
    const banner = document.getElementById('part-banner');
    const bannerTitle = document.getElementById('part-banner-title');
    const bannerCount = document.getElementById('part-banner-count');
    const total = activeQuestions.length;

    if (total === 0) {
      banner.style.display = 'none';
      card.innerHTML = '<div style="text-align:center;padding:30px;color:#64748b;font-weight:700;">Chưa có câu hỏi nào trong bài này.</div>';
      return;
    }

    const q = activeQuestions[currentIndex];
    const ans = userAnswers[currentIndex];
    const isPart2 = q._part === 2;
    const isPart3 = q._part === 3;

    banner.style.display = 'flex';
    banner.className = isPart3 ? 'part-banner part-3' : (isPart2 ? 'part-banner part-2' : 'part-banner');
    bannerTitle.textContent = isPart3
      ? 'PHẦN III. TRẮC NGHIỆM TRẢ LỜI NGẮN'
      : (isPart2 ? 'PHẦN II. TRẮC NGHIỆM ĐÚNG SAI' : 'PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN');
    bannerCount.textContent = 'Câu ' + q._partIndex + '/' + q._partTotal;

    card.className = isPart3 ? 'question-card is-part-3' : (isPart2 ? 'question-card is-part-2' : 'question-card');

    let html = '<div class="question-text"><span class="q-prefix">Câu ' + q._partIndex + ':</span> ' + formatRichText(q.question) + '</div>';
    const cleanImg = (typeof q.image === 'string' && /^data:image\\/(png|jpeg|jpg|webp|gif);base64,/i.test(q.image.trim())) ? q.image.trim() : '';
    const cleanSvg = cleanImg ? '' : sanitizeSvgSafe(q.svg || '');
    if (cleanImg) {
      html += '<div class="diagram-box"><img src="' + cleanImg + '" alt="Hình minh họa" onclick="openDiagramZoom()">'
        + '<div class="diagram-tools"><button type="button" class="diag-btn" onclick="openDiagramZoom()">🔍 Phóng to</button></div></div>';
    } else if (cleanSvg) {
      html += '<div class="diagram-box"><div onclick="openDiagramZoom()">' + cleanSvg + '</div>'
        + '<div class="diagram-tools"><button type="button" class="diag-btn" onclick="openDiagramZoom()">🔍 Phóng to</button>'
        + '<button type="button" class="diag-btn" onclick="downloadCurrentDiagram500Dpi()">💾 Lưu hình 500 DPI</button></div></div>';
    }

    if (q.type === 'mcq') {
      const hasLongOpt = (q.options || []).some(function (t) { return String(t || '').length > 52; });
      const useSingleCol = currentFontPt >= 20 || hasLongOpt;
      html += '<div class="options' + (useSingleCol ? ' options-1col' : '') + '">';
      (q.options || []).forEach(function (optText, optIdx) {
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
    } else if (q.type === 'short') {
      const valStr = typeof ans === 'string' ? ans : '';
      const safeVal = valStr.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      if (IS_SOCIAL_SUBJECT) {
        let taCls = 'short-textarea' + (submitted ? ' selfcheck-short' : '');
        let refBadgeHtml = '';
        if (submitted) {
          const refKey = (q.shortAnswer && String(q.shortAnswer).trim()) ? (' — Ý chính: ' + formatRichText(q.shortAnswer)) : '';
          refBadgeHtml = '<div class="short-key-tag info">📘 Em hãy đối chiếu câu trả lời với lời giải bên dưới' + refKey + '</div>';
        }
        html += '<div class="short-box">'
          + '<label class="short-label" for="short-inp">Nhập câu trả lời:</label>'
          + '<textarea id="short-inp" rows="2" class="' + taCls + '" placeholder="Nhập câu trả lời của em..." '
          + (submitted ? 'disabled' : 'oninput="updateShortAnswer(this.value)"') + '>' + safeVal + '</textarea>'
          + refBadgeHtml
          + '</div>';
      } else {
        let inpCls = 'short-input';
        let keyBadgeHtml = '';
        if (submitted) {
          const okShort = isShortAnswerCorrect(valStr, q.shortAnswer);
          inpCls += okShort ? ' correct-short' : ' wrong-short';
          keyBadgeHtml = okShort
            ? '<div class="short-key-tag ok">✓ Chính xác (Đáp án: ' + formatRichText(q.shortAnswer || '—') + ')</div>'
            : '<div class="short-key-tag bad">✗ Chưa đúng — Đáp án đúng: ' + formatRichText(q.shortAnswer || 'Chưa có') + '</div>';
        }
        html += '<div class="short-box">'
          + '<label class="short-label" for="short-inp">Nhập câu trả lời (VD: 1,5 hoặc 250):</label>'
          + '<input id="short-inp" type="text" class="' + inpCls + '" value="' + safeVal + '" placeholder="Nhập câu trả lời của em..." '
          + (submitted ? 'disabled' : 'oninput="updateShortAnswer(this.value)"') + '>'
          + keyBadgeHtml
          + '</div>';
      }
    } else {
      html += '<div class="tf-container">';
      (q.statements || []).forEach(function (stmt, sIdx) {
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
    // Lời giải chỉ hiện sau khi bấm Nộp bài (ưu tiên Phần III)
    const solContent = (q.solution && String(q.solution).trim().length >= 2)
      ? String(q.solution).trim()
      : (IS_SOCIAL_SUBJECT && q.type === 'short' && q.shortAnswer && String(q.shortAnswer).trim() ? String(q.shortAnswer).trim() : '');
    const hasSol = Boolean(q.type === 'short' && solContent.length >= 2);

    html += '<div class="hint-area"><div class="aid-btn-row">'
      + '<button type="button" class="btn-hint" onclick="toggleHint()">💡 Gợi ý</button>';
    if (submitted && hasSol) {
      html += '<button type="button" class="btn-solution" id="btn-toggle-sol" onclick="toggleSolution()">📖 Ẩn lời giải</button>';
    }
    html += '</div>'
      + '<div class="hint-box" id="cur-hint-box">'
      + '<strong>Gợi ý ôn bài:</strong><br>' + hintText
      + '<div class="hint-disclaimer">⚠️ Gợi ý của AI có thể sai sót, cần kiểm tra lại.</div>'
      + '</div>';
    if (submitted && hasSol) {
      html += '<div class="solution-box" id="cur-solution-box">'
        + '<div class="solution-title">📖 Lời giải ngắn gọn (Phần III):</div>'
        + '<div>' + formatRichText(solContent) + '</div>'
        + '<div class="hint-disclaimer" style="color:#166534;border-top-color:rgba(22,101,52,0.25);">⚠️ Lời giải của AI có thể sai sót, cần kiểm tra lại.</div>'
        + '</div>';
    }
    html += '</div>';

    card.innerHTML = html;

    document.getElementById('btn-prev').disabled = currentIndex === 0;
    document.getElementById('btn-next').disabled = currentIndex === total - 1;
    document.getElementById('question-viewport').scrollTop = 0;

    renderLeftRail();
    renderRightWrongRail();
    renderMathFast(card);
  }

  function toggleHint() {
    const box = document.getElementById('cur-hint-box');
    if (!box) return;
    const opening = box.style.display !== 'block';
    box.style.display = opening ? 'block' : 'none';
    if (opening) renderMathFast(box);
  }

  function toggleSolution() {
    const box = document.getElementById('cur-solution-box');
    const btn = document.getElementById('btn-toggle-sol');
    if (!box) return;
    const isHidden = box.style.display === 'none';
    box.style.display = isHidden ? 'block' : 'none';
    if (btn) btn.textContent = isHidden ? '📖 Ẩn lời giải' : '📖 Xem lời giải';
    if (isHidden) renderMathFast(box);
  }

  function selectMcq(optIdx) {
    if (submitted) return;
    userAnswers[currentIndex] = optIdx;
    persistDraftNow();
    renderCurrentQuestion();
  }

  function selectTf(stmtIdx, val) {
    if (submitted) return;
    if (!userAnswers[currentIndex] || typeof userAnswers[currentIndex] !== 'object') {
      userAnswers[currentIndex] = {};
    }
    userAnswers[currentIndex][stmtIdx] = val;
    persistDraftNow();
    renderCurrentQuestion();
  }

  function updateShortAnswer(val) {
    if (submitted) return;
    userAnswers[currentIndex] = String(val || '');
    persistDraftNow();
    renderLeftRail();
  }

  function goToQuestion(idx) {
    if (idx < 0 || idx >= activeQuestions.length) return;
    currentIndex = idx;
    if (!submitted) persistDraftNow();
    renderCurrentQuestion();
  }

  function prevQuestion() { if (currentIndex > 0) goToQuestion(currentIndex - 1); }
  function nextQuestion() { if (currentIndex < activeQuestions.length - 1) goToQuestion(currentIndex + 1); }

  function submitExam() {
    if (submitted) return;
    const total = activeQuestions.length;
    const answeredCount = countAnsweredInState();

    if (answeredCount < total) {
      const ok = confirm('Em mới hoàn thành ' + answeredCount + '/' + total + ' câu (câu Đúng/Sai phải chọn đủ 4 ý). Em có chắc chắn muốn nộp bài ngay không?');
      if (!ok) return;
    }

    submitted = true;
    viewingAttemptIdx = 0;
    const correctCount = evaluateCurrentState();
    const scoreTotal = gradedTotalCount > 0 ? gradedTotalCount : total;
    const nowMs = Date.now();

    clearDraftNow();

    const attemptSnapshot = {
      attemptId: 'att_' + nowMs.toString(36),
      time: nowMs,
      correct: correctCount,
      total: scoreTotal,
      wrongCount: wrongIndices.length,
      questions: JSON.parse(JSON.stringify(activeQuestions)),
      userAnswers: JSON.parse(JSON.stringify(userAnswers)),
      wrongIndices: wrongIndices.slice()
    };
    const savedList = saveAttemptToStorage(attemptSnapshot);

    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'ONLUYEN_LOCAL_RESULT',
          lessonId: LESSON_DATA.id,
          correct: correctCount,
          total: scoreTotal,
          wrongCount: wrongIndices.length,
          time: nowMs,
          savedCount: savedList.length
        }, '*');
      }
    } catch (e) {}

    renderResultHeader(correctCount, scoreTotal, nowMs);
    if (wrongIndices.length > 0) currentIndex = wrongIndices[0];
    renderCurrentQuestion();
  }

  function loadSavedAttemptForReview(idx) {
    const saved = getSavedAttempts();
    if (!saved.length) {
      resetSession(LESSON_DATA.questions, true);
      return;
    }
    const safeIdx = (idx >= 0 && idx < saved.length) ? idx : 0;
    const att = saved[safeIdx];
    viewingAttemptIdx = safeIdx;
    activeQuestions = JSON.parse(JSON.stringify(att.questions || []));
    recountParts(activeQuestions);
    userAnswers = JSON.parse(JSON.stringify(att.userAnswers || {}));
    submitted = true;
    const correctCount = evaluateCurrentState();
    const scoreTotal = gradedTotalCount > 0 ? gradedTotalCount : activeQuestions.length;
    currentIndex = wrongIndices.length > 0 ? wrongIndices[0] : 0;
    renderResultHeader(correctCount, scoreTotal, att.time);
    renderCurrentQuestion();
  }

  function restoreFromSavedDraft() {
    const d = getSavedDraft();
    if (!d) return false;
    activeQuestions = JSON.parse(JSON.stringify(d.questions || []));
    recountParts(activeQuestions);
    userAnswers = JSON.parse(JSON.stringify(d.userAnswers || {}));
    currentIndex = Math.min(Math.max(0, Number(d.currentIndex) || 0), Math.max(0, activeQuestions.length - 1));
    submitted = false;
    wrongIndices = [];
    evalResults = [];
    document.getElementById('btn-submit').style.display = 'inline-block';
    document.getElementById('top-score-pill').style.display = 'none';
    document.getElementById('result-strip').style.display = 'none';
    renderCurrentQuestion();
    return true;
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
    persistDraftNow();
    renderCurrentQuestion();
  }

  function retryAll() {
    clearDraftNow();
    resetSession(LESSON_DATA.questions, true);
  }

  function retryWrongOnly() {
    if (wrongIndices.length === 0) return;
    const onlyWrong = wrongIndices.map(function (i) { return activeQuestions[i]; });
    clearDraftNow();
    resetSession(onlyWrong, true);
  }

  function exitLesson() {
    if (!submitted) persistDraftNow();
    try {
      const targetDoc = (window.parent && window.parent !== window && window.parent.document) ? window.parent.document : document;
      if (targetDoc.fullscreenElement) targetDoc.exitFullscreen().catch(function () {});
    } catch (e) {}
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'ONLUYEN_CLOSE_LESSON' }, '*');
    } else {
      window.close();
    }
  }

  window.addEventListener('pagehide', function () { if (!submitted) persistDraftNow(); });
  window.addEventListener('beforeunload', function () { if (!submitted) persistDraftNow(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && !submitted) persistDraftNow();
  });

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
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) return;
    if (e.key === 'ArrowRight') nextQuestion();
    else if (e.key === 'ArrowLeft') prevQuestion();
    else if (e.key === 'Escape') closeLightbox();
  });

  let __inited = false;
  function initApp() {
    if (__inited) return;
    __inited = true;
    try {
      document.getElementById('hdr-title').textContent = LESSON_DATA.title;
      document.getElementById('hdr-sub').textContent = LESSON_DATA.gradeLabel + ' • ' + LESSON_DATA.subject;
      if (window.parent === window) document.getElementById('btn-exit').style.display = 'none';

      applyFontSize();
      if (LESSON_DATA.initialMode === 'review' && getSavedAttempts().length > 0) {
        loadSavedAttemptForReview(LESSON_DATA.initialReviewIndex || 0);
      } else if (LESSON_DATA.initialMode === 'resume' && restoreFromSavedDraft()) {
        return;
      } else {
        resetSession(LESSON_DATA.questions, true);
      }
    } catch (err) {
      const card = document.getElementById('question-card');
      if (card) card.innerHTML = '<div style="color:#b91c1c;font-weight:800;padding:16px;">Lỗi hiển thị bài học: ' + String(err.message || err) + '</div>';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
  window.addEventListener('load', initApp);
<\/script>
</body>
</html>`;
  }

  function downloadLessonHtml(lessonMeta, questions) {
    const html = buildLessonHtml(lessonMeta, questions, { mode: 'practice' });
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = String(lessonMeta?.title || 'Bai_On_Tap').replace(/[\\/:*?"<>|]/g, '_').trim();
    a.href = url;
    a.download = safeName + '.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  global.QuizTemplateEngine = { buildLessonHtml, downloadLessonHtml };
})(window);
