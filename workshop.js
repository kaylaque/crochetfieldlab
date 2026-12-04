// crochet.py workshop mode.
// Camera -> MediaPipe Hand Landmarker (JS) -> check_pose() in rules.py (Python via Pyodide) -> pixel UI.
// Progress for chains and cleared levels is written into the main course's storage so "My journal" keeps it.

// 0.10.22 (used by the main course) is not published on npm, so the CDN 404s. 0.10.35 is the newest 0.10.x.
const TASKS_VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35';
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const PYODIDE = 'https://cdn.jsdelivr.net/npm/pyodide@314.0.8/';

const COURSE_STORE = 'crochet-field-lab-progress-v1'; // shared with app.js (journal)
const WORKSHOP_STORE = 'crochetpy-workshop-v1';       // player name, hand, level
const HOLD_MS = 3000;          // pose must stay OK this long
const GRACE_MS = 600;          // short detection drop-outs (a lost frame) don't reset the hold
const TRACK_EVERY_MS = 100;    // ~10 checks per second
const CHAIN_TARGET = 11;
// Open workshop.html?kalibrasi to show the exact values rules.py checks (for tuning thresholds).
const CALIBRATE = /[?&]kalibrasi\b/.test(globalThis.location?.search || '');

// MediaPipe labels handedness as if the image were a mirrored selfie.
// Our preview is NOT mirrored, so a label of "Left" usually means the person's right hand.
// Verify with a real camera on workshop laptops; flip this if the dominant hand is picked wrong.
const HANDEDNESS_IS_SELFIE = true;

const LEVELS = [
  { name: 'HALO TANGAN!', sub: 'Angkat tangan ke kamera', coach: false,
    help: 'Angkat kedua tangan ke depan kamera sampai muncul "TANGAN TERDETEKSI".' },
  { name: 'PEGANG HAKPEN', sub: 'Posisi siap bikin simpul', coach: false,
    help: 'Pegang hakpen di tangan utama, jepit di antara jempol dan telunjuk seperti memegang pensil.' },
  { name: 'SLIP KNOT', sub: 'Simpul awal', coach: true,
    help: 'Ikuti coach membuat simpul awal. Tahan posisi, lalu tunjukkan simpulnya ke coach.' },
  { name: 'CHAIN STITCH', sub: 'Gerakan rantai', coach: true,
    help: 'Kaitkan benang (yarn over), tarik melewati loop. Ulangi pelan-pelan.' },
  { name: '11 CHAINS', sub: 'Fondasi', coach: true, chains: true,
    help: 'Buat 11 chain. Tekan +1 tiap satu chain jadi. Coach mengecek di akhir.' },
  { name: 'SINGLE CROCHET', sub: 'Bonus stage', coach: true,
    help: 'Bonus! Tusuk ke chain kedua dari hakpen, yarn over, tarik, yarn over, tarik lewat dua loop.' },
];
// The camera-check level offers materials preparation, not a hand-detection demo.
const VIDEO_LESSONS = [0, 2, 1, 3, 4, 5];
let videoLevel = null;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// ---------- storage ----------
function readJSON(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function writeJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked: keep going */ } }

let player = readJSON(WORKSHOP_STORE, { name: '', hand: 'right', level: 0 });
const savePlayer = () => writeJSON(WORKSHOP_STORE, player);

function courseState() { return readJSON(COURSE_STORE, {}) || {}; }
function journal(title, detail = '') {
  const s = courseState();
  s.events = Array.isArray(s.events) ? s.events : [];
  s.events.unshift({ title, detail, at: new Date().toISOString() });
  s.events = s.events.slice(0, 180);
  s.lastSaved = new Date().toISOString();
  writeJSON(COURSE_STORE, s);
}
function getChains() { return Math.max(0, Number(courseState().chains) || 0); }
function setChains(n) {
  const s = courseState();
  s.chains = Math.max(0, n);
  s.lastSaved = new Date().toISOString();
  writeJSON(COURSE_STORE, s);
}

// ---------- rules engine (Python first, JS fallback) ----------
let pyodide = null;
let pyCheck = null;
let defaultRules = '';
let engine = 'loading';

async function loadRulesSource() {
  try { const r = await fetch('rules.py', { cache: 'no-cache' }); if (r.ok) return await r.text(); } catch { /* offline */ }
  return '';
}

const PARAM_START = '# === PARAMETER ===';
const PARAM_END = '# === END PARAMETER ===';
let defaultParams = '';

function extractParams(src) {
  const a = src.indexOf(PARAM_START), b = src.indexOf(PARAM_END);
  if (a < 0 || b < 0) return '';
  return src.slice(a + PARAM_START.length, b).trim() + '\n';
}

async function startPython() {
  defaultRules = await loadRulesSource();
  defaultParams = extractParams(defaultRules);
  $('rulesFull').textContent = defaultRules || '(rules.py tidak bisa dimuat)';
  const saved = readJSON(WORKSHOP_STORE + '-params-v2', null); // v2: editor now holds only TOLERANSI
  $('rulesEditor').value = typeof saved === 'string' && saved.trim() ? saved : defaultParams;
  try {
    const { loadPyodide } = await import(PYODIDE + 'pyodide.mjs');
    pyodide = await loadPyodide({ indexURL: PYODIDE });
    runRules($('rulesEditor').value, true);
  } catch (err) {
    engine = 'js';
    $('engineStatus').textContent = 'Python gagal dimuat, pakai aturan cadangan (JS). ' + (err?.message || '');
    $('runButton').disabled = true;
  }
}

// Runs the full rules.py, then the participant's parameter block on top of it.
// check_pose() reads the module globals at call time, so new numbers take effect immediately.
function runRules(params, silent = false) {
  if (!pyodide) return;
  try {
    const ns = pyodide.toPy({});
    pyodide.runPython(defaultRules, { globals: ns });
    pyodide.runPython(params, { globals: ns });
    const fn = ns.get('check_pose');
    if (!fn) throw new Error('Fungsi check_pose() tidak ditemukan.');
    if (pyCheck) pyCheck.destroy();
    pyCheck = fn;
    const tol = ns.get('TOLERANSI');
    tolerance = typeof tol === 'number' && tol > 0 ? tol : 1;
    ns.destroy();
    engine = 'python';
    $('engineStatus').textContent = 'Aturan jalan di Python 🐍 (rules.py)';
    if (!silent) { $('rulesMessage').textContent = 'Angka baru dipakai! ✓'; writeJSON(WORKSHOP_STORE + '-params-v2', params); }
  } catch (err) {
    const last = String(err?.message || err).trim().split('\n').filter(Boolean).pop();
    $('rulesMessage').textContent = 'Ups, ada error: ' + last + ' — angka lama tetap dipakai.';
  }
}

// Same logic as rules.py, used only if Python cannot load.
function jsCheck(level, hands) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (level === 0) return hands.length >= 2 ? [true, 'Dua tangan terdeteksi!', [0]] : [false, `Angkat kedua tangan ke kamera (${hands.length}/2)`, [0]];
  if (!hands.length) return [false, 'Tangan belum terlihat di kamera', []];
  if (level >= 2) return hands.length < 2 ? [false, 'Pastikan kedua tangan terlihat di kamera', [0]] : [true, 'Posisi sesuai panduan! Tunjukkan hasilnya ke coach', [4, 8]];
  const t = hands[0];
  const ratio = d(t[4], t[8]) / (d(t[0], t[9]) || 1e-6);
  return ratio > 0.35 ? [false, 'Dekatkan jempol ke telunjuk, jepit hakpennya', [4, 8]] : [true, 'Posisi sesuai panduan!', [4, 8]];
}

function checkPose(level, hands) {
  if (engine === 'python' && pyCheck) {
    let pyHands = null; let res = null;
    try {
      pyHands = pyodide.toPy(hands);
      res = pyCheck(level, pyHands);
      const [ok, msg, pts] = res.toJs();
      return [Boolean(ok), String(msg), Array.from(pts || [])];
    } catch (err) {
      const last = String(err?.message || err).trim().split('\n').filter(Boolean).pop();
      return [false, 'Error di rules.py: ' + last, []];
    } finally { pyHands?.destroy?.(); res?.destroy?.(); }
  }
  return jsCheck(level, hands);
}

// ---------- camera + hand tracking ----------
let landmarker = null;
let stream = null;
let rafId = 0;
let lastRun = 0;
let lastVideoTime = -1;
let holdStart = 0;
let holdDone = false;
let lastOkAt = 0;

// Load order: vendored copy in this repo first (no CDN needed), then jsDelivr.
const visionSources = () => [
  { bundle: new URL('vendor/mediapipe/vision_bundle.mjs', location.href).href, wasm: new URL('vendor/mediapipe/wasm', location.href).href },
  { bundle: TASKS_VISION + '/vision_bundle.mjs', wasm: TASKS_VISION + '/wasm' },
];
const MODEL_SOURCES = ['vendor/mediapipe/hand_landmarker.task', HAND_MODEL];
let visionFiles = null;
let visionModule = null;
let delegate = 'GPU';
let detectErrors = 0;

async function loadVision() {
  let lastErr;
  for (const src of visionSources()) {
    try {
      visionModule = await import(src.bundle);
      visionFiles = await visionModule.FilesetResolver.forVisionTasks(src.wasm);
      return;
    } catch (err) { lastErr = err; }
  }
  throw lastErr || new Error('Library MediaPipe tidak bisa dimuat');
}

async function modelPath() {
  for (const url of MODEL_SOURCES) {
    try { const r = await fetch(url, { method: 'HEAD' }); if (r.ok) return url; } catch { /* try next */ }
  }
  return HAND_MODEL;
}

// A GPU landmarker can be created and still fail on the first frame (blocked WebGL,
// hardware acceleration off, some integrated GPUs). Warm it up on a blank canvas first.
function warmUp(lm) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  c.getContext('2d').fillRect(0, 0, 64, 64);
  lm.detectForVideo(c, performance.now());
}

async function createLandmarker(useDelegate) {
  const lm = await visionModule.HandLandmarker.createFromOptions(visionFiles, {
    baseOptions: { modelAssetPath: await modelPath(), delegate: useDelegate },
    runningMode: 'VIDEO', numHands: 2,
    minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4,
  });
  warmUp(lm);
  return lm;
}

async function loadLandmarker() {
  if (!visionModule) await loadVision();
  const forceCpu = new URLSearchParams(location.search).has('cpu');
  if (!forceCpu) {
    try { delegate = 'GPU'; const lm = await createLandmarker('GPU'); showDelegate(); return lm; } catch { /* fall back */ }
  }
  delegate = 'CPU';
  const lm = await createLandmarker('CPU');
  showDelegate();
  return lm;
}

async function switchToCpu() {
  if (delegate === 'CPU') return;
  try { landmarker?.close?.(); } catch { /* ignore */ }
  landmarker = null;
  delegate = 'CPU';
  landmarker = await createLandmarker('CPU');
  detectErrors = 0;
  showDelegate();
}

function showDelegate() {
  const py = engine === 'python' ? 'Aturan jalan di Python 🐍 (rules.py)' : $('engineStatus').textContent.split(' · ')[0];
  $('engineStatus').textContent = `${py} · Deteksi tangan: ${delegate}`;
}

async function startCamera() {
  $('cameraButton').disabled = true;
  $('statusText').textContent = 'Menyalakan kamera…';
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } });
    const video = $('cameraVideo');
    video.srcObject = stream;
    await video.play();
    $('cameraPlaceholder').hidden = true;
    $('livePill').hidden = false;
    $('statusText').textContent = 'Memuat pendeteksi tangan…';
    landmarker = landmarker || await loadLandmarker();
    $('statusText').textContent = 'Siap! Ikuti petunjuk level.';
    loop();
  } catch (err) {
    $('cameraButton').disabled = false;
    $('statusText').textContent = err?.name === 'NotAllowedError'
      ? 'Izin kamera ditolak. Izinkan kamera di pengaturan browser, lalu coba lagi.'
      : 'Kamera/pendeteksi gagal: ' + (err?.message || 'error tidak dikenal') + '. Coba matikan adblock, atau buka link ini dengan ?cpu di akhir.';
  }
}

function orderHands(result) {
  const hands = (result.landmarks || []).map((h, i) => {
    let label = result.handedness?.[i]?.[0]?.categoryName || '';
    if (HANDEDNESS_IS_SELFIE) label = label === 'Left' ? 'Right' : label === 'Right' ? 'Left' : label;
    return { pts: h.map((p) => [p.x, p.y, p.z]), side: label.toLowerCase() };
  });
  hands.sort((a, b) => (b.side === player.hand) - (a.side === player.hand));
  return hands;
}

function loop() {
  rafId = requestAnimationFrame(loop);
  const now = performance.now();
  const video = $('cameraVideo');
  if (!landmarker || now - lastRun < TRACK_EVERY_MS || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastRun = now; lastVideoTime = video.currentTime;
  let result;
  try { result = landmarker.detectForVideo(video, now); detectErrors = 0; }
  catch {
    detectErrors += 1;
    if (detectErrors >= 3 && delegate === 'GPU') { const lm = landmarker; landmarker = null; switchToCpu().catch(() => { landmarker = lm; }); }
    return;
  }
  const hands = orderHands(result);
  // Calibration mode always checks the PEGANG HAKPEN rule and never changes levels.
  const [ok, msg, pts] = checkPose(CALIBRATE ? calibLevel : player.level, hands.map((h) => h.pts));
  if (recording) recording.frames.push({ t: Math.round(now - recording.start), hands: hands.map((h) => ({ side: h.side, pts: h.pts.map((p) => p.map((v) => +v.toFixed(4))) })) });
  draw(hands, pts, ok);
  updateStatus(ok, msg, hands, pts, now);
}

function draw(hands, highlight, ok) {
  const canvas = $('handOverlay');
  const box = $('cameraBox').getBoundingClientRect();
  const video = $('cameraVideo');
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = box.width * dpr; canvas.height = box.height * dpr;
  const ctx = canvas.getContext('2d');
  if (!video.videoWidth) return;
  const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
  const w = video.videoWidth * scale, h = video.videoHeight * scale;
  const dx = (canvas.width - w) / 2, dy = (canvas.height - h) / 2;
  const P = (p) => [dx + p[0] * w, dy + p[1] * h];
  const LINKS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  hands.forEach((hand, hi) => {
    ctx.strokeStyle = '#FFD6E8'; ctx.lineWidth = 3 * dpr;
    for (const [a, b] of LINKS) { const p = P(hand.pts[a]), q = P(hand.pts[b]); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
    hand.pts.forEach((pt, i) => {
      const hot = (hi === 0 && highlight.includes(i)) || (hi === 1 && checkLevel() >= 1 && [4, 8, 12].includes(i));
      const s = (hot ? 12 : 8) * dpr; const [x, y] = P(pt);
      ctx.fillStyle = hot ? (ok ? '#7FE08F' : '#FFC23D') : '#FFFFFF';
      ctx.fillRect(Math.round(x - s / 2), Math.round(y - s / 2), s, s);
    });
  });
}

// Same numbers rules.py compares against JARAK_MAKS and SUDUT_MIN.
function measure(t) {
  const d2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const rasio = d2(t[4], t[8]) / (d2(t[0], t[9]) || 1e-6);
  const v1 = [t[5][0] - t[6][0], t[5][1] - t[6][1]], v2 = [t[8][0] - t[6][0], t[8][1] - t[6][1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / ((Math.hypot(...v1) * Math.hypot(...v2)) || 1e-6);
  const tekuk = 180 - Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  return { rasio, tekuk };
}

const checkLevel = () => (CALIBRATE ? calibLevel : player.level);

// Yarn hand: thumb (4) to middle finger (12) pinch, and index bend.
function measureYarn(t) {
  const d2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const { tekuk } = measure(t);
  return { jepit: d2(t[4], t[12]) / (d2(t[0], t[9]) || 1e-6), tekukB: tekuk };
}

function updateStatus(ok, msg, hands, pts, now) {
  if (CALIBRATE) {
    if (hands.length) { calibBuffer.push({ ...measure(hands[0].pts), ...(hands[1] ? measureYarn(hands[1].pts) : {}), t: now }); }
    calibBuffer = calibBuffer.filter((s) => now - s.t < 600);
  }
  const rule = $('activeRule');
  rule.replaceChildren(el('span', ok ? 'tag-ok' : 'tag-bad', ok ? '[OK] ' : '[!!] '), document.createTextNode(msg));
  const status = $('statusText');
  status.textContent = msg.toUpperCase();
  status.className = 'status ' + (ok ? 'ok' : 'bad');

  const toast = $('toast');
  if (!CALIBRATE && player.level === 0 && hands.length) { toast.hidden = false; toast.textContent = `TANGAN TERDETEKSI! ${Math.min(2, hands.length)}/2 ${hands.length >= 2 ? '✓' : ''}`; }
  else toast.hidden = true;

  const metric = $('metricPill');
  if (hands.length && pts.length >= 2) {
    const t = hands[0].pts; const a = t[pts[0]], b = t[pts[1]];
    metric.hidden = false;
    if (CALIBRATE) {
      const { rasio, tekuk } = measure(t);
      let txt = `HAKPEN R ${rasio.toFixed(2)} · T ${tekuk.toFixed(0)}°`;
      if (hands[1]) { const y = measureYarn(hands[1].pts); txt += ` | BENANG J ${y.jepit.toFixed(2)} · T ${y.tekukB.toFixed(0)}°`; }
      metric.textContent = txt;
    } else {
      metric.textContent = `TITIK ${pts[0]} ↔ ${pts[1]} = ${Math.hypot(a[0] - b[0], a[1] - b[1]).toFixed(2)}`;
    }
  } else metric.hidden = true;

  if (updateSteps(ok, msg, hands, now)) return;
  if (CALIBRATE || holdDone) return;
  if (ok) { holdStart = holdStart || now; lastOkAt = now; }
  else if (now - lastOkAt > GRACE_MS) { holdStart = 0; }
  const progress = holdStart ? Math.min(1, (now - holdStart) / HOLD_MS) : 0;
  setHold(progress);
  if (progress >= 1) {
    holdDone = true;
    if (LEVELS[player.level].coach) {
      $('coachButton').disabled = false;
      $('coachHint').textContent = 'Mantap! Panggil helper untuk cek, lalu helper tekan COACH OK dan isi sandinya.';
    } else levelUp();
  }
}

function setHold(progress) {
  const filled = Math.round(progress * 5);
  [...$('holdBar').children].forEach((c, i) => c.classList.toggle('on', i < filled));
  $('holdBar').setAttribute('aria-valuenow', String(filled));
}

// ---------- mode langkah: sub-step matching from the coach's recordings ----------
// steps.json is built by scripts/build_steps.py. A live pose counts as the current
// sub-step when it is within that step's limit x TOLERANSI AND closer to it than to
// any other sub-step of the same level. Sub-steps must be done in order.
const STEP_HOLD_MS = 800;
// Sub-step matching was not reliable enough in testing, so by default the sub-steps
// are only a guide and a helper passes the level. Open workshop.html?langkah to try it.
const STEP_MATCHING = /[?&]langkah\b/.test(globalThis.location?.search || '');
const helperCanPass = (lv) => lv >= 1 && lv < LEVELS.length;
let tolerance = 1;
let stepData = null;
let stepIndex = 0;
let stepHoldStart = 0;
let stepLastOk = 0;

async function loadSteps() {
  try {
    const r = await fetch('steps.json', { cache: 'no-cache' });
    if (!r.ok) return;
    const data = await r.json();
    for (const s of data.steps) if (s.examples) s.examples = s.examples.map((e) => Float32Array.from(e));
    stepData = data;
    if (!CALIBRATE && !$('gameScreen').hidden) renderSteps();
  } catch { stepData = null; }
}

const levelSteps = (lv) => (stepData?.steps || []).filter((s) => s.level === lv);
const activeSteps = (lv) => levelSteps(lv).filter((s) => !s.skip);

function poseVector(hands) {
  if (hands.length < 2) return null;
  const flip = player.hand === 'left' ? -1 : 1;   // examples were recorded right-handed
  const out = [];
  for (const h of hands.slice(0, 2)) {
    const p = h.pts; const s = Math.hypot(p[9][0] - p[0][0], p[9][1] - p[0][1]) || 1e-6;
    for (const q of p) out.push(flip * (q[0] - p[0][0]) / s, (q[1] - p[0][1]) / s);
  }
  const a = hands[0].pts, b = hands[1].pts; const s1 = Math.hypot(a[9][0] - a[0][0], a[9][1] - a[0][1]) || 1e-6;
  out.push(flip * (b[0][0] - a[0][0]) / s1, (b[0][1] - a[0][1]) / s1);
  return out;
}

function nearestDistance(step, v) {
  let best = Infinity;
  for (const e of step.examples) {
    let d = 0;
    for (let i = 0; i < e.length; i += 1) { const x = e[i] - v[i]; d += x * x; }
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

function matchStep(level, idx, v) {
  const steps = activeSteps(level);
  const target = steps[idx];
  if (!target || !v) return { ok: false, target };
  let nearest = null, nearestD = Infinity, targetD = Infinity;
  for (const s of steps) {
    const d = nearestDistance(s, v);
    if (s === target) targetD = d;
    if (d < nearestD) { nearestD = d; nearest = s; }
  }
  return { ok: targetD <= target.limit * tolerance && nearest === target, target, distance: targetD, limit: target.limit * tolerance };
}

function updateCoachLabel() {
  const steps = STEP_MATCHING && !CALIBRATE ? activeSteps(player.level) : [];
  $('coachButton').textContent = steps.length && !holdDone && stepIndex < steps.length ? 'LEWATI LANGKAH ⏭' : 'COACH OK ✓';
}

function renderSteps() {
  updateCoachLabel();
  const list = $('stepList');
  const all = levelSteps(player.level);
  list.hidden = CALIBRATE || !all.length;
  list.replaceChildren();
  const active = activeSteps(player.level);
  for (const s of all) {
    const i = active.indexOf(s);
    let state = '', mark = '○';
    if (STEP_MATCHING) {
      state = s.skip ? 'skip' : i < stepIndex ? 'done' : i === stepIndex ? 'now' : '';
      mark = { done: '✓', now: '▶', skip: '–' }[state] || '○';
    } else {
      mark = s.code || '•';   // guide only: show the sub-step code, no progress marks
    }
    const li = el('li', state);
    li.append(el('span', 'mark', mark), el('span', null, STEP_MATCHING && s.skip ? `${s.name} (contoh belum cukup, dicek coach)` : s.name.replace(/^\S+\s+/, '')));
    if (state === 'now') li.setAttribute('aria-current', 'step');
    list.append(li);
  }
}

function updateSteps(ok, msg, hands, now) {
  if (!STEP_MATCHING || CALIBRATE || holdDone) return false;
  const steps = activeSteps(player.level);
  if (!steps.length) return false;
  const status = $('statusText');
  const m = ok ? matchStep(player.level, stepIndex, poseVector(hands)) : { ok: false, target: steps[stepIndex] };
  if (m.ok) { stepHoldStart = stepHoldStart || now; stepLastOk = now; }
  else if (now - stepLastOk > GRACE_MS) stepHoldStart = 0;
  const part = stepHoldStart ? Math.min(1, (now - stepHoldStart) / STEP_HOLD_MS) : 0;
  setHold((stepIndex + part) / steps.length);
  if (!ok) { status.textContent = msg.toUpperCase(); status.className = 'status bad'; }
  else {
    status.textContent = (m.ok ? `✓ ${m.target.name}` : `LAKUKAN: ${m.target.name}`).toUpperCase();
    status.className = 'status ' + (m.ok ? 'ok' : 'bad');
  }
  if (part >= 1) {
    stepIndex += 1; stepHoldStart = 0;
    renderSteps();
    if (stepIndex >= steps.length) {
      holdDone = true; setHold(1);
      status.textContent = 'SEMUA LANGKAH SELESAI! PANGGIL HELPER.'; status.className = 'status ok';
      $('coachHint').textContent = 'Mantap! Panggil helper untuk cek, lalu helper tekan COACH OK dan isi sandinya.';
    }
  }
  return true;
}

// ---------- helper PIN for COACH OK ----------
// SHA-256 of 'crochetpy:' + PIN, so the PINs are not readable in the page source.
const HELPER_PINS = {
  '2b58b3f4cfd9d267d28bd340e07441bc3f0ae95ef6568832d7c807009871599d': 'KAYLA',
  '4980bb44b30148e3b9c57f7d955d565652f3449f66a4ca6bcfc5506266900879': 'SYIFA',
  'ce64a609b1d0fdce467ed390202ce7646220d88ce67eaedc6d688abbb0b3d430': 'ALFI',
  'ca261900f36bf60d784ad8e956e0f5b8de160591506e694af629b78e388bf09f': 'YESA',
  '25e46ca08044f624037b73fa605d2d7a2d8f48d5deb297b390a98e1bba16d035': 'MAI',
  '37235723c42afd9fa4a91833442a2cb8f474d0102ab8329d72464e46920ac507': 'FIFAH',
};

async function pinHelper(pin) {
  const data = new TextEncoder().encode('crochetpy:' + pin.trim().toLowerCase());
  const buf = await crypto.subtle.digest('SHA-256', data);
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return HELPER_PINS[hex] || null;
}

function openCoachModal() {
  if (!helperCanPass(player.level) && !holdDone) return;
  $('coachPin').value = ''; $('coachError').textContent = '';
  $('coachModal').hidden = false;
  $('coachPin').focus();
}

async function submitCoachPin(e) {
  e.preventDefault();
  let helper = null;
  try { helper = await pinHelper($('coachPin').value); } catch { helper = null; }
  if (!helper) { $('coachError').textContent = 'Sandi salah. Minta helper yang memasukkan ya!'; $('coachPin').select(); return; }
  $('coachModal').hidden = true;
  // In ?langkah mode a helper skips only the current sub-step; the level passes
  // once every sub-step is done (or skipped).
  const steps = STEP_MATCHING && !CALIBRATE ? activeSteps(player.level) : [];
  if (steps.length && !holdDone && stepIndex < steps.length) {
    journal('Workshop: langkah dilewati helper', `${player.name || 'Player'} · ${steps[stepIndex].name} · ${helper}`);
    stepIndex += 1; stepHoldStart = 0; stepLastOk = 0;
    if (stepIndex >= steps.length) {
      holdDone = true; setHold(1);
      $('statusText').textContent = 'SEMUA LANGKAH SELESAI! HELPER BISA TEKAN COACH OK.'; $('statusText').className = 'status ok';
    } else setHold(stepIndex / steps.length);
    renderSteps();
    return;
  }
  lastHelper = helper;
  levelUp();
}

let lastHelper = '';

// ---------- levels ----------
function renderCalibLevels() {
  const list = $('levelList'); list.replaceChildren();
  LEVELS.forEach((lv, i) => {
    const li = el('li');
    const b = el('button', 'level level-pick ' + (i === calibLevel ? 'now' : 'clear')); b.type = 'button';
    b.append(el('span', 'num', String(i)));
    const txt = el('span', 'txt');
    const count = calibSamples.filter((s) => (s.level ?? 1) === i).length;
    txt.append(el('span', null, lv.name), el('span', null, lv.sub), el('span', 'state', i === calibLevel ? `DIPILIH · ${count} FOTO` : `${count} FOTO`));
    b.append(txt);
    b.setAttribute('aria-pressed', String(i === calibLevel));
    b.addEventListener('click', () => { calibLevel = i; calibBuffer = []; renderSubsteps(); renderCalibLevels(); renderCalib(); });
    li.append(b); list.append(li);
  });
  $('hudLevel').textContent = `KALIBRASI · ${LEVELS[calibLevel].name}`;
}

function renderLevels() {
  if (CALIBRATE) { renderCalibLevels(); return; }
  const list = $('levelList'); list.replaceChildren();
  LEVELS.forEach((lv, i) => {
    const state = i < player.level ? 'clear' : i === player.level ? 'now' : 'lock';
    const li = el('li', 'level ' + state);
    li.append(el('span', 'num', String(i)));
    const txt = el('span', 'txt');
    txt.append(el('span', null, lv.name), el('span', null, lv.sub), el('span', 'state' + (state === 'now' ? ' blink' : ''), { clear: 'CLEAR!', now: 'MAIN SEKARANG', lock: 'TERKUNCI' }[state]));
    li.append(txt);
    if (state === 'now') li.setAttribute('aria-current', 'step');
    list.append(li);
  });
  const lv = LEVELS[Math.min(player.level, LEVELS.length - 1)];
  $('hudLevel').textContent = CALIBRATE ? 'KALIBRASI' : String(player.level);
  $('levelHelp').textContent = player.level >= LEVELS.length ? 'Semua level CLEAR! Kamu keren 🎉' : lv.help;
  showGuide(Math.min(player.level, LEVELS.length - 1));
  $('chainCard').hidden = !lv.chains;
  $('coachButton').disabled = !helperCanPass(player.level);
  const hasSteps = levelSteps(player.level).length > 0;
  $('coachHint').textContent = player.level === 0
    ? 'Level ini naik otomatis setelah kedua tangan terlihat 3 detik.'
    : player.level === 1
      ? 'Naik otomatis kalau posisi pegang hakpen pas 3 detik, atau minta helper meloloskan lewat COACH OK.'
      : (hasSteps && STEP_MATCHING
        ? 'Ikuti langkah di atas satu per satu. Helper bisa cek kapan saja lewat COACH OK.'
        : 'Ikuti panduan langkah di atas bareng helper. Kalau sudah, helper tekan COACH OK dan isi sandinya.');
  stepIndex = 0; stepHoldStart = 0; stepLastOk = 0;
  renderSteps();
  holdStart = 0; lastOkAt = 0; holdDone = player.level >= LEVELS.length; setHold(0);
  renderChains();
}


function showGuide(level) {
  $('workshopVideoUnavailable').hidden = level !== 0;
  $('workshopVideoControls').hidden = false;
  if (videoLevel === level) return;
  window.CourseVideo.openLesson(VIDEO_LESSONS[level]);
  videoLevel = level;
}

function renderChains() {
  const n = getChains();
  $('chainCount').textContent = String(n);
  $('hudChains').textContent = `${Math.min(n, 99)} / ${CHAIN_TARGET}`;
}

// After every level up TOLERANSI goes back to the default, so each level starts
// from the coach's setting and participants can tinker again.
function resetTolerance() {
  if (!defaultParams || $('rulesEditor').value.trim() === defaultParams.trim()) return;
  $('rulesEditor').value = defaultParams;
  try { localStorage.removeItem(WORKSHOP_STORE + '-params-v2'); } catch { /* ignore */ }
  runRules(defaultParams, true);
  $('rulesMessage').textContent = 'Level baru! TOLERANSI kembali ke 1.0. Silakan oprek lagi.';
}

function levelUp() {
  window.CourseVideo.pause();
  resetTolerance();
  const cleared = LEVELS[player.level];
  journal('Workshop: level CLEAR', `${player.name || 'Player'} · ${cleared.name}${lastHelper ? ' · dicek ' + lastHelper : ''}`);
  lastHelper = '';
  player.level += 1; savePlayer();
  $('levelUpCleared').textContent = `${cleared.name} CLEAR`;
  $('levelUpNext').textContent = player.level < LEVELS.length ? LEVELS[player.level].name : 'LAYAR SPESIAL!';
  $('levelUp').hidden = false;
  $('levelUpButton').focus();
}

// ---------- calibration (workshop.html?kalibrasi) ----------
const CALIB_STORE = WORKSHOP_STORE + '-calib';
let calibBuffer = [];
let calibLevel = 1; // phase being sampled in ?kalibrasi

// Sub-steps per phase for calibration recordings. Slip knot follows the coach's breakdown;
// other phases are placeholders until the coach names them (the text box overrides).
const SUBSTEPS = {
  0: ['0 dua tangan terangkat'],
  1: ['1 pegang hakpen'],
  2: ['2a renggangkan benang dengan dua tangan', '2b tangan kiri tahan 2 benang, telunjuk kanan tarik', '2c tangan kanan tarik benang pendek di tangan kiri', '2d tarik sampai jadi simpul'],
  3: ['3a yarn over (kait benang)', '3b tarik lewat loop'],
  4: ['4 ulangi chain sampai 11'],
  5: ['5a tusuk ke chain', '5b yarn over dan tarik', '5c yarn over dan tarik lewat 2 loop'],
};
const SUBSTEP_STORE = WORKSHOP_STORE + '-substeps';
let customSubsteps = readJSON(SUBSTEP_STORE, {}) || {};
const substepsFor = (lv) => [...(SUBSTEPS[lv] || []), ...(customSubsteps[lv] || [])];
function currentSubstep() { return $('substepSelect')?.value || ''; }
function renderSubsteps(select) {
  const sel = $('substepSelect'); if (!sel) return;
  const mine = new Set(customSubsteps[calibLevel] || []);
  sel.replaceChildren(...substepsFor(calibLevel).map((s) => { const o = el('option', null, mine.has(s) ? `${s} ★` : s); o.value = s; return o; }));
  if (select) sel.value = select;
  $('substepDel').disabled = !mine.has(sel.value);
}
function addSubstep() {
  const text = ($('substepCustom').value || '').trim().slice(0, 40);
  if (!text) return;
  const list = customSubsteps[calibLevel] = customSubsteps[calibLevel] || [];
  if (!substepsFor(calibLevel).includes(text)) list.push(text);
  writeJSON(SUBSTEP_STORE, customSubsteps);
  $('substepCustom').value = '';
  renderSubsteps(text);
}
function deleteSubstep() {
  const v = currentSubstep(); const list = customSubsteps[calibLevel] || [];
  if (!list.includes(v)) return;
  customSubsteps[calibLevel] = list.filter((s) => s !== v);
  writeJSON(SUBSTEP_STORE, customSubsteps);
  renderSubsteps();
}
let calibSamples = readJSON(CALIB_STORE, []) || [];
const saveCalib = () => writeJSON(CALIB_STORE, calibSamples);

function snapshotThumb() {
  const c = document.createElement('canvas'); c.width = 320; c.height = 180;
  const ctx = c.getContext('2d');
  const box = $('cameraBox');
  if (box.classList.contains('flipped')) { ctx.translate(320, 0); ctx.scale(-1, 1); }
  try { ctx.drawImage($('cameraVideo'), 0, 0, 320, 180); ctx.drawImage($('handOverlay'), 0, 0, 320, 180); } catch { /* no frame yet */ }
  try { return c.toDataURL('image/jpeg', 0.7); } catch { return ''; }
}

function calibShoot() {
  if (!stream) { $('calibStatus').textContent = 'Nyalakan kamera dulu.'; return; }
  let n = 2; $('calibShoot').disabled = true;
  $('calibStatus').textContent = `Tahan pose… ${n}`;
  const t = setInterval(() => {
    n -= 1;
    if (n > 0) { $('calibStatus').textContent = `Tahan pose… ${n}`; return; }
    clearInterval(t); $('calibShoot').disabled = false;
    if (!calibBuffer.length) { $('calibStatus').textContent = 'Tangan tidak terdeteksi. Coba lagi.'; return; }
    const avg = (k) => calibBuffer.reduce((s, x) => s + x[k], 0) / calibBuffer.length;
    const yarn = calibBuffer.filter((s) => s.jepit != null);
    const avgY = (k) => yarn.reduce((s, x) => s + x[k], 0) / yarn.length;
    calibSamples.push({
      id: Date.now(), level: calibLevel, substep: currentSubstep(), rasio: +avg('rasio').toFixed(3), tekuk: +avg('tekuk').toFixed(1), label: 'good',
      jepit: yarn.length ? +avgY('jepit').toFixed(3) : null, tekukB: yarn.length ? +avgY('tekukB').toFixed(1) : null, label2: yarn.length ? 'good' : null,
      img: snapshotThumb(),
    });
    saveCalib(); renderCalib(); renderCalibLevels();
    $('calibStatus').textContent = 'Tersimpan sebagai contoh BENAR! Kalau fotonya kurang pas, tekan HAPUS.';
  }, 1000);
}

// Grid search over both thresholds: maximise matching labels, a wrongly rejected
// correct pose costs double, ties go to the most lenient pair, then centre each
// threshold in the gap between correct and wrong poses.
function searchThresholds(good, bad, rKey, tKey, rMax = 0.9) {
  if (!good.length || !bad.length) return null;
  let best = null;
  for (let j = 15; j <= rMax * 100; j += 1) {
    for (let s = 0; s <= 60; s += 1) {
      const J = j / 100;
      const pass = (x) => x[rKey] <= J && x[tKey] >= s;
      const goodOk = good.filter(pass).length, badOk = bad.filter((x) => !pass(x)).length;
      const score = goodOk * 2 + badOk;
      if (!best || score > best.score || (score === best.score && (J > best.J || (J === best.J && s < best.s)))) best = { J, s, score, goodOk, badOk };
    }
  }
  const okGood = good.filter((x) => x[rKey] <= best.J && x[tKey] >= best.s);
  const maxGoodR = Math.max(...okGood.map((x) => x[rKey]), 0);
  const badAbove = bad.map((x) => x[rKey]).filter((r) => r > maxGoodR);
  if (badAbove.length) best.J = Math.min(best.J, (maxGoodR + Math.min(...badAbove)) / 2);
  best.J = Math.round(best.J * 100) / 100;
  const passGood = good.filter((x) => x[rKey] <= best.J && x[tKey] >= best.s);
  const minGoodT = passGood.length ? Math.min(...passGood.map((x) => x[tKey])) : best.s;
  const badBelow = bad.filter((x) => x[rKey] <= best.J && x[tKey] < minGoodT).map((x) => x[tKey]);
  if (badBelow.length) best.s = Math.max(best.s, Math.floor((Math.max(...badBelow) + minGoodT) / 2));
  return { ...best, good: good.length, bad: bad.length };
}

// Correct-only calibration: every snapshot is a correct example. The limit sits a
// margin above the loosest correct pose, so anything clearly looser counts as wrong.
const CALIB_MARGIN = 1.3;
function correctOnly(key, cond) {
  const vals = calibSamples.filter((s) => (s.level ?? 1) === calibLevel && s.label !== 'bad' && cond(s)).map((s) => s[key]);
  if (!vals.length) return null;
  return { n: vals.length, min: Math.min(...vals), max: Math.max(...vals), J: Math.round(Math.max(...vals) * CALIB_MARGIN * 100) / 100, s: 0 };
}
const recommend = () => correctOnly('rasio', () => true);
const recommendYarn = () => correctOnly('jepit', (s) => s.jepit != null);

function renderCalib() {
  const list = $('calibList'); list.replaceChildren();
  // Newest first, so the latest snapshot sits right under the camera.
  calibSamples.map((s, i) => [s, i]).filter(([s]) => (s.level ?? 1) === calibLevel).reverse().forEach(([s, i]) => {
    const li = el('li', 'calib-item good');
    if (s.img) { const img = el('img'); img.src = s.img; img.alt = `Sampel ${i + 1}`; li.append(img); }
    li.append(el('span', null, `#${i + 1} · ${s.substep || LEVELS[s.level ?? 1].name}`));
    li.append(el('span', null, `HAKPEN: R ${s.rasio.toFixed(2)} · T ${Math.round(s.tekuk)}°`));
    li.append(el('span', null, s.jepit != null ? `BENANG: J ${s.jepit.toFixed(2)} · T ${Math.round(s.tekukB)}°` : 'BENANG: tidak terlihat'));
    const del = el('button', 'btn btn-light del', 'HAPUS'); del.type = 'button';
    del.addEventListener('click', () => { calibSamples.splice(i, 1); saveCalib(); renderCalib(); renderCalibLevels(); });
    li.append(del);
    list.append(li);
  });
  const r = recommend(), y = recommendYarn();
  $('calibApply').disabled = !r && !y;
  const name = LEVELS[calibLevel].name;
  const lines = [];
  lines.push(r ? `HAKPEN: ${r.n} contoh benar (rasio ${r.min.toFixed(2)}-${r.max.toFixed(2)}), saran JARAK_MAKS = ${r.J.toFixed(2)}` : 'HAKPEN: belum ada contoh. Tekan JEPRET saat posisi benar.');
  if (y) lines.push(`BENANG: ${y.n} contoh (jepit ${y.min.toFixed(2)}-${y.max.toFixed(2)}), saran JEPIT_BENANG_MAKS = ${y.J.toFixed(2)}`);
  $('calibAdvice').textContent = `${name} · ` + lines.join(' · ');
}

function setParam(src, name, value) {
  const re = new RegExp(`${name}\\s*=\\s*[-\\d.]+`);
  return re.test(src) ? src.replace(re, `${name} = ${value}`) : `${src.trimEnd()}\n${name} = ${value}\n`;
}

function applyCalib() {
  const r = recommend(), y = recommendYarn();
  if (!r && !y) return;
  let p = $('rulesEditor').value;
  const used = [];
  if (r) { p = setParam(p, 'JARAK_MAKS', r.J.toFixed(2)); p = setParam(p, 'SUDUT_MIN', r.s); used.push(`JARAK_MAKS = ${r.J.toFixed(2)}`, `SUDUT_MIN = ${r.s}`); }
  if (y) { p = setParam(p, 'JEPIT_BENANG_MAKS', y.J.toFixed(2)); p = setParam(p, 'SUDUT_BENANG_MIN', y.s); used.push(`JEPIT_BENANG_MAKS = ${y.J.toFixed(2)}`, `SUDUT_BENANG_MIN = ${y.s}`); }
  $('rulesEditor').value = p;
  runRules(p);
  $('calibStatus').textContent = `Angka dipakai: ${used.join(', ')}. Kirim juga ke Claude biar dimasukkan ke rules.py.`;
}

async function copyCalib() {
  const r = recommend(), y = recommendYarn();
  const lab = (v) => (v === 'good' ? 'BENAR' : v === 'bad' ? 'SALAH' : '-');
  const rows = calibSamples.map((s, i) => [
    `#${i + 1}`, LEVELS[s.level ?? 1].name, s.substep || '-', lab(s.label), s.rasio.toFixed(3), s.tekuk.toFixed(1),
    lab(s.label2), s.jepit != null ? s.jepit.toFixed(3) : '-', s.tekukB != null ? s.tekukB.toFixed(1) : '-',
  ].join('\t'));
  const text = [
    'no\tfase\tsublangkah\thakpen\trasio\ttekuk\tbenang\tjepit\ttekuk_benang', ...rows,
    `rekomendasi (${LEVELS[calibLevel].name}):`,
    r ? `JARAK_MAKS=${r.J.toFixed(2)} SUDUT_MIN=${r.s}` : 'hakpen: data kurang',
    y ? `JEPIT_BENANG_MAKS=${y.J.toFixed(2)} SUDUT_BENANG_MIN=${y.s}` : 'benang: data kurang',
  ].join('\n');
  try { await navigator.clipboard.writeText(text); $('calibStatus').textContent = 'Data tersalin! Tempel ke chat Claude.'; }
  catch { $('calibStatus').textContent = text; }
}

// ---------- motion recording (calibration) ----------
// Records the camera as video AND every frame's hand landmarks as JSON, then downloads both.
const REC_MS = 15000;
let recording = null;

function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function startRecording() {
  if (recording) { stopRecording(); return; }
  if (!stream) { $('calibStatus').textContent = 'Nyalakan kamera dulu.'; return; }
  const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((t) => globalThis.MediaRecorder?.isTypeSupported?.(t)) || '';
  let recorder = null; const chunks = [];
  try { recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch { recorder = null; }
  const step = currentSubstep();
  recording = { start: performance.now(), frames: [], phase: LEVELS[calibLevel].name, step, recorder, chunks, type };
  if (recorder) { recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data); recorder.start(500); }
  $('recButton').textContent = '■ STOP';
  let left = REC_MS / 1000;
  const label = recording.step ? `${recording.phase} · ${recording.step}` : recording.phase;
  $('calibStatus').textContent = `Merekam ${label}… ${left} dtk (tekan STOP kalau sudah)`;
  recording.timer = setInterval(() => {
    left -= 1;
    if (left <= 0) stopRecording(); else $('calibStatus').textContent = `Merekam ${label}… ${left} dtk`;
  }, 1000);
}

// Recordings stay in this browser (localStorage) until exported as one file.
const REC_STORE = WORKSHOP_STORE + '-recordings';
let recordings = readJSON(REC_STORE, []) || [];
function storeRecording(rec) {
  recordings.push(rec);
  try { localStorage.setItem(REC_STORE, JSON.stringify(recordings)); }
  catch { recordings.pop(); saveFile(new Blob([JSON.stringify(rec)], { type: 'application/json' }), `${rec.file}.json`); $('calibStatus').textContent = 'Memori browser penuh: rekaman ini langsung di-download. Export SEMUA DATA lalu hapus.'; }
  renderRecCount();
}
function renderRecCount() {
  const by = {}; recordings.forEach((r) => { const k = r.step || r.phase; by[k] = (by[k] || 0) + 1; });
  const detail = Object.entries(by).map(([k, n]) => `${k} ×${n}`).join(', ');
  $('recCount').textContent = `Rekaman tersimpan: ${recordings.length}${detail ? ' (' + detail + ')' : ''}`;
}
function exportAll() {
  const bundle = { exported: new Date().toISOString(), recordings, snapshots: calibSamples.map(({ img, ...s }) => s) };
  saveFile(new Blob([JSON.stringify(bundle)], { type: 'application/json' }), `crochetpy-kalibrasi-${new Date().toISOString().slice(0, 10)}.json`);
  $('calibStatus').textContent = `${recordings.length} rekaman + ${calibSamples.length} foto dalam 1 file. Upload file itu ke Claude.`;
}

function stopRecording() {
  const r = recording; if (!r) return;
  recording = null; clearInterval(r.timer);
  $('recButton').textContent = '● REKAM 15 DTK';
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const base = `crochetpy-${slug(r.phase)}${r.step ? '-' + slug(r.step) : ''}-${stamp}`;
  const meta = { phase: r.phase, step: r.step, level: LEVELS.findIndex((l) => l.name === r.phase), mirror: Boolean(player.mirror), hand: player.hand,
    note: 'pts = 21 MediaPipe landmarks [x, y, z], x/y 0..1 of the raw (unmirrored) camera frame; hands[0] = dominant hand',
    frames: r.frames };
  storeRecording({ ...meta, id: Date.now(), file: base });
  const finish = () => {
    if ($('recVideo')?.checked && r.chunks.length) saveFile(new Blob(r.chunks, { type: r.type || 'video/webm' }), `${base}.${(r.type || '').includes('mp4') ? 'mp4' : 'webm'}`);
    $('calibStatus').textContent = `Selesai! ${r.frames.length} frame tersimpan di browser (${r.step || r.phase}).`;
  };
  if (r.recorder && r.recorder.state !== 'inactive') { r.recorder.onstop = finish; r.recorder.stop(); } else finish();
}

// ---------- finish + photo booth ----------
function showFinish() {
  window.CourseVideo?.pause?.();
  cancelAnimationFrame(rafId);
  $('finishName').textContent = (player.name || 'PLAYER').toUpperCase();
  $('finishChains').textContent = String(getChains());
  for (const id of ['welcomeScreen', 'gameScreen', 'journalScreen', 'boothScreen']) $(id).hidden = true;
  $('finishScreen').hidden = false;
  window.scrollTo(0, 0);
  $('replayButton').focus();
}

function replay() {
  player.level = 0; savePlayer();
  journal('Workshop: main lagi dari awal', player.name || 'Player');
  $('finishScreen').hidden = true;
  showGame();
  if (stream && landmarker) { cancelAnimationFrame(rafId); loop(); }
}

const BOOTH_SIZE = 1080;
let boothRaf = 0;
let logoImg = null;
let photoBlob = null;
let boothFlipped = false;

// Photo filters. Canvas filters work in Chrome/Edge/Firefox; where unsupported the photo stays natural.
const FILTERS = {
  normal: { base: 'none', manual: null },
  cerah:  { base: 'brightness(1.1) contrast(1.06) saturate(1.15)', manual: { b: 1.1, c: 1.06, s: 1.15 } },
  glow:   { base: 'brightness(1.12) contrast(0.96) saturate(1.1)', glow: 0.35, manual: { b: 1.16, c: 0.92, s: 1.1 } },
  pink:   { base: 'brightness(1.08) saturate(1.2)', tint: 'rgba(255,120,180,0.16)', glow: 0.2, manual: { b: 1.1, s: 1.2, tint: [255, 120, 180, 0.1] } },
  retro:  { base: 'sepia(0.35) contrast(1.1) saturate(1.3) brightness(1.03)', tint: 'rgba(255,190,120,0.10)', manual: { p: 0.35, c: 1.1, s: 1.3, b: 1.03, tint: [255, 190, 120, 0.06] } },
};

// Older Safari ignores ctx.filter. Detect it once and fall back to per-pixel math.
let canvasFilterOk = null;
function supportsCanvasFilter() {
  if (canvasFilterOk === null) {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const x = c.getContext('2d');
      x.filter = 'brightness(0)'; x.fillStyle = '#fff'; x.fillRect(0, 0, 1, 1);
      canvasFilterOk = 'filter' in x && x.getImageData(0, 0, 1, 1).data[0] < 10;
    } catch { canvasFilterOk = false; }
  }
  return canvasFilterOk;
}

function applyManualFilter(ctx, S, m) {
  const img = ctx.getImageData(0, 0, S, S); const d = img.data;
  const b = m.b ?? 1, c = m.c ?? 1, s = m.s ?? 1, p = m.p ?? 0;
  const [tr, tg, tb, ta] = m.tint || [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * b, g = d[i + 1] * b, bl = d[i + 2] * b;
    r = (r - 128) * c + 128; g = (g - 128) * c + 128; bl = (bl - 128) * c + 128;
    const gray = 0.299 * r + 0.587 * g + 0.114 * bl;
    r = gray + (r - gray) * s; g = gray + (g - gray) * s; bl = gray + (bl - gray) * s;
    if (p) {
      const sr = 0.393 * r + 0.769 * g + 0.189 * bl, sg = 0.349 * r + 0.686 * g + 0.168 * bl, sb = 0.272 * r + 0.534 * g + 0.131 * bl;
      r += (sr - r) * p; g += (sg - g) * p; bl += (sb - bl) * p;
    }
    if (ta) { r += (tr - r) * ta; g += (tg - g) * ta; bl += (tb - bl) * ta; }
    d[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    d[i + 2] = bl < 0 ? 0 : bl > 255 ? 255 : bl;
  }
  ctx.putImageData(img, 0, 0);
}
const currentFilter = () => FILTERS[document.querySelector('input[name=filter]:checked')?.value] || FILTERS.cerah;

function loadLogo() {
  if (logoImg) return Promise.resolve(logoImg);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { logoImg = img; resolve(img); };
    img.onerror = () => resolve(null);
    img.src = 'assets/pyladies-yogyakarta.png';
  });
}

async function openBooth() {
  $('finishScreen').hidden = true; $('boothScreen').hidden = false;
  $('boothPhoto').hidden = true; $('boothCanvas').hidden = false;
  $('boothAfter').hidden = true; $('boothBefore').hidden = false;
  boothFlipped = $('cameraBox').classList.contains('flipped');
  $('boothFlip').setAttribute('aria-pressed', String(boothFlipped));
  $('boothStatus').textContent = 'Menyalakan kamera…';
  await Promise.all([loadLogo(), document.fonts?.load?.('24px "Press Start 2P"').catch(() => {})]);
  try {
    if (!stream) stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } });
    const v = $('boothVideo'); v.srcObject = stream; await v.play();
    $('boothStatus').textContent = 'Siap! Pose dulu, lalu tekan AMBIL FOTO.';
    drawBoothLoop();
  } catch {
    $('boothStatus').textContent = 'Kamera tidak bisa dinyalakan. Izinkan kamera di browser, lalu coba lagi.';
  }
}

function drawBoothLoop() {
  cancelAnimationFrame(boothRaf);
  const tick = () => { drawBooth($('boothCanvas')); boothRaf = requestAnimationFrame(tick); };
  tick();
}

function drawBooth(canvas) {
  const S = BOOTH_SIZE; canvas.width = S; canvas.height = S;
  const ctx = canvas.getContext('2d');
  const v = $('boothVideo');
  ctx.fillStyle = '#3B2433'; ctx.fillRect(0, 0, S, S);
  if (v.videoWidth) {
    const scale = Math.max(S / v.videoWidth, S / v.videoHeight);
    const w = v.videoWidth * scale, h = v.videoHeight * scale;
    ctx.save();
    if (boothFlipped) { ctx.translate(S, 0); ctx.scale(-1, 1); }
    const f = currentFilter();
    const dx = (S - w) / 2, dy = (S - h) / 2;
    if (!supportsCanvasFilter()) {
      ctx.drawImage(v, dx, dy, w, h);
      ctx.restore();
      if (f.manual) applyManualFilter(ctx, S, f.manual);
      drawFrame(ctx, S);
      return;
    }
    ctx.filter = f.base;
    ctx.drawImage(v, dx, dy, w, h);
    if (f.glow) {                       // soft skin glow: blurred copy screened on top
      ctx.globalAlpha = f.glow; ctx.globalCompositeOperation = 'screen';
      ctx.filter = `${f.base === 'none' ? '' : f.base} blur(10px)`.trim();
      ctx.drawImage(v, dx, dy, w, h);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
    ctx.filter = 'none';
    if (f.tint) { ctx.globalCompositeOperation = 'soft-light'; ctx.fillStyle = f.tint; ctx.fillRect(0, 0, S, S); ctx.globalCompositeOperation = 'source-over'; }
    ctx.restore();
  }
  drawFrame(ctx, S);
}

// Pixel "twibbon": pink border, brick floor, PyLadies logo, crochet.py, 10 tahun PyJo.
function drawFrame(ctx, S) {
  const B = 36, INK = '#2A0A1E', PINK = '#E0307A', SKY = '#FFD6E8', GOLD = '#FFC23D', WHITE = '#FFFFFF';
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = PINK;
  ctx.fillRect(0, 0, S, B); ctx.fillRect(0, 0, B, S); ctx.fillRect(S - B, 0, B, S);
  ctx.strokeStyle = INK; ctx.lineWidth = 8; ctx.strokeRect(B, B, S - 2 * B, S - 2 * B);
  for (let x = 0; x < S; x += 24) { ctx.fillStyle = (x / 24) % 2 ? SKY : PINK; ctx.fillRect(x, 0, 24, 12); }

  // brick floor
  const FH = 170, fy = S - FH;
  ctx.fillStyle = '#D93A78'; ctx.fillRect(0, fy, S, FH);
  ctx.fillStyle = '#7A1640';
  for (let y = fy; y < S; y += 34) {
    ctx.fillRect(0, y, S, 4);
    const off = ((y - fy) / 34) % 2 ? 34 : 0;
    for (let x = -off; x < S; x += 68) ctx.fillRect(x, y, 4, 34);
  }
  ctx.fillStyle = INK; ctx.fillRect(0, fy, S, 8);

  ctx.textBaseline = 'middle';
  const font = (px) => `${px}px "Press Start 2P", monospace`;

  // title plate on the floor
  ctx.font = font(52);
  const title = 'crochet.py';
  const tw = ctx.measureText(title).width;
  const px = 60, py = fy + 34, ph = 100;
  ctx.fillStyle = INK; ctx.fillRect(px + 10, py + 10, tw + 60, ph);
  ctx.fillStyle = SKY; ctx.fillRect(px, py, tw + 60, ph);
  ctx.strokeStyle = INK; ctx.lineWidth = 6; ctx.strokeRect(px, py, tw + 60, ph);
  ctx.fillStyle = INK; ctx.fillText('crochet', px + 30, py + ph / 2 + 4);
  ctx.fillStyle = PINK; ctx.fillText('.py', px + 30 + ctx.measureText('crochet').width, py + ph / 2 + 4);

  // name + clear count on the right of the floor
  ctx.font = font(22); ctx.textAlign = 'right';
  ctx.fillStyle = WHITE; ctx.fillText((player.name || 'PLAYER').toUpperCase(), S - 60, fy + 60);
  ctx.fillStyle = GOLD; ctx.fillText(`★ ${LEVELS.length}/${LEVELS.length} CLEAR`, S - 60, fy + 110);
  ctx.textAlign = 'left';

  // PyLadies logo badge (top-left)
  const L = 170, lx = B + 24, ly = B + 24;
  ctx.fillStyle = INK; ctx.fillRect(lx + 8, ly + 8, L, L);
  ctx.fillStyle = WHITE; ctx.fillRect(lx, ly, L, L);
  ctx.strokeStyle = INK; ctx.lineWidth = 6; ctx.strokeRect(lx, ly, L, L);
  if (logoImg) {
    ctx.imageSmoothingEnabled = true;
    const r = Math.min((L - 24) / logoImg.width, (L - 24) / logoImg.height);
    const w = logoImg.width * r, h = logoImg.height * r;
    ctx.drawImage(logoImg, lx + (L - w) / 2, ly + (L - h) / 2, w, h);
    ctx.imageSmoothingEnabled = false;
  }

  // "10 TAHUN PYJO" ribbon (top-right)
  ctx.font = font(26);
  const rib = '10 TAHUN PYJO';
  const rw = ctx.measureText(rib).width + 48, rh = 70, rx = S - B - 24 - rw, ry = B + 24;
  ctx.fillStyle = INK; ctx.fillRect(rx + 8, ry + 8, rw, rh);
  ctx.fillStyle = GOLD; ctx.fillRect(rx, ry, rw, rh);
  ctx.strokeStyle = INK; ctx.lineWidth = 6; ctx.strokeRect(rx, ry, rw, rh);
  ctx.fillStyle = INK; ctx.fillText(rib, rx + 24, ry + rh / 2 + 3);
  ctx.font = font(16); ctx.fillStyle = WHITE; ctx.textAlign = 'right';
  ctx.fillText('PYTHON JOGJA', S - B - 24, ry + rh + 34);
  ctx.textAlign = 'left';
}

function takePhoto() {
  let n = 3;
  $('shootButton').disabled = true;
  const count = $('boothCount');
  count.hidden = false; count.textContent = String(n);
  $('boothStatus').textContent = 'Siap-siap…';
  const t = setInterval(() => {
    n -= 1;
    if (n > 0) { count.textContent = String(n); return; }
    clearInterval(t);
    count.hidden = true;
    cancelAnimationFrame(boothRaf);
    const canvas = $('boothCanvas');
    drawBooth(canvas);
    // black screen + white flash
    const flash = $('boothFlash');
    flash.hidden = true; void flash.offsetWidth; flash.hidden = false;
    setTimeout(() => { flash.hidden = true; }, 750);
    canvas.toBlob((blob) => {
      photoBlob = blob;
      const img = $('boothPhoto');
      if (img.src) URL.revokeObjectURL(img.src);
      img.src = URL.createObjectURL(blob);
      img.hidden = false; canvas.hidden = true;
      $('boothBefore').hidden = true; $('boothAfter').hidden = false;
      $('shootButton').disabled = false;
      $('boothStatus').textContent = 'Cekrek! Fotomu siap dibagikan.';
    }, 'image/png');
  }, 1000);
}

function downloadPhoto() {
  if (!photoBlob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(photoBlob);
  a.download = `crochetpy-${(player.name || 'player').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function retakePhoto() {
  $('boothPhoto').hidden = true; $('boothCanvas').hidden = false;
  $('boothAfter').hidden = true; $('boothBefore').hidden = false;
  $('boothStatus').textContent = 'Siap! Pose dulu, lalu tekan AMBIL FOTO.';
  drawBoothLoop();
}

function closeBooth() {
  cancelAnimationFrame(boothRaf);
  $('boothScreen').hidden = true;
  showFinish();
}

// ---------- journal ----------
function showJournal() {
  window.CourseVideo.pause();
  const s = courseState();
  $('journalPlayer').textContent = player.name || 'PLAYER';
  $('statLevels').textContent = `${Math.min(player.level, LEVELS.length)} / ${LEVELS.length}`;
  $('statChains').textContent = String(getChains());
  $('statNow').textContent = player.level < LEVELS.length ? LEVELS[player.level].name : 'SEMUA CLEAR!';
  const log = $('journalLog'); log.replaceChildren();
  const events = (Array.isArray(s.events) ? s.events : []).slice(0, 40);
  if (!events.length) log.append(el('li', 'empty', 'Belum ada catatan. Ayo main!'));
  for (const ev of events) {
    const li = el('li');
    const when = ev.at ? new Date(ev.at).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    li.append(el('span', null, [ev.title, ev.detail].filter(Boolean).join(' · ')), Object.assign(el('time', null, when), { dateTime: ev.at || '' }));
    log.append(li);
  }
  $('gameScreen').hidden = true; $('welcomeScreen').hidden = true; $('journalScreen').hidden = false;
  window.scrollTo(0, 0);
}

function hideJournal() {
  $('journalScreen').hidden = true;
  if (player.level >= LEVELS.length) showFinish(); else showGame();
}

// ---------- wiring ----------
function showGame() {
  $('welcomeScreen').hidden = true; $('gameScreen').hidden = false;
  $('hudPlayer').textContent = player.name || 'PLAYER';
  renderLevels();
}

// Mirror toggle: OFF = the raw camera (like a photo), ON = like a mirror. Remembered per browser.
// Bound first and via delegation so a failure elsewhere in init can never disable it.
function setMirror(on) {
  const box = $('cameraBox'), btn = $('flipButton');
  if (!box || !btn) return;
  box.classList.toggle('flipped', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.textContent = on ? '⇋ CERMIN: NYALA' : '⇋ CERMIN: MATI';
  player.mirror = on; savePlayer();
}

// Show unexpected errors on screen so a screenshot is enough to debug them.
function reportError(err) {
  const msg = String(err?.message || err || 'error');
  const target = $('engineStatus');
  if (target) target.textContent = `⚠ Error: ${msg}`;
}

function init() {
  setMirror(Boolean(player.mirror));
  document.addEventListener('click', (e) => {
    if (e.target?.closest?.('#flipButton')) setMirror(!$('cameraBox').classList.contains('flipped'));
  });
  globalThis.addEventListener?.('error', (e) => reportError(e.error || e.message));
  globalThis.addEventListener?.('unhandledrejection', (e) => reportError(e.reason));
  try { initRest(); } catch (err) { reportError(err); }
}

function initRest() {
  loadSteps();
  window.CourseVideo.init();
  for (let i = 0; i < 5; i++) $('holdBar').append(document.createElement('i'));
  $('playerName').value = player.name || '';
  document.querySelector(`input[name=hand][value=${player.hand === 'left' ? 'left' : 'right'}]`).checked = true;

  $('startForm').addEventListener('submit', (e) => {
    e.preventDefault();
    player.name = $('playerName').value.trim().slice(0, 12);
    player.hand = document.querySelector('input[name=hand]:checked').value;
    savePlayer();
    showGame();
  });
  $('cameraButton').addEventListener('click', startCamera);
  if (CALIBRATE) {
    $('calibPanel').hidden = false;
    $('calibBar').hidden = false;
    document.body?.classList.add('calib-mode');
    $('hudLevel').textContent = 'KALIBRASI';
    $('calibShoot').addEventListener('click', calibShoot);
    $('calibApply').addEventListener('click', applyCalib);
    $('calibCopy').addEventListener('click', copyCalib);
    $('recButton').addEventListener('click', startRecording);
    $('substepAdd').addEventListener('click', addSubstep);
    $('substepCustom').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addSubstep(); } });
    $('substepDel').addEventListener('click', deleteSubstep);
    $('substepSelect').addEventListener('change', () => renderSubsteps($('substepSelect').value));
    $('recExport').addEventListener('click', exportAll);
    renderSubsteps(); renderRecCount();
    $('calibClear').addEventListener('click', () => {
      if (!confirm('Hapus semua foto DAN rekaman kalibrasi? Export SEMUA DATA dulu kalau belum.')) return;
      calibSamples = []; saveCalib(); recordings = []; try { localStorage.removeItem(REC_STORE); } catch { /* ignore */ }
      renderCalib(); renderRecCount(); renderCalibLevels();
    });
    renderCalib();
  }
  $('journalButton').addEventListener('click', showJournal);
  $('journalBack').addEventListener('click', hideJournal);
  $('journalReset').addEventListener('click', () => {
    if (!confirm('Hapus progres level workshop? Hitungan chain di journal tetap ada.')) return;
    player.level = 0; savePlayer(); journal('Workshop: progres di-reset'); showJournal();
  });
  $('runButton').addEventListener('click', () => runRules($('rulesEditor').value));
  $('resetRulesButton').addEventListener('click', () => {
    $('rulesEditor').value = defaultParams;
    try { localStorage.removeItem(WORKSHOP_STORE + '-params-v2'); } catch { /* ignore */ }
    runRules(defaultParams, true);
    $('rulesMessage').textContent = 'Angka dikembalikan ke bawaan.';
  });
  $('rulesEditor').addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { e.preventDefault(); const t = e.target; const s = t.selectionStart; t.setRangeText('    ', s, t.selectionEnd, 'end'); }
  });
  $('coachButton').addEventListener('click', openCoachModal);
  $('coachForm').addEventListener('submit', submitCoachPin);
  $('coachCancel').addEventListener('click', () => { $('coachModal').hidden = true; });
  $('chainPlus').addEventListener('click', () => { setChains(getChains() + 1); renderChains(); });
  $('chainMinus').addEventListener('click', () => { setChains(getChains() - 1); renderChains(); });
  $('levelUpButton').addEventListener('click', () => {
    $('levelUp').hidden = true;
    if (player.level >= LEVELS.length) showFinish(); else renderLevels();
  });
  $('replayButton').addEventListener('click', replay);
  $('boothOpenButton').addEventListener('click', openBooth);
  $('shootButton').addEventListener('click', takePhoto);
  $('downloadButton').addEventListener('click', downloadPhoto);
  $('retakeButton').addEventListener('click', retakePhoto);
  $('boothFlip').addEventListener('click', () => {
    boothFlipped = !boothFlipped;
    $('boothFlip').setAttribute('aria-pressed', String(boothFlipped));
  });
  $('boothBack').addEventListener('click', closeBooth);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(rafId); else if (stream && landmarker) { cancelAnimationFrame(rafId); loop(); } });

  if (player.name) { if (player.level >= LEVELS.length && !CALIBRATE) showFinish(); else showGame(); }
  startPython();
}

init();
