/**
 * UI wiring only: startup update check -> onboarding or main view, then
 * URL -> fetchFormats -> resolution dropdown -> startDownload, with the live
 * progress events driving the progress bar.
 */
const updateOverlay = document.getElementById('update-overlay');
const updateText = document.getElementById('update-text');
const updateSpinner = updateOverlay.querySelector('.spinner');
const onboardingView = document.getElementById('onboarding-view');
const onboardingStatus = document.getElementById('onboarding-status');
const openExtensionButton = document.getElementById('open-extension-button');
const importCookiesButton = document.getElementById('import-cookies-button');
const changeCookiesButton = document.getElementById('change-cookies-button');
const mainView = document.getElementById('main-view');
const urlInput = document.getElementById('url-input');
const fetchButton = document.getElementById('fetch-button');
const resultsBox = document.getElementById('results');
const listHeader = document.getElementById('list-header');
const listTitle = document.getElementById('list-title');
const selectAllButton = document.getElementById('select-all-button');
const rowsBox = document.getElementById('rows');
const downloadSelectedButton = document.getElementById('download-selected-button');
const progressBox = document.getElementById('progress');
const progressBar = document.getElementById('progress-bar');
const progressText = document.getElementById('progress-text');
const statusText = document.getElementById('status');

let isFetching = false;
let isDownloading = false;
/** Last successful fetch: { url, isPlaylist, rows: [{ item, select, checkbox, button, state }] }. */
let fetched = null;
/** Resolves the running download's promise from the complete/error events. */
let settleDownload = null;
/** Guards against a second file dialog while one is already open. */
let isImportingCookies = false;

/** How long the finished update message stays on screen before the app appears. */
const UPDATE_MESSAGE_HOLD_MS = 1500;

const UPDATE_MESSAGES = {
  updated: 'อัปเดตแล้ว',
  'up-to-date': 'เป็นเวอร์ชันล่าสุดอยู่แล้ว',
  skipped: 'ข้ามการตรวจสอบ (ไม่มีอินเทอร์เน็ต?)',
  error: 'ตรวจสอบอัปเดตไม่ได้ ข้ามไปก่อน'
};

function setStatus(message, kind) {
  statusText.textContent = message;
  statusText.className = kind ? `status ${kind}` : 'status';
}

function setOnboardingStatus(message, kind) {
  onboardingStatus.textContent = message;
  onboardingStatus.className = kind ? `status ${kind}` : 'status';
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function setProgress(percent, detail) {
  progressBox.classList.remove('hidden');
  const clamped = Math.max(0, Math.min(100, percent));
  progressBar.style.width = `${clamped}%`;
  progressText.textContent = detail ? `${clamped.toFixed(1)}% — ${detail}` : `${clamped.toFixed(1)}%`;
}

function clearResults() {
  fetched = null;
  rowsBox.innerHTML = '';
  resultsBox.classList.add('hidden');
}

function selectedRows() {
  return fetched ? fetched.rows.filter((row) => row.checkbox && row.checkbox.checked) : [];
}

function refreshButtons() {
  const busy = isFetching || isDownloading;
  fetchButton.disabled = busy;
  fetchButton.textContent = isFetching ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูล';
  changeCookiesButton.disabled = isImportingCookies;
  if (!fetched) {
    return;
  }
  for (const row of fetched.rows) {
    row.select.disabled = isDownloading;
    if (row.checkbox) row.checkbox.disabled = isDownloading;
    if (row.button) {
      row.button.disabled = busy;
      row.button.textContent = isDownloading ? 'กำลังโหลด...' : 'ดาวน์โหลด';
    }
  }
  if (fetched.isPlaylist) {
    const count = selectedRows().length;
    const allSelected = count === fetched.rows.length;
    selectAllButton.disabled = isDownloading;
    selectAllButton.textContent = allSelected ? 'ไม่เลือกทั้งหมด' : 'เลือกทั้งหมด';
    downloadSelectedButton.disabled = busy || count === 0;
    downloadSelectedButton.textContent = isDownloading ? 'กำลังดาวน์โหลด...' : `ดาวน์โหลดที่เลือก (${count})`;
  }
}

function makeSelect(formats) {
  const select = document.createElement('select');
  for (const format of formats) {
    const option = document.createElement('option');
    option.value = format.formatId;
    option.textContent = format.label;
    select.appendChild(option);
  }
  return select;
}

function makeRow(title, controls) {
  const row = document.createElement('div');
  row.className = 'row';
  const heading = document.createElement('p');
  heading.className = 'row-title';
  heading.textContent = title;
  heading.title = title;
  const line = document.createElement('div');
  line.className = 'row-controls';
  line.append(...controls);
  row.append(heading, line);
  rowsBox.appendChild(row);
  return row;
}

/** Puts a small ✓ / ✗ / ... next to a playlist row's title. */
function setRowState(row, text, kind) {
  row.state.textContent = text;
  row.state.className = kind ? `row-state ${kind}` : 'row-state';
}

function showResults(url, result) {
  rowsBox.innerHTML = '';
  fetched = { url, isPlaylist: Boolean(result.isPlaylist), rows: [] };
  listHeader.classList.toggle('hidden', !fetched.isPlaylist);
  downloadSelectedButton.classList.toggle('hidden', !fetched.isPlaylist);
  rowsBox.classList.toggle('scroll', fetched.isPlaylist);

  if (fetched.isPlaylist) {
    listTitle.textContent = `${result.title || 'เพลย์ลิสต์'} — ${result.count} คลิป`;
    for (const entry of result.entries) {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.addEventListener('change', refreshButtons);
      const select = makeSelect(result.formats);
      const element = makeRow(`${entry.index}. ${entry.title}`, [checkbox, select]);
      const state = document.createElement('span');
      state.className = 'row-state';
      element.firstChild.prepend(state);
      fetched.rows.push({ item: entry.index, select, checkbox, state, title: entry.title });
    }
  } else {
    const select = makeSelect(result.formats);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-primary';
    button.addEventListener('click', () => downloadSingle());
    makeRow(result.title || '(ไม่มีชื่อ)', [select, button]);
    fetched.rows.push({ select, button });
  }
  resultsBox.classList.remove('hidden');
}

/** Exactly one of the two views is visible at any time. */
function showView(name) {
  const wantsOnboarding = name === 'onboarding';
  onboardingView.classList.toggle('hidden', !wantsOnboarding);
  mainView.classList.toggle('hidden', wantsOnboarding);
}

/**
 * Picks the view from whether cookies.txt exists. If the check itself fails the
 * main view is shown: the download handlers still refuse politely without
 * cookies, so a failed check must not lock the user out.
 */
async function showViewForCookieStatus() {
  let result;
  try {
    result = await window.ytBridge.checkCookiesStatus();
  } catch (error) {
    console.error('could not check the cookies file:', error);
    showView('main');
    return;
  }

  showView(result && result.ok && result.hasCookies === false ? 'onboarding' : 'main');
}

/**
 * Runs the startup update check behind the blocking overlay. The main process
 * always answers with a status, and any surprise here is treated as "skipped":
 * the app must become usable either way.
 */
async function runStartupUpdateCheck() {
  let status = 'skipped';
  try {
    const result = await window.ytBridge.checkYtDlpUpdate();
    if (result && result.ok && UPDATE_MESSAGES[result.status]) {
      status = result.status;
    }
  } catch (error) {
    console.error('update check failed:', error);
  }

  updateSpinner.classList.add('done');
  updateText.textContent = UPDATE_MESSAGES[status];
  await delay(UPDATE_MESSAGE_HOLD_MS);
  updateOverlay.classList.add('hidden');
}

/**
 * Shared by the onboarding step 4 button and the "เปลี่ยนไฟล์คุกกี้" link.
 * A dismissed dialog leaves everything untouched.
 */
async function importCookies(button, reportStatus) {
  if (isImportingCookies) {
    return;
  }
  isImportingCookies = true;
  button.disabled = true;
  refreshButtons();

  let result;
  try {
    result = await window.ytBridge.importCookiesFile();
  } catch (error) {
    result = {
      ok: false,
      error: `เลือกไฟล์ไม่สำเร็จ: ${error && error.message ? error.message : String(error)}`
    };
  }

  isImportingCookies = false;
  button.disabled = false;
  refreshButtons();

  if (!result || !result.ok) {
    reportStatus((result && result.error) || 'เลือกไฟล์คุกกี้ไม่สำเร็จ', 'error');
    return;
  }
  if (!result.imported) {
    return;
  }

  showView('main');
  setStatus('บันทึกไฟล์คุกกี้แล้ว พร้อมใช้งาน', 'success');
}

async function openExtensionPage() {
  openExtensionButton.disabled = true;
  let result;
  try {
    result = await window.ytBridge.openCookieExtensionPage();
  } catch (error) {
    result = {
      ok: false,
      error: `เปิดหน้าเว็บไม่สำเร็จ: ${error && error.message ? error.message : String(error)}`
    };
  }
  openExtensionButton.disabled = false;

  if (!result || !result.ok) {
    setOnboardingStatus((result && result.error) || 'เปิดหน้าเว็บไม่สำเร็จ', 'error');
    return;
  }
  setOnboardingStatus('เปิดหน้าติดตั้งในเบราว์เซอร์แล้ว', 'busy');
}

async function fetchFormats() {
  if (isFetching || isDownloading) {
    return;
  }

  const url = urlInput.value.trim();
  if (url === '') {
    setStatus('กรุณาใส่ลิงก์วิดีโอก่อน', 'error');
    return;
  }

  isFetching = true;
  refreshButtons();
  clearResults();
  progressBox.classList.add('hidden');
  setStatus('กำลังดึงข้อมูลวิดีโอ...', 'busy');

  let result;
  try {
    result = await window.ytBridge.fetchFormats(url);
  } catch (error) {
    result = { ok: false, error: `ดึงข้อมูลไม่สำเร็จ: ${error && error.message ? error.message : String(error)}` };
  }

  isFetching = false;

  if (!result || !result.ok) {
    setStatus((result && result.error) || 'ดึงข้อมูลไม่สำเร็จ', 'error');
    refreshButtons();
    return;
  }

  showResults(url, result);
  if (result.isPlaylist) {
    setStatus(`พบ ${result.count} คลิป ติ๊กคลิปที่ต้องการแล้วกดดาวน์โหลด จะเก็บไว้ในโฟลเดอร์ชื่อเดียวกับเพลย์ลิสต์ใน Downloads`, 'success');
  } else {
    setStatus('เลือกความละเอียดหรือไฟล์เสียง แล้วกดดาวน์โหลดได้เลย', 'success');
  }
  refreshButtons();
}

/**
 * Starts one yt-dlp run and waits for its complete/error event.
 * Resolves with { ok, filePath?, note?, error? }.
 */
async function runDownload(options) {
  let result;
  try {
    result = await window.ytBridge.startDownload(options);
  } catch (error) {
    result = { ok: false, error: `เริ่มดาวน์โหลดไม่สำเร็จ: ${error && error.message ? error.message : String(error)}` };
  }
  if (!result || !result.ok) {
    return { ok: false, error: (result && result.error) || 'เริ่มดาวน์โหลดไม่สำเร็จ' };
  }
  return new Promise((resolve) => {
    settleDownload = resolve;
  });
}

async function downloadSingle() {
  if (isDownloading || isFetching || !fetched || fetched.isPlaylist) {
    return;
  }
  isDownloading = true;
  refreshButtons();
  setProgress(0, '');
  setStatus('กำลังดาวน์โหลด...', 'busy');

  const result = await runDownload({ url: fetched.url, formatId: fetched.rows[0].select.value });

  isDownloading = false;
  if (result.ok) {
    setProgress(100, '');
    const note = result.note ? ` (${result.note})` : '';
    setStatus(result.filePath ? `ดาวน์โหลดเสร็จแล้ว: ${result.filePath}${note}` : `ดาวน์โหลดเสร็จแล้ว${note}`, 'success');
  } else {
    progressBox.classList.add('hidden');
    setStatus(result.error, 'error');
  }
  refreshButtons();
}

/** Ticked playlist clips go one after another, each with its own quality. */
async function downloadSelected() {
  const rows = selectedRows();
  if (isDownloading || isFetching || rows.length === 0) {
    return;
  }
  isDownloading = true;
  refreshButtons();
  for (const row of fetched.rows) setRowState(row, '', '');
  for (const row of rows) setRowState(row, '…', 'busy');

  let done = 0;
  let failed = 0;
  let folder = '';
  for (const [i, row] of rows.entries()) {
    currentLabel = `คลิป ${i + 1}/${rows.length}`;
    setProgress(0, currentLabel);
    setStatus(`กำลังโหลด ${currentLabel}: ${row.title}`, 'busy');
    setRowState(row, '⇣', 'busy');
    const result = await runDownload({ url: fetched.url, formatId: row.select.value, item: row.item });
    if (result.ok) {
      done += 1;
      folder = result.filePath || folder;
      setRowState(row, '✓', 'success');
    } else {
      failed += 1;
      setRowState(row, '✗', 'error');
      row.state.title = result.error;
    }
  }
  currentLabel = '';

  isDownloading = false;
  setProgress(100, '');
  const summary = failed > 0 ? `โหลดได้ ${done} คลิป, โหลดไม่ได้ ${failed} คลิป (ชี้ที่ ✗ เพื่อดูสาเหตุ)` : `โหลดครบ ${done} คลิป`;
  setStatus(folder ? `${summary} — อยู่ที่ ${folder}` : summary, failed > 0 ? 'error' : 'success');
  refreshButtons();
}

/** "คลิป 2/5" prefix for progress details while a playlist batch runs. */
let currentLabel = '';

window.ytBridge.subscribeDownload({
  onProgress: (payload) => {
    if (!payload || typeof payload.percent !== 'number') {
      return;
    }
    const detail = [currentLabel, payload.detail].filter(Boolean).join(' — ');
    setProgress(payload.percent, detail);
  },
  onComplete: (payload) => {
    const resolve = settleDownload;
    settleDownload = null;
    if (resolve) resolve({ ok: true, filePath: payload && payload.filePath, note: payload && payload.note });
  },
  onError: (payload) => {
    const resolve = settleDownload;
    settleDownload = null;
    if (resolve) resolve({ ok: false, error: (payload && payload.message) || 'ดาวน์โหลดไม่สำเร็จ' });
  }
});

fetchButton.addEventListener('click', () => {
  fetchFormats();
});

urlInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    fetchFormats();
  }
});

selectAllButton.addEventListener('click', () => {
  const selectAll = selectedRows().length !== fetched.rows.length;
  for (const row of fetched.rows) row.checkbox.checked = selectAll;
  refreshButtons();
});

downloadSelectedButton.addEventListener('click', () => {
  downloadSelected();
});

openExtensionButton.addEventListener('click', () => {
  openExtensionPage();
});

importCookiesButton.addEventListener('click', () => {
  importCookies(importCookiesButton, setOnboardingStatus);
});

changeCookiesButton.addEventListener('click', () => {
  importCookies(changeCookiesButton, setStatus);
});

refreshButtons();

// The overlay is already visible in the markup, so the app is never interactive
// before this finishes.
window.ytBridge
  .getAppVersion()
  .then((version) => {
    document.getElementById('app-version').textContent = `เวอร์ชัน ${version}`;
  })
  .catch((error) => console.error('could not read app version:', error));

// Not awaited: a slow GitHub answer must never hold up the app.
window.ytBridge
  .checkAppUpdate()
  .then((result) => {
    if (result && result.newer) {
      document.getElementById('app-update-version').textContent = result.newer;
      document.getElementById('app-update').classList.remove('hidden');
    }
  })
  .catch((error) => console.error('app update check failed:', error));
document.getElementById('app-update-button').addEventListener('click', () => window.ytBridge.openReleasePage());

runStartupUpdateCheck()
  .then(() => showViewForCookieStatus())
  .catch((error) => {
    console.error('startup sequence failed:', error);
    // Last resort: never leave the user staring at the overlay.
    updateOverlay.classList.add('hidden');
    showView('main');
  });
