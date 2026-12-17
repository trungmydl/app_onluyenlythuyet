// Vercel Serverless Function v6: Quản lý dữ liệu lớp/học sinh, quyền chụp & xóa icon,
// giới hạn thiết bị (mặc định 2, cho phép giảm về 0 để chặn truy cập), sắp xếp tên ABC chuẩn tiếng Việt,
// phân tách icon bài học theo từng lớp, giờ mở/khóa theo giờ mạng máy chủ trên nhánh app-data của GitHub.
const fs = require('fs');
const path = require('path');

const DATA_BRANCH = process.env.GITHUB_DATA_BRANCH || 'app-data';
const STATE_PATH = 'data/state.json';
const TMP_DIR = '/tmp/app_on_luyen_cache';

const NEW_APP_TITLE = 'APP TRỢ LÝ ÔN LUYỆN LÝ THUYẾT';
const OLD_DEFAULT_TITLE = 'APP HỖ TRỢ ÔN LUYỆN ĐA MÔN';

const DEFAULT_STATE = {
  settings: {
    appTitle: NEW_APP_TITLE,
    schoolName: 'Trường THPT Bùi Thị Xuân - Mũi Né',
    teacherName: 'GV: Thầy Ngô Trung Mỹ',
    scheduleEnabled: false,
    openAtMs: null,
    closeAtMs: null,
    manualLocked: false,
    lockAllIcons: false,
    customSubjects: []
  },
  classes: ['10A1', '11A1', '12A1'],
  students: [
    {
      id: 'st_demo_1',
      name: 'Nguyễn Văn An',
      class: '12A1',
      maxDevices: 2,
      devices: [],
      canCapture: true
    },
    {
      id: 'st_demo_2',
      name: 'Trần Thị Bình',
      class: '11A1',
      maxDevices: 2,
      devices: [],
      canCapture: false
    },
    {
      id: 'st_demo_3',
      name: 'Lê Minh Châu',
      class: '10A1',
      maxDevices: 2,
      devices: [],
      canCapture: true
    }
  ],
  lessons: []
};

const VI_SPLIT_RX = /[^a-zA-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯưẠạẢảẤấẦầẨẩẪẫẬậẮắẰằẲẳẴẵẶặẸẹẺẻẼẽẾếỀềỂểỄễỆệỈỉỊịỌọỎỏỐốỒồỔổỖỗỘộỚớỜờỞởỠỡỢợỤụỦủỨứỪừỬửỮữỰựỲỳỴỵỶỷỸỹ\s]+/g;

function cleanName(raw) {
  let s = String(raw || '');
  if (typeof s.normalize === 'function') s = s.normalize('NFC');
  const parts = s.split(VI_SPLIT_RX).map(p => p.trim().replace(/\s+/g, ' ')).filter(Boolean);
  return parts.join(' ').trim();
}

function normName(raw) {
  return cleanName(raw).toLowerCase();
}

function normClass(raw) {
  let s = String(raw || '');
  if (typeof s.normalize === 'function') s = s.normalize('NFC');
  return s.trim().toUpperCase().replace(/^(LỚP|LOP)\s*/i, '').replace(/\s+/g, '');
}

// So sánh tên học sinh theo chuẩn ABC tiếng Việt (xét theo TÊN trước, rồi đến HỌ và TÊN ĐỆM)
function splitViNameParts(fullName) {
  const words = cleanName(fullName).split(/\s+/).filter(Boolean);
  if (words.length === 0) return { ten: '', hoDem: '' };
  const ten = words[words.length - 1];
  const hoDem = words.slice(0, -1).join(' ');
  return { ten, hoDem };
}

function compareViName(nameA, nameB) {
  const a = splitViNameParts(nameA);
  const b = splitViNameParts(nameB);
  const c1 = a.ten.localeCompare(b.ten, 'vi', { sensitivity: 'base' });
  if (c1 !== 0) return c1;
  const c2 = a.ten.localeCompare(b.ten, 'vi');
  if (c2 !== 0) return c2;
  const c3 = a.hoDem.localeCompare(b.hoDem, 'vi', { sensitivity: 'base' });
  if (c3 !== 0) return c3;
  return a.hoDem.localeCompare(b.hoDem, 'vi');
}

function sortStudentsList(list) {
  return (list || []).slice().sort((a, b) => {
    const clsCmp = normClass(a.class).localeCompare(normClass(b.class), 'vi', { numeric: true });
    if (clsCmp !== 0) return clsCmp;
    return compareViName(a.name, b.name);
  });
}

function getAdminPassword() {
  return (process.env.ADMIN_PASSWORD || 'admin123').trim();
}

function hasGithubConfig() {
  return Boolean((process.env.GITHUB_TOKEN || '').trim() && (process.env.GITHUB_REPO || '').trim());
}

function getCleanGeminiKey() {
  return String(process.env.GEMINI_API_KEY || '').replace(/[\s"'`]/g, '').trim();
}

function getStorageStatus() {
  const gk = getCleanGeminiKey();
  const gkValidFmt = (gk.startsWith('AQ.') || gk.startsWith('AIza')) && gk.length >= 25;
  return {
    githubConfigured: hasGithubConfig(),
    geminiConfigured: Boolean(gk),
    geminiKeyValidFormat: gkValidFmt,
    geminiKeyHint: gk ? (gk.slice(0, 6) + '...' + gk.slice(-4)) : '',
    customAdminPassword: Boolean((process.env.ADMIN_PASSWORD || '').trim()),
    dataBranch: DATA_BRANCH,
    repo: (process.env.GITHUB_REPO || '').trim()
  };
}

// Kiểm tra 1 bài học (icon) có được phép hiển thị với học sinh lớp studentClass không:
// - Icon do HS lớp nào tạo -> CHỈ HS lớp đó mới thấy (HS lớp khác không thấy).
// - Icon do Admin tạo -> thấy nếu targetClass trống/'ALL' hoặc trùng lớp HS.
function isLessonVisibleToStudentClass(lesson, studentClass) {
  if (!lesson) return false;
  const sc = normClass(studentClass);
  if (!sc) return false;
  const targetCls = normClass(lesson.targetClass || '');
  if (targetCls === 'ALL') return true;
  const creatorCls = normClass(lesson.createdByClass);
  if (creatorCls === 'ADMIN' || !creatorCls) {
    return !targetCls || targetCls === sc;
  }
  return creatorCls === sc || (targetCls && targetCls === sc);
}

// --------- Fallback /tmp ----------
function ensureTmpDir() {
  try {
    if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
    const ldir = path.join(TMP_DIR, 'lessons');
    if (!fs.existsSync(ldir)) fs.mkdirSync(ldir, { recursive: true });
  } catch (e) {}
}

function readTmpJson(relPath, fallbackVal) {
  ensureTmpDir();
  const fp = path.join(TMP_DIR, relPath);
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch (e) {}
  return fallbackVal;
}

function writeTmpJson(relPath, data) {
  ensureTmpDir();
  const fp = path.join(TMP_DIR, relPath);
  const dir = path.dirname(fp);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(data, null, 2), 'utf8');
}

function deleteTmpFile(relPath) {
  try {
    const fp = path.join(TMP_DIR, relPath);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch (e) {}
}

// --------- GitHub Contents API ----------
function ghHeaders() {
  return {
    'Authorization': `Bearer ${(process.env.GITHUB_TOKEN || '').trim()}`,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'App-Tro-Ly-On-Luyen-Ly-Thuyet',
    'Content-Type': 'application/json'
  };
}

let branchEnsured = false;

async function ensureDataBranch() {
  if (branchEnsured) return;
  const repo = (process.env.GITHUB_REPO || '').trim();
  const base = `https://api.github.com/repos/${repo}`;

  const checkRes = await fetch(`${base}/git/ref/heads/${encodeURIComponent(DATA_BRANCH)}`, {
    headers: ghHeaders()
  });
  if (checkRes.ok) {
    branchEnsured = true;
    return;
  }

  const repoRes = await fetch(base, { headers: ghHeaders() });
  if (!repoRes.ok) {
    const t = await repoRes.text();
    throw new Error(`Không truy cập được GitHub repo (${repo}): ${repoRes.status} ${t}`);
  }
  const repoInfo = await repoRes.json();
  const defaultBranch = repoInfo.default_branch || 'main';

  const refRes = await fetch(`${base}/git/ref/heads/${encodeURIComponent(defaultBranch)}`, {
    headers: ghHeaders()
  });
  if (!refRes.ok) {
    throw new Error(`Không đọc được nhánh gốc ${defaultBranch} trên GitHub.`);
  }
  const refData = await refRes.json();
  const sha = refData?.object?.sha;

  const createRes = await fetch(`${base}/git/refs`, {
    method: 'POST',
    headers: ghHeaders(),
    body: JSON.stringify({
      ref: `refs/heads/${DATA_BRANCH}`,
      sha
    })
  });
  if (!createRes.ok && createRes.status !== 422) {
    const errText = await createRes.text();
    throw new Error(`Không thể tạo nhánh dữ liệu ${DATA_BRANCH}: ${errText}`);
  }
  branchEnsured = true;
}

async function ghReadJson(filePath) {
  const repo = (process.env.GITHUB_REPO || '').trim();
  const url = `https://api.github.com/repos/${repo}/contents/${filePath}?ref=${encodeURIComponent(DATA_BRANCH)}&t=${Date.now()}`;
  const res = await fetch(url, { headers: ghHeaders() });
  if (res.status === 404) return { data: null, sha: null };
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Lỗi đọc GitHub (${filePath}): ${res.status} ${errText}`);
  }
  const json = await res.json();
  const rawContent = Buffer.from(json.content || '', 'base64').toString('utf8');
  return { data: JSON.parse(rawContent), sha: json.sha };
}

async function ghWriteJson(filePath, dataObj, knownSha = null, commitMsg = 'Update app data') {
  await ensureDataBranch();
  const repo = (process.env.GITHUB_REPO || '').trim();
  const url = `https://api.github.com/repos/${repo}/contents/${filePath}`;
  const contentB64 = Buffer.from(JSON.stringify(dataObj, null, 2), 'utf8').toString('base64');

  let sha = knownSha;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!sha) {
      const existing = await ghReadJson(filePath).catch(() => ({ sha: null }));
      sha = existing.sha;
    }
    const payload = {
      message: commitMsg,
      content: contentB64,
      branch: DATA_BRANCH
    };
    if (sha) payload.sha = sha;

    const res = await fetch(url, {
      method: 'PUT',
      headers: ghHeaders(),
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const out = await res.json();
      return out?.content?.sha || null;
    }
    if (res.status === 409 || res.status === 422) {
      sha = null;
      continue;
    }
    const errText = await res.text();
    throw new Error(`Lỗi ghi GitHub (${filePath}): ${res.status} ${errText}`);
  }
  throw new Error(`Ghi dữ liệu (${filePath}) bị xung đột, vui lòng thử lại.`);
}

async function ghDeleteFile(filePath, commitMsg = 'Delete lesson') {
  const repo = (process.env.GITHUB_REPO || '').trim();
  const existing = await ghReadJson(filePath).catch(() => ({ sha: null }));
  if (!existing.sha) return;
  const url = `https://api.github.com/repos/${repo}/contents/${filePath}`;
  await fetch(url, {
    method: 'DELETE',
    headers: ghHeaders(),
    body: JSON.stringify({
      message: commitMsg,
      sha: existing.sha,
      branch: DATA_BRANCH
    })
  });
}

// --------- Unified Read/Write ----------
function parseMaxDevices(val) {
  if (val === undefined || val === null || val === '') return 2;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 2;
  return Math.floor(n);
}

function normalizeState(raw) {
  const st = raw && typeof raw === 'object' ? raw : {};
  const mergedSettings = {
    ...DEFAULT_STATE.settings,
    ...(st.settings || {})
  };
  if (!mergedSettings.appTitle || mergedSettings.appTitle === OLD_DEFAULT_TITLE) {
    mergedSettings.appTitle = NEW_APP_TITLE;
  }
  if (!Array.isArray(mergedSettings.customSubjects)) {
    mergedSettings.customSubjects = [];
  }

  const rawClasses = Array.isArray(st.classes) ? st.classes.map(normClass).filter(Boolean) : [...DEFAULT_STATE.classes];
  const uniqueClasses = Array.from(new Set(rawClasses)).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));

  const rawStudents = Array.isArray(st.students)
    ? st.students.map(s => ({
        id: s.id || ('st_' + Math.random().toString(36).slice(2, 10)),
        name: cleanName(s.name),
        class: normClass(s.class),
        maxDevices: parseMaxDevices(s.maxDevices),
        devices: Array.isArray(s.devices) ? s.devices : [],
        canCapture: Boolean(s.canCapture)
      }))
    : JSON.parse(JSON.stringify(DEFAULT_STATE.students));

  return {
    settings: mergedSettings,
    classes: uniqueClasses,
    students: sortStudentsList(rawStudents),
    lessons: Array.isArray(st.lessons) ? st.lessons : []
  };
}

async function loadState() {
  if (!hasGithubConfig()) {
    const local = readTmpJson('state.json', null);
    return { state: normalizeState(local || DEFAULT_STATE), sha: null };
  }
  const { data, sha } = await ghReadJson(STATE_PATH);
  if (!data) {
    const initState = normalizeState(DEFAULT_STATE);
    const newSha = await ghWriteJson(STATE_PATH, initState, null, 'Initialize app state');
    return { state: initState, sha: newSha };
  }
  return { state: normalizeState(data), sha };
}

async function saveState(stateObj, sha = null, msg = 'Update state') {
  const clean = normalizeState(stateObj);
  if (!hasGithubConfig()) {
    writeTmpJson('state.json', clean);
    return null;
  }
  return await ghWriteJson(STATE_PATH, clean, sha, msg);
}

async function loadLessonDetail(lessonId) {
  const safeId = String(lessonId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
  const relPath = `data/lessons/${safeId}.json`;
  if (!hasGithubConfig()) return readTmpJson(`lessons/${safeId}.json`, null);
  const { data } = await ghReadJson(relPath);
  return data;
}

async function saveLessonDetail(lessonId, detailObj) {
  const safeId = String(lessonId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
  const relPath = `data/lessons/${safeId}.json`;
  if (!hasGithubConfig()) {
    writeTmpJson(`lessons/${safeId}.json`, detailObj);
    return;
  }
  await ghWriteJson(relPath, detailObj, null, `Save lesson ${safeId}`);
}

async function deleteLessonDetail(lessonId) {
  const safeId = String(lessonId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
  if (!hasGithubConfig()) {
    deleteTmpFile(`lessons/${safeId}.json`);
    return;
  }
  await ghDeleteFile(`data/lessons/${safeId}.json`, `Delete lesson ${safeId}`);
}

function evaluateAppAccess(settings, nowMs) {
  if (settings.manualLocked) {
    return {
      allowed: false,
      reason: 'Giáo viên đang tạm khóa ứng dụng. Vui lòng quay lại khi Giáo viên mở lại nhé!',
      code: 'MANUAL_LOCK'
    };
  }
  if (settings.scheduleEnabled) {
    const openAt = settings.openAtMs ? Number(settings.openAtMs) : null;
    const closeAt = settings.closeAtMs ? Number(settings.closeAtMs) : null;
    if (openAt && nowMs < openAt) {
      return {
        allowed: false,
        reason: `Ứng dụng chưa đến giờ mở. Thời gian mở theo giờ mạng: ${formatVnTime(openAt)}.`,
        code: 'BEFORE_OPEN',
        openAtMs: openAt,
        closeAtMs: closeAt
      };
    }
    if (closeAt && nowMs > closeAt) {
      return {
        allowed: false,
        reason: `Đã hết thời gian mở ứng dụng (đã khóa lúc ${formatVnTime(closeAt)} theo giờ mạng). Vui lòng liên hệ Giáo viên!`,
        code: 'AFTER_CLOSE',
        openAtMs: openAt,
        closeAtMs: closeAt
      };
    }
    return { allowed: true, code: 'OPEN_SCHEDULED', openAtMs: openAt, closeAtMs: closeAt };
  }
  return { allowed: true, code: 'OPEN', openAtMs: null, closeAtMs: null };
}

function formatVnTime(ms) {
  try {
    return new Date(ms).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
  } catch (e) {
    return new Date(ms).toISOString();
  }
}

function publicSettings(settings) {
  return {
    appTitle: settings.appTitle || NEW_APP_TITLE,
    schoolName: settings.schoolName,
    teacherName: settings.teacherName,
    scheduleEnabled: Boolean(settings.scheduleEnabled),
    openAtMs: settings.openAtMs || null,
    closeAtMs: settings.closeAtMs || null,
    manualLocked: Boolean(settings.manualLocked),
    lockAllIcons: Boolean(settings.lockAllIcons),
    customSubjects: Array.isArray(settings.customSubjects) ? settings.customSubjects : []
  };
}

function findStudent(state, name, cls) {
  const nn = normName(name);
  const nc = normClass(cls);
  return state.students.find(s => normName(s.name) === nn && normClass(s.class) === nc);
}

function checkStudentDeviceAccess(student, deviceId) {
  const maxDev = parseMaxDevices(student.maxDevices);
  if (maxDev <= 0) {
    return {
      ok: false,
      blockedZero: true,
      message: `Tài khoản "${student.name}" hiện đang bị giới hạn 0 thiết bị (tạm khóa truy cập). Vui lòng liên hệ Giáo viên!`
    };
  }
  const devices = Array.isArray(student.devices) ? student.devices : [];
  const devIdx = devices.findIndex(d => d.id === deviceId);
  if (devIdx !== -1) {
    if (devIdx >= maxDev) {
      return {
        ok: false,
        message: `Tài khoản "${student.name}" đã vượt giới hạn tối đa ${maxDev} thiết bị. Vui lòng liên hệ Giáo viên!`
      };
    }
    return { ok: true, isNew: false, maxDev };
  }
  if (devices.length >= maxDev) {
    return {
      ok: false,
      message: `Tài khoản "${student.name}" đã đăng nhập đủ giới hạn tối đa ${maxDev} thiết bị. Không thể vào thêm thiết bị mới — vui lòng báo Giáo viên tăng thiết bị hoặc Reset!`
    };
  }
  return { ok: true, isNew: true, maxDev };
}

// --------- Main Handler ----------
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const serverTimeMs = Date.now();

  try {
    if (req.method === 'GET') {
      const { state } = await loadState();
      const appAccess = evaluateAppAccess(state.settings, serverTimeMs);
      return res.status(200).json({
        success: true,
        serverTimeMs,
        appAccess,
        settings: publicSettings(state.settings),
        lessons: [],
        storageStatus: getStorageStatus()
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, message: 'Method not allowed' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const action = body.action || '';

    // 1. Đăng nhập & đồng bộ học sinh (CHỈ trả về icon bài học thuộc đúng lớp của học sinh đó)
    if (action === 'verify_login' || action === 'student_sync') {
      const { state, sha } = await loadState();
      const appAccess = evaluateAppAccess(state.settings, serverTimeMs);

      if (!appAccess.allowed) {
        return res.status(200).json({
          success: false,
          lockedByTime: true,
          appAccess,
          serverTimeMs,
          settings: publicSettings(state.settings),
          message: appAccess.reason
        });
      }

      const name = cleanName(body.name);
      const cls = normClass(body.class);
      const deviceId = String(body.deviceId || '').trim();
      const deviceLabel = String(body.deviceLabel || 'Thiết bị').slice(0, 60);

      if (!name || !cls) {
        return res.status(200).json({ success: false, serverTimeMs, message: 'Vui lòng nhập đầy đủ Họ và tên và Lớp!' });
      }

      const student = findStudent(state, name, cls);
      if (!student) {
        return res.status(200).json({
          success: false,
          serverTimeMs,
          message: `Học sinh "${name}" (Lớp ${cls}) không có trong danh sách được phép truy cập. Vui lòng kiểm tra lại đúng Họ tên, Lớp hoặc báo Giáo viên!`
        });
      }

      const devCheck = checkStudentDeviceAccess(student, deviceId);
      if (!devCheck.ok) {
        return res.status(200).json({
          success: false,
          deviceLimitExceeded: true,
          serverTimeMs,
          message: devCheck.message
        });
      }

      if (devCheck.isNew) {
        student.devices = [
          ...(student.devices || []),
          { id: deviceId || ('dev_' + serverTimeMs), label: deviceLabel, firstSeen: serverTimeMs, lastSeen: serverTimeMs }
        ];
        await saveState(state, sha, `Register device for ${student.name} (${student.class})`);
      }

      const classLessons = state.lessons.filter(l => isLessonVisibleToStudentClass(l, student.class));

      return res.status(200).json({
        success: true,
        serverTimeMs,
        appAccess,
        settings: publicSettings(state.settings),
        student: {
          id: student.id,
          name: student.name,
          class: student.class,
          canCapture: Boolean(student.canCapture),
          canForward: Boolean(student.canCapture && student.canForward),
          maxDevices: devCheck.maxDev,
          usedDevices: (student.devices || []).length
        },
        availableClasses: state.classes || [],
        lessons: classLessons
      });
    }

    // 2. Lấy chi tiết 1 bài học (kiểm tra quyền đúng lớp của HS)
    if (action === 'get_lesson') {
      const { state } = await loadState();
      const isAdmin = body.adminPassword && String(body.adminPassword).trim() === getAdminPassword();
      const appAccess = evaluateAppAccess(state.settings, serverTimeMs);

      if (!isAdmin && !appAccess.allowed) {
        return res.status(200).json({ success: false, lockedByTime: true, serverTimeMs, message: appAccess.reason });
      }

      const lessonMeta = state.lessons.find(l => l.id === body.lessonId);
      if (!lessonMeta) {
        return res.status(200).json({ success: false, serverTimeMs, message: 'Không tìm thấy bài học này trên hệ thống!' });
      }

      if (!isAdmin) {
        const student = findStudent(state, body.name, body.class);
        if (!student) {
          return res.status(403).json({ success: false, serverTimeMs, message: 'Học sinh không có trong danh sách!' });
        }
        const devCheck = checkStudentDeviceAccess(student, String(body.deviceId || '').trim());
        if (!devCheck.ok) {
          return res.status(403).json({ success: false, deviceLimitExceeded: true, serverTimeMs, message: devCheck.message });
        }
        if (!isLessonVisibleToStudentClass(lessonMeta, student.class)) {
          return res.status(403).json({ success: false, serverTimeMs, message: 'Bài học này thuộc lớp khác, em không có quyền truy cập!' });
        }
        if (state.settings.lockAllIcons || lessonMeta.locked) {
          return res.status(200).json({
            success: false,
            iconLocked: true,
            serverTimeMs,
            message: 'Bài học này đang được Giáo viên tạm khóa. Vui lòng quay lại sau nhé!'
          });
        }
      }

      const detail = await loadLessonDetail(lessonMeta.id);
      if (!detail) {
        return res.status(200).json({ success: false, serverTimeMs, message: 'Không đọc được nội dung câu hỏi của bài học.' });
      }

      return res.status(200).json({
        success: true,
        serverTimeMs,
        lesson: lessonMeta,
        questions: detail.questions || []
      });
    }

    // 3. Lưu bài học mới (Admin hoặc Học sinh được cấp quyền chụp)
    if (action === 'save_lesson') {
      const { state, sha } = await loadState();
      const isAdmin = body.adminPassword && String(body.adminPassword).trim() === getAdminPassword();
      const appAccess = evaluateAppAccess(state.settings, serverTimeMs);

      let creatorName = 'Giáo viên';
      let creatorClass = 'ADMIN';
      let targetClass = '';

      if (!isAdmin) {
        if (!appAccess.allowed) {
          return res.status(200).json({ success: false, lockedByTime: true, serverTimeMs, message: appAccess.reason });
        }
        const student = findStudent(state, body.name, body.class);
        if (!student) {
          return res.status(403).json({ success: false, serverTimeMs, message: 'Học sinh không có trong danh sách!' });
        }
        if (!student.canCapture) {
          return res.status(403).json({ success: false, serverTimeMs, message: 'Em chưa được Giáo viên cấp quyền chụp ảnh / tạo bài mới!' });
        }
        const devCheck = checkStudentDeviceAccess(student, String(body.deviceId || '').trim());
        if (!devCheck.ok) {
          return res.status(403).json({ success: false, deviceLimitExceeded: true, serverTimeMs, message: devCheck.message });
        }
        creatorName = student.name;
        creatorClass = student.class;
        targetClass = student.class;
      } else {
        targetClass = body.targetClass && body.targetClass !== 'ALL' ? normClass(body.targetClass) : 'ALL';
      }

      const questions = Array.isArray(body.questions) ? body.questions : [];
      if (questions.length === 0) {
        return res.status(400).json({ success: false, serverTimeMs, message: 'Bài học chưa có câu hỏi nào!' });
      }

      const title = String(body.title || '').trim();
      const grade = ['khoi_10', 'khoi_11', 'khoi_12'].includes(body.grade) ? body.grade : 'khoi_12';
      const subject = String(body.subject || 'Lịch sử').trim();
      const icon = String(body.icon || 'book-open').trim();
      const color = String(body.color || 'teal').trim();

      if (!title) {
        return res.status(400).json({ success: false, serverTimeMs, message: 'Vui lòng đặt tên cho bài học!' });
      }

      if (body.isCustomSubject && subject) {
        const curCustom = Array.isArray(state.settings.customSubjects) ? state.settings.customSubjects : [];
        if (!curCustom.some(x => x.toLowerCase() === subject.toLowerCase())) {
          state.settings.customSubjects = [...curCustom, subject].slice(0, 30);
        }
      }

      const lessonId = body.lessonId || ('ls_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6));
      const existingIdx = state.lessons.findIndex(l => l.id === lessonId);

      if (!isAdmin && existingIdx >= 0) {
        const existingLesson = state.lessons[existingIdx];
        if (normClass(existingLesson.createdByClass) !== normClass(creatorClass)) {
          return res.status(403).json({ success: false, serverTimeMs, message: 'Em chỉ có thể bổ sung câu hỏi vào bài học của lớp mình!' });
        }
        if (state.settings.lockAllIcons || existingLesson.locked) {
          return res.status(403).json({ success: false, serverTimeMs, message: 'Bài học này đang bị Giáo viên khóa, không thể bổ sung thêm!' });
        }
      }

      const lessonMeta = {
        id: lessonId,
        grade,
        title,
        subject,
        icon,
        color,
        createdBy: existingIdx >= 0 ? state.lessons[existingIdx].createdBy : creatorName,
        createdByClass: existingIdx >= 0 ? state.lessons[existingIdx].createdByClass : creatorClass,
        targetClass: existingIdx >= 0 ? (state.lessons[existingIdx].targetClass || targetClass) : targetClass,
        createdAt: existingIdx >= 0 ? state.lessons[existingIdx].createdAt : serverTimeMs,
        updatedAt: serverTimeMs,
        questionCount: questions.length,
        locked: existingIdx >= 0 ? Boolean(state.lessons[existingIdx].locked) : false
      };

      await saveLessonDetail(lessonId, { ...lessonMeta, questions });

      if (existingIdx >= 0) state.lessons[existingIdx] = lessonMeta;
      else state.lessons.unshift(lessonMeta);

      await saveState(state, sha, `Save lesson: ${title}`);

      const visibleLessons = isAdmin
        ? state.lessons
        : state.lessons.filter(l => isLessonVisibleToStudentClass(l, creatorClass));

      return res.status(200).json({
        success: true,
        serverTimeMs,
        settings: publicSettings(state.settings),
        lesson: lessonMeta,
        lessons: visibleLessons
      });
    }

    // 4. Xóa bài học (icon) — CHỈ dành cho HS được cấp quyền chụp và chỉ xóa bài của lớp mình
    if (action === 'student_delete_lesson') {
      const { state, sha } = await loadState();
      const appAccess = evaluateAppAccess(state.settings, serverTimeMs);
      if (!appAccess.allowed) {
        return res.status(200).json({ success: false, lockedByTime: true, serverTimeMs, message: appAccess.reason });
      }

      const student = findStudent(state, body.name, body.class);
      if (!student) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Học sinh không có trong danh sách!' });
      }
      if (!student.canCapture) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Chỉ học sinh được Giáo viên cấp quyền chụp mới có quyền xóa icon bài học!' });
      }
      const devCheck = checkStudentDeviceAccess(student, String(body.deviceId || '').trim());
      if (!devCheck.ok) {
        return res.status(403).json({ success: false, deviceLimitExceeded: true, serverTimeMs, message: devCheck.message });
      }

      const lid = String(body.lessonId || '').trim();
      const target = state.lessons.find(l => l.id === lid);
      if (!target) {
        return res.status(404).json({ success: false, serverTimeMs, message: 'Không tìm thấy bài học cần xóa.' });
      }
      if (normClass(target.createdByClass) !== normClass(student.class)) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Em chỉ có thể xóa icon do học sinh trong lớp mình tạo!' });
      }
      if (state.settings.lockAllIcons || target.locked) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Bài học đang bị Giáo viên khóa, không thể xóa!' });
      }

      state.lessons = state.lessons.filter(l => l.id !== lid);
      await deleteLessonDetail(lid).catch(() => {});
      await saveState(state, sha, `Student ${student.name} deleted lesson ${lid}`);

      const classLessons = state.lessons.filter(l => isLessonVisibleToStudentClass(l, student.class));
      return res.status(200).json({
        success: true,
        serverTimeMs,
        lessons: classLessons
      });
    }

    // 4b. Chuyển tiếp (sao chép hoặc chuyển hẳn) bài học sang lớp khác — CHỈ dành cho HS được Admin cấp quyền chụp + chuyển tiếp
    if (action === 'student_forward_lesson') {
      const { state, sha } = await loadState();
      const appAccess = evaluateAppAccess(state.settings, serverTimeMs);
      if (!appAccess.allowed) {
        return res.status(200).json({ success: false, lockedByTime: true, serverTimeMs, message: appAccess.reason });
      }

      const student = findStudent(state, body.name, body.class);
      if (!student) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Học sinh không có trong danh sách!' });
      }
      if (!student.canCapture || !student.canForward) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Em chưa được Giáo viên cấp quyền chuyển tiếp đề sang lớp khác!' });
      }
      const devCheck = checkStudentDeviceAccess(student, String(body.deviceId || '').trim());
      if (!devCheck.ok) {
        return res.status(403).json({ success: false, deviceLimitExceeded: true, serverTimeMs, message: devCheck.message });
      }

      const lid = String(body.lessonId || '').trim();
      const destClassRaw = String(body.destClass || '').trim();
      const destClass = destClassRaw.toUpperCase() === 'ALL' ? 'ALL' : normClass(destClassRaw);
      const mode = body.mode === 'move' ? 'move' : 'copy';

      if (!destClass) {
        return res.status(400).json({ success: false, serverTimeMs, message: 'Vui lòng chọn lớp nhận bài!' });
      }
      if (destClass !== 'ALL' && destClass === normClass(student.class)) {
        return res.status(400).json({ success: false, serverTimeMs, message: 'Lớp nhận phải khác lớp hiện tại!' });
      }

      const targetIdx = state.lessons.findIndex(l => l.id === lid);
      if (targetIdx < 0) {
        return res.status(404).json({ success: false, serverTimeMs, message: 'Không tìm thấy bài học cần chuyển tiếp.' });
      }
      const orig = state.lessons[targetIdx];
      if (!isLessonVisibleToStudentClass(orig, student.class)) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Em không có quyền chuyển tiếp bài học của lớp khác!' });
      }
      if (state.settings.lockAllIcons || orig.locked) {
        return res.status(403).json({ success: false, serverTimeMs, message: 'Bài học đang bị Giáo viên khóa!' });
      }

      // Tự động cập nhật khối theo tên lớp đích (VD: 11A1 -> khoi_11) nếu có
      let nextGrade = orig.grade;
      const gMatch = destClass.match(/10|11|12/);
      if (gMatch) nextGrade = 'khoi_' + gMatch[0];

      if (mode === 'move') {
        if (normClass(orig.createdByClass) !== normClass(student.class)) {
          return res.status(403).json({ success: false, serverTimeMs, message: 'Chỉ có thể chuyển hẳn bài do lớp mình tạo. Hãy chọn chế độ Sao chép sang lớp đích!' });
        }
        state.lessons[targetIdx] = {
          ...orig,
          grade: nextGrade,
          createdByClass: destClass === 'ALL' ? 'ADMIN' : destClass,
          targetClass: destClass,
          forwardedFrom: student.class,
          forwardedBy: student.name,
          updatedAt: serverTimeMs
        };
        await saveState(state, sha, `Student ${student.name} moved lesson ${lid} to ${destClass}`);
      } else {
        const detail = await loadLessonDetail(lid);
        if (!detail || !Array.isArray(detail.questions)) {
          return res.status(404).json({ success: false, serverTimeMs, message: 'Không đọc được nội dung câu hỏi của bài học này.' });
        }
        const newId = 'ls_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        const clonedMeta = {
          ...orig,
          id: newId,
          grade: nextGrade,
          createdByClass: destClass === 'ALL' ? 'ADMIN' : destClass,
          targetClass: destClass,
          forwardedFrom: student.class,
          forwardedBy: student.name,
          createdAt: serverTimeMs,
          updatedAt: serverTimeMs
        };
        await saveLessonDetail(newId, { ...detail, id: newId, updatedAt: serverTimeMs });
        state.lessons.unshift(clonedMeta);
        await saveState(state, sha, `Student ${student.name} forwarded lesson ${lid} to ${destClass}`);
      }

      const classLessons = state.lessons.filter(l => isLessonVisibleToStudentClass(l, student.class));
      return res.status(200).json({
        success: true,
        serverTimeMs,
        lessons: classLessons,
        message: mode === 'move'
          ? `Đã chuyển hẳn bài "${orig.title}" sang lớp ${destClass === 'ALL' ? 'tất cả các lớp' : destClass}!`
          : `Đã chuyển tiếp bài "${orig.title}" sang lớp ${destClass === 'ALL' ? 'tất cả các lớp' : destClass}!`
      });
    }

    // ============== CÁC HÀNH ĐỘNG CỦA ADMIN ==============
    if (action.startsWith('admin_')) {
      const providedPwd = String(body.adminPassword || '').trim();
      if (providedPwd !== getAdminPassword()) {
        return res.status(401).json({ success: false, serverTimeMs, message: 'Mật khẩu Admin không chính xác!' });
      }

      const { state, sha } = await loadState();

      if (action === 'admin_login' || action === 'admin_get_state') {
        return res.status(200).json({
          success: true,
          serverTimeMs,
          appAccess: evaluateAppAccess(state.settings, serverTimeMs),
          state,
          storageStatus: getStorageStatus()
        });
      }

      if (action === 'admin_add_class') {
        const cls = normClass(body.className);
        if (!cls) return res.status(400).json({ success: false, message: 'Tên lớp không hợp lệ.' });
        if (!state.classes.includes(cls)) {
          state.classes.push(cls);
          state.classes.sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
          await saveState(state, sha, `Add class ${cls}`);
        }
        return res.status(200).json({ success: true, serverTimeMs, state });
      }

      // Xóa lớp -> LUÔN xóa tất cả học sinh thuộc lớp đó
      if (action === 'admin_delete_class') {
        const cls = normClass(body.className);
        const removedCount = state.students.filter(s => normClass(s.class) === cls).length;
        state.classes = state.classes.filter(c => normClass(c) !== cls);
        state.students = state.students.filter(s => normClass(s.class) !== cls);
        await saveState(state, sha, `Delete class ${cls} and ${removedCount} students`);
        return res.status(200).json({ success: true, serverTimeMs, removedStudents: removedCount, state });
      }

      if (action === 'admin_add_students') {
        const cls = normClass(body.className);
        const names = Array.isArray(body.names) ? body.names : [];
        const defaultMaxDevices = parseMaxDevices(body.maxDevices !== undefined ? body.maxDevices : 2);
        if (!cls) return res.status(400).json({ success: false, message: 'Vui lòng chọn hoặc nhập tên lớp.' });

        if (!state.classes.includes(cls)) {
          state.classes.push(cls);
          state.classes.sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
        }

        let added = 0;
        let skipped = 0;
        for (const rawName of names) {
          const cn = cleanName(rawName);
          if (!cn || cn.length < 2) continue;
          const exists = state.students.some(s => normName(s.name) === normName(cn) && normClass(s.class) === cls);
          if (exists) {
            skipped++;
            continue;
          }
          state.students.push({
            id: 'st_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
            name: cn,
            class: cls,
            maxDevices: defaultMaxDevices,
            devices: [],
            canCapture: false
          });
          added++;
        }

        state.students = sortStudentsList(state.students);
        await saveState(state, sha, `Add ${added} students to ${cls}`);
        return res.status(200).json({ success: true, serverTimeMs, added, skipped, state });
      }

      if (action === 'admin_update_student') {
        const st = state.students.find(s => s.id === body.studentId);
        if (!st) return res.status(404).json({ success: false, message: 'Không tìm thấy học sinh.' });

        if (body.op === 'toggle_capture') {
          st.canCapture = !st.canCapture;
          if (!st.canCapture) st.canForward = false;
        } else if (body.op === 'toggle_forward') {
          st.canForward = !st.canForward;
          if (st.canForward) st.canCapture = true;
        } else if (body.op === 'increase_device') {
          st.maxDevices = parseMaxDevices(st.maxDevices) + 1;
        } else if (body.op === 'decrease_device') {
          // Cho phép giảm xuống 0 thiết bị để chặn truy cập hoàn toàn khi cần
          st.maxDevices = Math.max(0, parseMaxDevices(st.maxDevices) - 1);
        } else if (body.op === 'reset_devices') {
          st.devices = [];
        } else if (body.op === 'delete') {
          state.students = state.students.filter(s => s.id !== body.studentId);
        } else if (body.op === 'edit') {
          if (body.name) st.name = cleanName(body.name);
          if (body.class) st.class = normClass(body.class);
        }

        state.students = sortStudentsList(state.students);
        await saveState(state, sha, `Update student ${body.studentId} (${body.op})`);
        return res.status(200).json({ success: true, serverTimeMs, state });
      }

      if (action === 'admin_bulk_class_action') {
        const cls = normClass(body.className);
        const op = body.op;
        state.students.forEach(s => {
          if (cls && cls !== 'ALL' && normClass(s.class) !== cls) return;
          if (op === 'grant_capture_all') s.canCapture = true;
          else if (op === 'revoke_capture_all') { s.canCapture = false; s.canForward = false; }
          else if (op === 'reset_devices_all') s.devices = [];
        });
        await saveState(state, sha, `Bulk action ${op} on ${cls || 'ALL'}`);
        return res.status(200).json({ success: true, serverTimeMs, state });
      }

      if (action === 'admin_save_settings') {
        const incoming = body.settings || {};
        if (incoming.appTitle !== undefined) state.settings.appTitle = String(incoming.appTitle).trim() || NEW_APP_TITLE;
        if (incoming.schoolName !== undefined) state.settings.schoolName = String(incoming.schoolName).trim();
        if (incoming.teacherName !== undefined) state.settings.teacherName = String(incoming.teacherName).trim();
        if (incoming.manualLocked !== undefined) state.settings.manualLocked = Boolean(incoming.manualLocked);
        if (incoming.lockAllIcons !== undefined) state.settings.lockAllIcons = Boolean(incoming.lockAllIcons);
        if (incoming.scheduleEnabled !== undefined) state.settings.scheduleEnabled = Boolean(incoming.scheduleEnabled);
        if (incoming.openAtMs !== undefined) state.settings.openAtMs = incoming.openAtMs ? Number(incoming.openAtMs) : null;
        if (incoming.closeAtMs !== undefined) state.settings.closeAtMs = incoming.closeAtMs ? Number(incoming.closeAtMs) : null;

        await saveState(state, sha, 'Update app settings & schedule');
        return res.status(200).json({
          success: true,
          serverTimeMs,
          appAccess: evaluateAppAccess(state.settings, serverTimeMs),
          state
        });
      }

      if (action === 'admin_toggle_lesson_lock') {
        if (body.lockAll !== undefined) {
          state.settings.lockAllIcons = Boolean(body.lockAll);
          await saveState(state, sha, `Set lockAllIcons = ${state.settings.lockAllIcons}`);
        } else if (body.lessonId) {
          const ls = state.lessons.find(l => l.id === body.lessonId);
          if (!ls) return res.status(404).json({ success: false, message: 'Không tìm thấy bài học.' });
          ls.locked = !ls.locked;
          await saveState(state, sha, `Toggle lock lesson ${ls.id}`);
        }
        return res.status(200).json({ success: true, serverTimeMs, state });
      }

      if (action === 'admin_delete_lesson') {
        const lid = body.lessonId;
        state.lessons = state.lessons.filter(l => l.id !== lid);
        await deleteLessonDetail(lid).catch(() => {});
        await saveState(state, sha, `Delete lesson ${lid}`);
        return res.status(200).json({ success: true, serverTimeMs, state });
      }

      return res.status(400).json({ success: false, message: 'Hành động Admin không hợp lệ.' });
    }

    return res.status(400).json({ success: false, message: 'Action không được hỗ trợ.' });
  } catch (err) {
    return res.status(500).json({
      success: false,
      serverTimeMs,
      message: 'Lỗi máy chủ: ' + (err.message || String(err))
    });
  }
};
