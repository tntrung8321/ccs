/**
 * Phase 4 (R5 / v3.14.4) Real Headless Chromium CDP Audit (0 npm dependencies):
 *  - 5 Viewports (320, 390, 412, 768, 1920 px) x Student & Lecturer views x VI & EN
 *  - Zero JS/console errors, zero horizontal overflow, visible control/label clipping check
 *  - document.title & [data-i18n-aria] bilingual updates
 *  - Keyboard Tab / Shift+Tab focus trap, Esc stack priority, & focus restoration on ALL 3 modals
 *  - Timer & Listener & DOM leak audit across 22 mode/lang toggles & 12 modal open/close cycles
 *  - Live browser cc_cached_schedules hydration & maybeScheduleSilentVersionReload_ deferral on #stu-p2-pin-box
 *
 * Usage: node .agent/skills/appscript-deploy/scripts/test-p4-chromium-audit.js
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '../../../..');
const CURRENT_VERSION = (fs.readFileSync(path.join(ROOT, 'js', 'schedule-config.js'), 'utf8').match(/const\s+CLIENT_APP_VERSION\s*=\s*'([\d.]+)'/) || [])[1] || '3.15.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function findBrowserBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chromium/Edge binary found for CDP audit.');
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, rel);
      if (!fullPath.startsWith(path.resolve(rootDir))) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(fullPath, (err, buf) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(buf);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function launchChrome(binPath, userDataDir) {
  return new Promise((resolve, reject) => {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ];
    const proc = spawn(binPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrBuf = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { proc.kill('SIGKILL'); } catch (e) {}
        reject(new Error('Timed out waiting for Chrome DevTools WS URL. stderr:\n' + stderrBuf));
      }
    }, 15000);

    const onData = (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ proc, browserWsUrl: m[1] });
      }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Chrome exited prematurely (${code}). stderr:\n${stderrBuf}`));
      }
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', (err) => reject(new Error('WebSocket error: ' + (err && err.message ? err.message : 'unknown'))));
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          else entry.resolve(msg.result || {});
        }
      } else if (msg.method) {
        const list = this.listeners.get(msg.method) || [];
        list.forEach(fn => fn(msg.params || {}));
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  waitForEvent(method, timeoutMs = 10000) {
    let cancelFn = () => {};
    const promise = new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        const list = this.listeners.get(method) || [];
        const idx = list.indexOf(handler);
        if (idx >= 0) list.splice(idx, 1);
      };
      const handler = (params) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(params);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Timeout waiting for CDP event ' + method));
      }, timeoutMs);
      cancelFn = () => {
        if (settled) return;
        settled = true;
        cleanup();
      };
      this.on(method, handler);
    });
    promise.cancel = cancelFn;
    return promise;
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception && res.exceptionDetails.exception.description
        ? res.exceptionDetails.exception.description
        : res.exceptionDetails.text;
      throw new Error('Browser eval exception: ' + desc);
    }
    return res.result ? res.result.value : undefined;
  }

  async dispatchKey(key, code, keyCode, shift = false) {
    const modifiers = shift ? 8 : 0;
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers
    });
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers
    });
  }

  close() {
    try { this.ws.close(); } catch (e) {}
  }
}

async function getPageWsUrl(browserWsUrl) {
  const u = new URL(browserWsUrl);
  const httpBase = `http://${u.hostname}:${u.port}`;
  const res = await fetch(`${httpBase}/json/list`);
  const list = await res.json();
  const page = list.find(t => t.type === 'page') || list[0];
  if (!page || !page.webSocketDebuggerUrl) {
    throw new Error('No debuggable page target found.');
  }
  return page.webSocketDebuggerUrl;
}

async function waitForAuditPageReady(cdp, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ready = await cdp.eval(`
        (() => (
          document.readyState === 'complete' &&
          typeof cancelStudentPin10sModal === 'function' &&
          typeof maybeScheduleSilentVersionReload_ === 'function' &&
          typeof window.liveServerSchedule === 'object' &&
          Boolean(document.getElementById('stu-p2-pin-box'))
        ))()
      `);
      if (ready) {
        await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
        return;
      }
    } catch (e) {}
    await new Promise(r => setTimeout(r, 40));
  }
  throw new Error('Timed out waiting for page scripts and DOM readiness');
}

const PRE_INIT_SCRIPT = `
(() => {
  // Deterministic offline fetch mock for GAS backend so no real network calls occur
  const origFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    if (url.includes('script.google.com')) {
      const defaultMock = {
        ok: true,
        version: '${CURRENT_VERSION}',
        classes: [],
        classSchedules: {}
      };
      if (sessionStorage.getItem('__ccsTestOmitCal') !== '1') {
        defaultMock.calendarEvents = [];
      }
      const payload = window.__mockBackendResponse || defaultMock;
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(JSON.parse(JSON.stringify(payload)))
      });
    }
    return origFetch ? origFetch(input, init) : Promise.reject(new Error('offline'));
  };

  // Timer & EventListener tracker for leak detection
  const origSetInterval = window.setInterval.bind(window);
  const origClearInterval = window.clearInterval.bind(window);
  const origSetTimeout = window.setTimeout.bind(window);
  const origClearTimeout = window.clearTimeout.bind(window);
  const activeIntervals = new Set();
  const activeTimeouts = new Set();

  window.setInterval = function(fn, ms, ...rest) {
    const id = origSetInterval(fn, ms, ...rest);
    activeIntervals.add(id);
    return id;
  };
  window.clearInterval = function(id) {
    activeIntervals.delete(id);
    return origClearInterval(id);
  };
  window.setTimeout = function(fn, ms, ...rest) {
    let id;
    const wrapped = function(...args) {
      activeTimeouts.delete(id);
      if (typeof fn === 'function') return fn.apply(this, args);
    };
    id = origSetTimeout(wrapped, ms, ...rest);
    activeTimeouts.add(id);
    return id;
  };
  window.clearTimeout = function(id) {
    activeTimeouts.delete(id);
    return origClearTimeout(id);
  };

  const origAdd = EventTarget.prototype.addEventListener;
  const origRem = EventTarget.prototype.removeEventListener;
  const listenerMap = new WeakMap();
  let totalListeners = 0;

  EventTarget.prototype.addEventListener = function(type, fn, opts) {
    const cap = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
    const key = String(type) + '|' + cap;
    let map = listenerMap.get(this);
    if (!map) { map = new Map(); listenerMap.set(this, map); }
    let set = map.get(key);
    if (!set) { set = new Set(); map.set(key, set); }
    if (!set.has(fn)) {
      set.add(fn);
      totalListeners++;
    }
    return origAdd.call(this, type, fn, opts);
  };
  EventTarget.prototype.removeEventListener = function(type, fn, opts) {
    const cap = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
    const key = String(type) + '|' + cap;
    const map = listenerMap.get(this);
    if (map && map.has(key)) {
      const set = map.get(key);
      if (set.delete(fn)) totalListeners--;
    }
    return origRem.call(this, type, fn, opts);
  };

  window.__ccsAuditMetrics = () => ({
    activeIntervals: activeIntervals.size,
    activeTimeouts: activeTimeouts.size,
    totalListeners,
    domNodes: document.querySelectorAll('*').length
  });
})();
`;

async function main() {
  assert.strictEqual(typeof WebSocket, 'function', 'Node >= 22 global WebSocket is required');
  const chromeBin = findBrowserBinary();
  const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-p4-cdp-'));
  let serverObj = null;
  let chromeProc = null;
  let cdp = null;

  let passed = 0;
  let failed = 0;
  async function checkAsync(name, fn) {
    try {
      await fn();
      passed++;
      console.log('  PASS ' + name);
    } catch (e) {
      failed++;
      console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n       '));
    }
  }

  try {
    serverObj = await startStaticServer(ROOT);
    const launched = await launchChrome(chromeBin, tempUserData);
    chromeProc = launched.proc;
    const pageWsUrl = await getPageWsUrl(launched.browserWsUrl);
    cdp = new CdpClient(pageWsUrl);
    await cdp.ready;

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Fetch.enable', {
      patterns: [
        { urlPattern: 'https://cdnjs.cloudflare.com/*', requestStage: 'Request' },
        { urlPattern: 'https://script.google.com/*', requestStage: 'Request' }
      ]
    });
    cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
      try {
        if (request.url.includes('script.google.com')) {
          const body = Buffer.from(JSON.stringify({ ok: true, version: CURRENT_VERSION, classes: [], calendarEvents: [], classSchedules: {} })).toString('base64');
          await cdp.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
            body
          });
        } else {
          // Fulfill external leaflet CDN offline cleanly without network requests or console errors
          const isCss = request.url.endsWith('.css');
          const body = Buffer.from(isCss ? '/* mock */' : '// offline mock').toString('base64');
          await cdp.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: isCss ? 'text/css' : 'application/javascript' }],
            body
          });
        }
      } catch (e) {}
    });

    const jsErrors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      const desc = params.exceptionDetails && params.exceptionDetails.exception
        ? params.exceptionDetails.exception.description
        : (params.exceptionDetails && params.exceptionDetails.text) || 'exception';
      jsErrors.push(desc);
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const text = (params.args || []).map(a => a.value || a.description || '').join(' ');
        jsErrors.push('console.error: ' + text);
      }
    });

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: PRE_INIT_SCRIPT });

    const targetUrl = `${serverObj.baseUrl}/index.html`;
    const loadPromise = cdp.waitForEvent('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: targetUrl });
    await loadPromise;
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');

    console.log('=== Phase 4 Headless Chromium Audit ===');

    // -------------------------------------------------------------------------
    // 1. 5-Viewport Responsive Layout, Overflow, Clipping & Bilingual i18n
    // -------------------------------------------------------------------------
    console.log('--- 1. 5-Viewport Layout, Overflow & Bilingual Title/ARIA Audit ---');

    const viewports = [320, 390, 412, 768, 1920];
    for (const width of viewports) {
      await checkAsync(`1.1: Viewport ${width}px (Student + Teacher, VI + EN) has 0 overflow & 0 clipping`, async () => {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 844,
          deviceScaleFactor: 2,
          mobile: width < 768
        });

        for (const mode of ['STUDENT', 'TEACHER']) {
          for (const lang of ['vi', 'en']) {
            const report = await cdp.eval(`
              (async () => {
                if (currentMode !== '${mode}') switchMode('${mode}');
                if (getUiLang_() !== '${lang}') toggleLanguage();
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                const vw = window.innerWidth;
                const sw = document.documentElement.scrollWidth;
                const issues = [];
                const els = document.querySelectorAll('button, .tab-btn, label, select, input, .badge, .mode-btn');
                for (const el of els) {
                  if (el.closest('.hidden') || el.offsetParent === null) continue;
                  const r = el.getBoundingClientRect();
                  if (r.width === 0 || r.height === 0) continue;
                  if (r.right > vw + 1 || r.left < -1) {
                    issues.push({ tag: el.tagName, id: el.id, text: (el.textContent || '').trim().slice(0, 30), reason: 'viewport-escape', left: Math.round(r.left), right: Math.round(r.right), vw });
                  }
                  const cs = getComputedStyle(el);
                  if ((el.tagName === 'BUTTON' || el.classList.contains('tab-btn')) && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll' && cs.textOverflow !== 'ellipsis') {
                    if (el.scrollWidth > el.clientWidth + 2) {
                      issues.push({ tag: el.tagName, id: el.id, text: (el.textContent || '').trim().slice(0, 30), reason: 'text-clip', sw: el.scrollWidth, cw: el.clientWidth });
                    }
                  }
                }
                const ariaVals = Array.from(document.querySelectorAll('[data-i18n-aria]')).map(el => ({
                  id: el.id,
                  key: el.getAttribute('data-i18n-aria'),
                  aria: el.getAttribute('aria-label')
                }));
                return { vw, sw, issues, title: document.title, lang: document.documentElement.lang, ariaVals };
              })()
            `);
            assert.ok(report.sw <= report.vw, `Horizontal overflow at ${width}px (${mode}/${lang}): scrollWidth=${report.sw} > innerWidth=${report.vw}`);
            assert.deepStrictEqual(report.issues, [], `Clipping/overflow elements at ${width}px (${mode}/${lang}): ${JSON.stringify(report.issues)}`);
            assert.strictEqual(report.lang, lang);
            assert.ok(report.title && !report.title.includes('app_title'), 'Invalid document.title: ' + report.title);
            assert.ok(report.ariaVals.length >= 4, 'Expected [data-i18n-aria] elements');
            report.ariaVals.forEach(a => {
              assert.ok(a.aria && a.aria !== a.key, `Missing translated aria-label on #${a.id} (${lang})`);
            });
          }
        }
      });
    }

    await checkAsync('1.2: toggleLanguage() updates document.title and [data-i18n-aria] cleanly between VI and EN', async () => {
      const res = await cdp.eval(`
        (() => {
          if (getUiLang_() !== 'vi') toggleLanguage();
          const viTitle = document.title;
          const viAria = Array.from(document.querySelectorAll('[data-i18n-aria]')).map(e => e.getAttribute('aria-label'));
          toggleLanguage();
          const enTitle = document.title;
          const enAria = Array.from(document.querySelectorAll('[data-i18n-aria]')).map(e => e.getAttribute('aria-label'));
          toggleLanguage();
          return { viTitle, enTitle, viAria, enAria };
        })()
      `);
      assert.notStrictEqual(res.viTitle, res.enTitle, 'document.title must change between VI and EN');
      assert.strictEqual(res.viAria.length, res.enAria.length);
      for (let i = 0; i < res.viAria.length; i++) {
        assert.notStrictEqual(res.viAria[i], res.enAria[i], 'aria-label must translate between VI and EN at index ' + i);
      }
    });

    await checkAsync('1.3: Authenticated Student & Lecturer dashboards across all 5 viewports (320-1920px, VI+EN) have 0 horizontal overflow', async () => {
      await cdp.eval(`
        (async () => {
          const instId = 'INST_TEST';
          saveStudentProfile(instId, {
            instId,
            lecturerName: 'Test Lecturer',
            apiUrl: DEFAULT_LECTURER_API,
            studentId: '22000101',
            fullName: 'Nguyen Van An',
            enrolledClasses: [
              { classId: 'CS101', className: 'CS101 - Introduction to Programming', sessionOpenNow: true, activeRound: 1, activeSessionId: 'S1' }
            ]
          });
          safeSetLocal('cc_active_inst', instId);
          renderStudentCourseSelectors();
          switchMode('STUDENT');

          const mockTeaState = {
            ok: true,
            version: '${CURRENT_VERSION}',
            serverNowMs: Date.now(),
            selectedClassId: 'CS101',
            classes: [
              { classId: 'CS101', className: 'CS101 - Introduction to Programming', sessionOpenNow: true, activeRound: 2 }
            ],
            activeSession: {
              sessionId: 'S1',
              classId: 'CS101',
              round: 2,
              qrMode: 'PIN_10S',
              pinSeed: 'seed123',
              isOpen: true,
              closesAtMs: Date.now() + 120000
            },
            roster: [
              { studentId: '22000101', fullName: 'Nguyen Van An', p1Status: 'P', p2Status: 'P', finalStatus: 'P', status: 'P' },
              { studentId: '22000102', fullName: 'Tran Thi Binh', p1Status: 'L', p2Status: '-', finalStatus: '-', status: '-' }
            ]
          };
          switchMode('TEACHER');
          teacherState = mockTeaState;
          document.getElementById('card-teacher-login').classList.add('hidden');
          document.getElementById('box-teacher-dashboard').classList.remove('hidden');
          await applyTeacherState(mockTeaState, true, true);
        })()
      `);

      for (const width of viewports) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 844,
          deviceScaleFactor: 2,
          mobile: width < 768
        });
        for (const mode of ['STUDENT', 'TEACHER']) {
          for (const lang of ['vi', 'en']) {
            const rep = await cdp.eval(`
              (async () => {
                if (currentMode !== '${mode}') switchMode('${mode}');
                if (getUiLang_() !== '${lang}') toggleLanguage();
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                return { vw: window.innerWidth, sw: document.documentElement.scrollWidth, bsw: document.body.scrollWidth };
              })()
            `);
            assert.ok(rep.sw <= rep.vw, `Dashboard horizontal overflow at ${width}px (${mode}/${lang}): scrollWidth=${rep.sw} > innerWidth=${rep.vw}`);
            assert.ok(rep.bsw <= rep.vw, `Dashboard body overflow at ${width}px (${mode}/${lang}): body.scrollWidth=${rep.bsw} > innerWidth=${rep.vw}`);
          }
        }
      }

      // Reset auth/dashboard state cleanly for subsequent tests
      await cdp.eval(`
        (() => {
          stopAllTeacherTimers();
          stopStudentLiveSessionPolling();
          teacherState = null;
          localStorage.removeItem('cc_student_profiles');
          localStorage.removeItem('cc_active_inst');
          document.getElementById('box-teacher-dashboard').classList.add('hidden');
          document.getElementById('card-teacher-login').classList.remove('hidden');
          if (typeof renderStudentCourseSelectors === 'function') renderStudentCourseSelectors();
          switchMode('STUDENT');
          if (getUiLang_() !== 'vi') toggleLanguage();
        })()
      `);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 844,
        deviceScaleFactor: 2,
        mobile: false
      });
    });

    await checkAsync('1.4: Defect 2 regression — 320px Teacher view with active PIN_10S projector (VI + EN) has 0 overflow & all projector/session controls <= 320px', async () => {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 320,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true
      });
      await cdp.eval(`
        (async () => {
          const mockTeaState = {
            ok: true,
            version: '${CURRENT_VERSION}',
            serverNowMs: Date.now(),
            selectedClassId: 'CS101',
            classes: [
              { classId: 'CS101', className: 'CS101 - Introduction to Programming', sessionOpenNow: true, activeRound: 2 }
            ],
            activeSession: {
              sessionId: 'S_PIN_320',
              classId: 'CS101',
              round: 2,
              qrMode: 'PIN_10S',
              pinSeed: 'seed320',
              isOpen: true,
              closesAtMs: Date.now() + 120000
            },
            roster: [
              { studentId: '22000101', fullName: 'Nguyen Van An', p1Status: 'P', p2Status: 'P', finalStatus: 'P', status: 'P' }
            ]
          };
          switchMode('TEACHER');
          teacherState = mockTeaState;
          document.getElementById('card-teacher-login').classList.add('hidden');
          document.getElementById('box-teacher-dashboard').classList.remove('hidden');
          await applyTeacherState(mockTeaState, true, true);
          showStatus('Test long error banner on 320px narrow viewport to verify inline feedback wrapping', 'err', 'tea-session-inline-status');
        })()
      `);

      for (const lang of ['vi', 'en']) {
        const rep = await cdp.eval(`
          (async () => {
            if (getUiLang_() !== '${lang}') toggleLanguage();
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const ids = [
              'teacher-session-main-col',
              'tea-countdown',
              'teacher-session-control-box',
              'tea-p2-pin-projector-box',
              'tea-pin10s-digits',
              'btn-tea-switch-1tap',
              'btn-tea-extend',
              'btn-tea-cancel-mistaken',
              'btn-tea-close',
              'tea-session-inline-status'
            ];
            const rects = {};
            const overflows = [];
            for (const id of ids) {
              const el = document.getElementById(id);
              if (!el || el.closest('.hidden') || el.offsetParent === null) continue;
              const r = el.getBoundingClientRect();
              rects[id] = { left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10 };
              if (r.right > 320.5 || r.left < -0.5) overflows.push({ id, ...rects[id] });
            }
            const visibleBtns = Array.from(document.querySelectorAll('#teacher-session-control-box button, #tea-p2-pin-projector-box button'))
              .filter(b => !b.closest('.hidden') && b.offsetParent !== null)
              .map(b => ({ id: b.id, right: Math.round(b.getBoundingClientRect().right * 10) / 10, left: Math.round(b.getBoundingClientRect().left * 10) / 10 }))
              .filter(b => b.right > 320.5 || b.left < -0.5);
            return {
              vw: window.innerWidth,
              docSw: document.documentElement.scrollWidth,
              bodySw: document.body.scrollWidth,
              pinBoxVisible: !document.getElementById('tea-p2-pin-projector-box').classList.contains('hidden'),
              overflows,
              visibleBtns
            };
          })()
        `);
        assert.strictEqual(rep.pinBoxVisible, true, `PIN projector box must be visible (${lang})`);
        assert.ok(rep.docSw <= 320, `documentElement.scrollWidth=${rep.docSw} > 320 (${lang})`);
        assert.ok(rep.bodySw <= 320, `document.body.scrollWidth=${rep.bodySw} > 320 (${lang})`);
        assert.deepStrictEqual(rep.overflows, [], `Projector/session elements overflow 320px (${lang}): ${JSON.stringify(rep.overflows)}`);
        assert.deepStrictEqual(rep.visibleBtns, [], `Projector/session buttons overflow 320px (${lang}): ${JSON.stringify(rep.visibleBtns)}`);
      }

      await cdp.eval(`
        (() => {
          stopAllTeacherTimers();
          teacherState = null;
          hideStatus();
          document.getElementById('box-teacher-dashboard').classList.add('hidden');
          document.getElementById('card-teacher-login').classList.remove('hidden');
          switchMode('STUDENT');
          if (getUiLang_() !== 'vi') toggleLanguage();
        })()
      `);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 844,
        deviceScaleFactor: 2,
        mobile: false
      });
    });

    await checkAsync('1.5: PIN Spotlight (.pin-spotlight-active) across 320, 390, 412, 768, 1920px (VI + EN) has 0 overflow & 0 digit/control clipping', async () => {
      await cdp.eval(`
        (async () => {
          const mockTeaState = {
            ok: true,
            version: '${CURRENT_VERSION}',
            serverNowMs: Date.now(),
            selectedClassId: 'CS101',
            classes: [
              { classId: 'CS101', className: 'CS101 - Introduction to Programming', sessionOpenNow: true, activeRound: 2 }
            ],
            activeSession: {
              sessionId: 'S_PIN_SPOT_R3',
              classId: 'CS101',
              round: 2,
              qrMode: 'PIN_10S',
              pinSeed: 'seedspotr3',
              isOpen: true,
              closesAtMs: Date.now() + 120000
            },
            roster: [
              { studentId: '22000101', fullName: 'Nguyen Van An', p1Status: 'P', p2Status: 'P', finalStatus: 'P', status: 'P' }
            ]
          };
          switchMode('TEACHER');
          teacherState = mockTeaState;
          document.getElementById('card-teacher-login').classList.add('hidden');
          document.getElementById('box-teacher-dashboard').classList.remove('hidden');
          await applyTeacherState(mockTeaState, true, true);
          togglePinSpotlightMode(null, true);
        })()
      `);

      for (const width of viewports) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 844,
          deviceScaleFactor: 2,
          mobile: width < 768
        });

        for (const lang of ['vi', 'en']) {
          const rep = await cdp.eval(`
            (async () => {
              if (getUiLang_() !== '${lang}') toggleLanguage();
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const vw = window.innerWidth;
              const box = document.getElementById('tea-p2-pin-projector-box');
              const requiredIds = [
                'tea-pin10s-digits',
                'tea-pin10s-d0',
                'tea-pin10s-d1',
                'tea-pin10s-d2',
                'tea-pin10s-d3',
                'tea-pin-spotlight-meta',
                'btn-tea-switch-1tap'
              ];
              const optionalIds = [
                'lbl-tea-pin-projector-title',
                'tea-pin-spot-timer',
                'tea-pin-spot-count',
                'tea-pin10s-sub',
                'tea-pin-spotlight-hint',
                'tea-pin-spot-exit-btn'
              ];
              const missing = [];
              const offenders = [];
              for (const id of [...requiredIds, ...optionalIds]) {
                const el = document.getElementById(id);
                if (!el) {
                  if (requiredIds.includes(id)) missing.push(id);
                  continue;
                }
                const r = el.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) {
                  if (requiredIds.includes(id)) offenders.push({ id, reason: 'zero-size', width: r.width, height: r.height });
                  continue;
                }
                if (r.left < 0 || r.right > vw) {
                  offenders.push({ id, reason: 'clipped', left: Math.round(r.left * 100) / 100, right: Math.round(r.right * 100) / 100, vw });
                }
                if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1) {
                  offenders.push({ id, reason: 'btn-text-clip', sw: el.scrollWidth, cw: el.clientWidth });
                }
              }
              return {
                vw,
                docSw: document.documentElement.scrollWidth,
                bodySw: document.body.scrollWidth,
                spotlightActive: Boolean(box && box.classList.contains('pin-spotlight-active')),
                missing,
                offenders
              };
            })()
          `);
          assert.strictEqual(rep.spotlightActive, true, `Spotlight must stay active at ${width}px (${lang})`);
          assert.deepStrictEqual(rep.missing, [], `Missing spotlight elements at ${width}px (${lang})`);
          assert.ok(rep.docSw <= width, `Spotlight documentElement.scrollWidth=${rep.docSw} > ${width} (${lang})`);
          assert.ok(rep.bodySw <= width, `Spotlight document.body.scrollWidth=${rep.bodySw} > ${width} (${lang})`);
          assert.deepStrictEqual(rep.offenders, [], `Spotlight elements clipped/zero-size at ${width}px (${lang}): ${JSON.stringify(rep.offenders)}`);
        }
      }

      await cdp.eval(`
        (() => {
          exitPinSpotlightMode();
          stopAllTeacherTimers();
          teacherState = null;
          document.getElementById('box-teacher-dashboard').classList.add('hidden');
          document.getElementById('card-teacher-login').classList.remove('hidden');
          switchMode('STUDENT');
          if (getUiLang_() !== 'vi') toggleLanguage();
        })()
      `);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 844,
        deviceScaleFactor: 2,
        mobile: false
      });
    });

    // -------------------------------------------------------------------------
    // 2. Keyboard Focus Trap, Esc Priority & Focus Restoration on ALL 3 Modals
    // -------------------------------------------------------------------------
    console.log('--- 2. Modal Focus Trap, Esc Stack & Focus Restore Audit ---');

    await checkAsync('2.1: #app-modal traps Tab & Shift+Tab, closes on Esc, and restores focus to trigger', async () => {
      await cdp.eval(`
        (() => {
          switchMode('STUDENT');
          const trigger = document.getElementById('btn-lang');
          trigger.focus();
          openAppModal('Modal Title', 'Body text', 'OK', () => {}, { extraLabel: 'Extra', onExtra: () => {} });
        })()
      `);
      const initState = await cdp.eval(`
        (() => {
          const modal = document.getElementById('app-modal');
          const focusables = getModalFocusableElements_(modal).map(e => e.id);
          return { open: !modal.classList.contains('hidden'), activeInside: modal.contains(document.activeElement), focusables };
        })()
      `);
      assert.strictEqual(initState.open, true);
      assert.strictEqual(initState.activeInside, true, 'Initial focus must be inside #app-modal');
      assert.ok(initState.focusables.length >= 2, 'Expected >=2 focusable buttons in #app-modal');

      const visited = [];
      for (let i = 0; i < initState.focusables.length + 2; i++) {
        await cdp.dispatchKey('Tab', 'Tab', 9, false);
        const st = await cdp.eval(`({ inside: document.getElementById('app-modal').contains(document.activeElement), id: document.activeElement && document.activeElement.id })`);
        assert.strictEqual(st.inside, true, 'Tab escaped #app-modal at step ' + i + ' -> ' + st.id);
        visited.push(st.id);
      }
      // Verify wrap-around back to first focusable after hitting last
      assert.ok(visited.includes(initState.focusables[0]) && visited.includes(initState.focusables[initState.focusables.length - 1]),
        'Tab cycle did not visit first and last focusables: ' + JSON.stringify(visited));

      // Move to first focusable then Shift+Tab to wrap to last
      await cdp.eval(`getModalFocusableElements_(document.getElementById('app-modal'))[0].focus()`);
      await cdp.dispatchKey('Tab', 'Tab', 9, true);
      const afterShiftTab = await cdp.eval(`({ inside: document.getElementById('app-modal').contains(document.activeElement), id: document.activeElement && document.activeElement.id })`);
      assert.strictEqual(afterShiftTab.inside, true);
      assert.strictEqual(afterShiftTab.id, initState.focusables[initState.focusables.length - 1], 'Shift+Tab from first must wrap to last');

      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const afterEsc = await cdp.eval(`({ hidden: document.getElementById('app-modal').classList.contains('hidden'), activeId: document.activeElement && document.activeElement.id })`);
      assert.strictEqual(afterEsc.hidden, true, '#app-modal must close on Escape');
      assert.strictEqual(afterEsc.activeId, 'btn-lang', 'Focus must restore to trigger element');
    });

    await checkAsync('2.2: #confirm-modal traps Tab & Shift+Tab, closes on Esc, and restores focus to trigger', async () => {
      await cdp.eval(`
        (() => {
          const trigger = document.getElementById('btn-mode-teacher');
          trigger.focus();
          openConfirmModal('Confirm Title', 'Are you sure?', 'Yes', () => {});
        })()
      `);
      const initState = await cdp.eval(`
        (() => {
          const modal = document.getElementById('confirm-modal');
          const focusables = getModalFocusableElements_(modal).map(e => e.id);
          return { open: !modal.classList.contains('hidden'), activeInside: modal.contains(document.activeElement), focusables };
        })()
      `);
      assert.strictEqual(initState.open, true);
      assert.strictEqual(initState.activeInside, true, 'Initial focus must be inside #confirm-modal');
      assert.strictEqual(initState.focusables.length, 2);

      for (let i = 0; i < 4; i++) {
        await cdp.dispatchKey('Tab', 'Tab', 9, false);
        const inside = await cdp.eval(`document.getElementById('confirm-modal').contains(document.activeElement)`);
        assert.strictEqual(inside, true, 'Tab escaped #confirm-modal');
      }

      await cdp.eval(`getModalFocusableElements_(document.getElementById('confirm-modal'))[0].focus()`);
      await cdp.dispatchKey('Tab', 'Tab', 9, true);
      const wrappedId = await cdp.eval(`document.activeElement && document.activeElement.id`);
      assert.strictEqual(wrappedId, 'confirm-modal-ok', 'Shift+Tab must wrap from cancel to ok');

      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const afterEsc = await cdp.eval(`({ hidden: document.getElementById('confirm-modal').classList.contains('hidden'), activeId: document.activeElement && document.activeElement.id })`);
      assert.strictEqual(afterEsc.hidden, true);
      assert.strictEqual(afterEsc.activeId, 'btn-mode-teacher');
    });

    await checkAsync('2.3: #center-modal traps Tab & Shift+Tab, respects stacked #confirm-modal Esc order, and restores focus', async () => {
      await cdp.eval(`
        (() => {
          switchMode('TEACHER');
          const trigger = document.getElementById('btn-mode-student');
          trigger.focus();
          openCenterModal({ classId: 'CS101', first: false });
        })()
      `);
      const initState = await cdp.eval(`
        (() => {
          const modal = document.getElementById('center-modal');
          const focusables = getModalFocusableElements_(modal).map(e => e.id);
          return { open: !modal.classList.contains('hidden'), activeInside: modal.contains(document.activeElement), focusables };
        })()
      `);
      assert.strictEqual(initState.open, true);
      assert.strictEqual(initState.activeInside, true, 'Initial focus must be inside #center-modal');
      assert.ok(initState.focusables.length >= 3, 'Expected >=3 focusables in #center-modal');

      for (let i = 0; i < initState.focusables.length + 2; i++) {
        await cdp.dispatchKey('Tab', 'Tab', 9, false);
        const inside = await cdp.eval(`document.getElementById('center-modal').contains(document.activeElement)`);
        assert.strictEqual(inside, true, 'Tab escaped #center-modal at step ' + i);
      }

      await cdp.eval(`getModalFocusableElements_(document.getElementById('center-modal'))[0].focus()`);
      await cdp.dispatchKey('Tab', 'Tab', 9, true);
      const lastId = await cdp.eval(`document.activeElement && document.activeElement.id`);
      assert.strictEqual(lastId, initState.focusables[initState.focusables.length - 1], 'Shift+Tab must wrap to last focusable in #center-modal');

      // Stack #confirm-modal on top of #center-modal and verify Esc closes topmost first
      await cdp.eval(`openConfirmModal('Stacked', 'Topmost modal', 'OK', () => {})`);
      const stacked = await cdp.eval(`({ centerOpen: !document.getElementById('center-modal').classList.contains('hidden'), confirmOpen: !document.getElementById('confirm-modal').classList.contains('hidden') })`);
      assert.strictEqual(stacked.centerOpen, true);
      assert.strictEqual(stacked.confirmOpen, true);

      // First Esc closes #confirm-modal only
      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const afterEsc1 = await cdp.eval(`({ centerOpen: !document.getElementById('center-modal').classList.contains('hidden'), confirmOpen: !document.getElementById('confirm-modal').classList.contains('hidden') })`);
      assert.strictEqual(afterEsc1.confirmOpen, false, 'First Esc must close topmost #confirm-modal');
      assert.strictEqual(afterEsc1.centerOpen, true, 'First Esc must keep underlying #center-modal open');

      // Second Esc closes #center-modal and restores focus to original trigger
      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const afterEsc2 = await cdp.eval(`({ centerOpen: !document.getElementById('center-modal').classList.contains('hidden'), activeId: document.activeElement && document.activeElement.id })`);
      assert.strictEqual(afterEsc2.centerOpen, false, 'Second Esc must close #center-modal');
      assert.strictEqual(afterEsc2.activeId, 'btn-mode-student', 'Focus must restore to trigger after #center-modal closes');
    });

    await checkAsync('2.4: Defect 1 regression — Stacked #confirm-modal + #center-modal + PIN spotlight requires 3 separate Esc presses', async () => {
      await cdp.eval(`
        (async () => {
          const mockTeaState = {
            ok: true,
            version: '${CURRENT_VERSION}',
            serverNowMs: Date.now(),
            selectedClassId: 'CS101',
            classes: [{ classId: 'CS101', className: 'CS101', sessionOpenNow: true, activeRound: 2 }],
            activeSession: {
              sessionId: 'S_SPOT',
              classId: 'CS101',
              round: 2,
              qrMode: 'PIN_10S',
              pinSeed: 'seedspot',
              isOpen: true,
              closesAtMs: Date.now() + 120000
            },
            roster: []
          };
          switchMode('TEACHER');
          teacherState = mockTeaState;
          document.getElementById('card-teacher-login').classList.add('hidden');
          document.getElementById('box-teacher-dashboard').classList.remove('hidden');
          await applyTeacherState(mockTeaState, true, true);
          togglePinSpotlightMode(null, true);
          openCenterModal({ classId: 'CS101', first: false });
          openConfirmModal('Stacked Confirm', 'Confirm over center modal & spotlight', 'OK', () => {});
        })()
      `);

      const init = await cdp.eval(`({
        spotlight: document.getElementById('tea-p2-pin-projector-box').classList.contains('pin-spotlight-active'),
        centerOpen: !document.getElementById('center-modal').classList.contains('hidden'),
        confirmOpen: !document.getElementById('confirm-modal').classList.contains('hidden')
      })`);
      assert.deepStrictEqual(init, { spotlight: true, centerOpen: true, confirmOpen: true });

      // Esc #1: closes #confirm-modal only
      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const after1 = await cdp.eval(`({
        spotlight: document.getElementById('tea-p2-pin-projector-box').classList.contains('pin-spotlight-active'),
        centerOpen: !document.getElementById('center-modal').classList.contains('hidden'),
        confirmOpen: !document.getElementById('confirm-modal').classList.contains('hidden')
      })`);
      assert.deepStrictEqual(after1, { spotlight: true, centerOpen: true, confirmOpen: false }, 'Esc #1 must close only #confirm-modal');

      // Verify busy #center-modal blocks Esc without exiting spotlight
      await cdp.eval(`if (centerModalState) centerModalState.busy = true;`);
      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const afterBusy = await cdp.eval(`({
        spotlight: document.getElementById('tea-p2-pin-projector-box').classList.contains('pin-spotlight-active'),
        centerOpen: !document.getElementById('center-modal').classList.contains('hidden')
      })`);
      assert.deepStrictEqual(afterBusy, { spotlight: true, centerOpen: true }, 'Esc on busy #center-modal must close neither modal nor spotlight');
      await cdp.eval(`if (centerModalState) centerModalState.busy = false;`);

      // Esc #2: closes #center-modal only (spotlight MUST stay active)
      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const after2 = await cdp.eval(`({
        spotlight: document.getElementById('tea-p2-pin-projector-box').classList.contains('pin-spotlight-active'),
        centerOpen: !document.getElementById('center-modal').classList.contains('hidden'),
        confirmOpen: !document.getElementById('confirm-modal').classList.contains('hidden')
      })`);
      assert.deepStrictEqual(after2, { spotlight: true, centerOpen: false, confirmOpen: false }, 'Esc #2 must close only #center-modal while keeping spotlight active');

      // Esc #3: exits PIN spotlight
      await cdp.dispatchKey('Escape', 'Escape', 27, false);
      const after3 = await cdp.eval(`({
        spotlight: document.getElementById('tea-p2-pin-projector-box').classList.contains('pin-spotlight-active'),
        centerOpen: !document.getElementById('center-modal').classList.contains('hidden'),
        confirmOpen: !document.getElementById('confirm-modal').classList.contains('hidden')
      })`);
      assert.deepStrictEqual(after3, { spotlight: false, centerOpen: false, confirmOpen: false }, 'Esc #3 must exit PIN spotlight');

      await cdp.eval(`
        (() => {
          stopAllTeacherTimers();
          teacherState = null;
          document.getElementById('box-teacher-dashboard').classList.add('hidden');
          document.getElementById('card-teacher-login').classList.remove('hidden');
          switchMode('STUDENT');
        })()
      `);
    });

    // -------------------------------------------------------------------------
    // 3. Timer, Listener & DOM Leak Audit (22 switchMode/lang + 12 modal cycles)
    // -------------------------------------------------------------------------
    console.log('--- 3. Timer, Listener & DOM Leak Audit ---');

    await checkAsync('3.1: Zero timer, listener, or DOM leaks across 22 switchMode/toggleLanguage & 12 modal cycles', async () => {
      const metrics = await cdp.eval(`
        (() => {
          // Warmup once so lazy one-time globals settle
          switchMode('TEACHER');
          switchMode('STUDENT');
          openAppModal('W', 'B', 'OK', () => {}); closeAppModal(true);
          openCenterModal({ classId: 'W', first: false }); closeCenterModal(true);
          openConfirmModal('W', 'B', 'OK', () => {}); closeConfirmModal(true);

          const before = window.__ccsAuditMetrics();
          switchMode('TEACHER');
          const inTeacherMetrics = window.__ccsAuditMetrics();
          switchMode('STUDENT');
          for (let i = 0; i < 22; i++) {
            switchMode('TEACHER');
            toggleLanguage();
            switchMode('STUDENT');
            toggleLanguage();
          }
          for (let j = 0; j < 12; j++) {
            openAppModal('T', 'B', 'OK', () => {});
            closeAppModal(true);
            openCenterModal({ classId: 'C1', first: false });
            closeCenterModal(true);
            openConfirmModal('C', 'B', 'OK', () => {});
            closeConfirmModal(true);
          }
          const after = window.__ccsAuditMetrics();
          return { before, inTeacherMetrics, after };
        })()
      `);
      assert.strictEqual(
        metrics.inTeacherMetrics.activeIntervals,
        0,
        `switchMode('TEACHER') must stop student polling interval, got ${metrics.inTeacherMetrics.activeIntervals}`
      );
      assert.ok(
        metrics.after.activeIntervals <= metrics.before.activeIntervals,
        `Active intervals leaked: before=${metrics.before.activeIntervals}, after=${metrics.after.activeIntervals}`
      );
      assert.ok(
        metrics.after.totalListeners <= metrics.before.totalListeners,
        `Event listeners leaked: before=${metrics.before.totalListeners}, after=${metrics.after.totalListeners}`
      );
      assert.ok(
        metrics.after.domNodes <= metrics.before.domNodes + 2,
        `DOM nodes grew unexpectedly: before=${metrics.before.domNodes}, after=${metrics.after.domNodes}`
      );
    });

    await checkAsync('3.2: Defect 3 regression — Authenticated TEACHER->STUDENT & STUDENT->TEACHER async races leak 0 intervals after 350ms', async () => {
      const teaToStu = await cdp.eval(`
        (async () => {
          const mockTeaState = {
            ok: true,
            version: '${CURRENT_VERSION}',
            serverNowMs: Date.now(),
            selectedClassId: 'CS101',
            classes: [{ classId: 'CS101', className: 'CS101', sessionOpenNow: true, activeRound: 2 }],
            activeSession: {
              sessionId: 'S_RACE',
              classId: 'CS101',
              round: 2,
              qrMode: 'PIN_10S',
              pinSeed: 'seedrace',
              isOpen: true,
              closesAtMs: Date.now() + 120000
            },
            roster: []
          };
          window.__mockBackendResponse = mockTeaState;
          saveTeacherAuth(DEFAULT_LECTURER_API, '123456', 'SESSION');
          safeSetSession('cc_tea_state_cache', JSON.stringify(mockTeaState));

          switchMode('TEACHER');
          switchMode('STUDENT');
          stopStudentLiveSessionPolling();
          await new Promise(r => setTimeout(r, 350));
          const metrics = window.__ccsAuditMetrics();
          return {
            currentMode,
            activeIntervals: metrics.activeIntervals,
            pollTimer: Boolean(teacherPollTimer),
            countdownTimer: Boolean(teacherCountdownTimer),
            pinTicker: Boolean(teacherPin10sTicker),
            clockSyncTimer: Boolean(teacherClockSyncTimer)
          };
        })()
      `);
      assert.strictEqual(teaToStu.currentMode, 'STUDENT');
      assert.strictEqual(teaToStu.activeIntervals, 0, 'Authenticated TEACHER->STUDENT race leaked intervals: ' + JSON.stringify(teaToStu));
      assert.strictEqual(teaToStu.pollTimer, false);
      assert.strictEqual(teaToStu.countdownTimer, false);
      assert.strictEqual(teaToStu.pinTicker, false);
      assert.strictEqual(teaToStu.clockSyncTimer, false);

      const stuToTea = await cdp.eval(`
        (async () => {
          const instId = 'INST_RACE';
          saveStudentProfile(instId, {
            instId,
            lecturerName: 'Test Lecturer',
            apiUrl: DEFAULT_LECTURER_API,
            studentId: '22000199',
            fullName: 'Race Test Student',
            enrolledClasses: [{ classId: 'CS101', className: 'CS101', sessionOpenNow: true, activeRound: 1 }]
          });
          safeSetLocal('cc_active_inst', instId);
          window.__mockBackendResponse = {
            ok: true,
            version: '${CURRENT_VERSION}',
            studentAuth: true,
            enrolledClassIds: ['CS101'],
            classes: [{ classId: 'CS101', className: 'CS101', sessionOpenNow: true, activeRound: 1, activeSessionId: 'S_RACE_STU' }],
            calendarEvents: [],
            classSchedules: {}
          };

          switchMode('STUDENT');
          const pendingSync = syncStudentLiveScheduleFromServer();
          switchMode('TEACHER');
          stopAllTeacherTimers();
          await pendingSync;
          await new Promise(r => setTimeout(r, 350));
          const metrics = window.__ccsAuditMetrics();
          return {
            currentMode,
            activeIntervals: metrics.activeIntervals,
            studentLivePollTimer: Boolean(studentLivePollTimer),
            checkInCooldownTimer: Boolean(checkInCooldownTimer)
          };
        })()
      `);
      assert.strictEqual(stuToTea.currentMode, 'TEACHER');
      assert.strictEqual(stuToTea.activeIntervals, 0, 'Authenticated STUDENT->TEACHER race leaked intervals: ' + JSON.stringify(stuToTea));
      assert.strictEqual(stuToTea.studentLivePollTimer, false);
      assert.strictEqual(stuToTea.checkInCooldownTimer, false);

      // Clean up auth & caches for subsequent tests (localStorage, Cookie, sessionStorage, IndexedDB)
      await cdp.eval(`
        (async () => {
          window.__mockBackendResponse = null;
          safeRemoveLocal('cc_teacher_auth');
          safeRemoveSession('cc_teacher_auth');
          safeRemoveSession('cc_tea_state_cache');
          localStorage.removeItem('cc_student_profiles');
          localStorage.removeItem('cc_active_inst');
          localStorage.removeItem('cc_last_class_INST_RACE');
          document.cookie = 'cc_stu_min_profile=; path=/; max-age=0; SameSite=Lax';
          try {
            Object.keys(sessionStorage).forEach(k => {
              if (k.startsWith('cc_ver_reloaded_')) sessionStorage.removeItem(k);
            });
          } catch (e) {}
          await new Promise((resolve) => {
            try {
              if (typeof indexedDB === 'undefined' || !indexedDB) return resolve();
              const req = indexedDB.open('CCS_Security_Vault_v1', 1);
              req.onsuccess = () => {
                try {
                  const db = req.result;
                  if (db && db.objectStoreNames.contains('kv')) {
                    const tx = db.transaction('kv', 'readwrite');
                    const store = tx.objectStore('kv');
                    store.delete('cc_student_profiles');
                    store.delete('cc_active_inst');
                    tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(); };
                    tx.onerror = () => { try { db.close(); } catch (e) {} resolve(); };
                    tx.onabort = () => { try { db.close(); } catch (e) {} resolve(); };
                  } else {
                    try { db.close(); } catch (e) {}
                    resolve();
                  }
                } catch (e) { resolve(); }
              };
              req.onerror = () => resolve();
              req.onblocked = () => resolve();
            } catch (e) { resolve(); }
          });
          stopAllTeacherTimers();
          stopStudentLiveSessionPolling();
          teacherState = null;
          document.getElementById('box-teacher-dashboard').classList.add('hidden');
          document.getElementById('card-teacher-login').classList.remove('hidden');
          if (typeof renderStudentCourseSelectors === 'function') renderStudentCourseSelectors();
          switchMode('STUDENT');
          stopStudentLiveSessionPolling();
        })()
      `);
    });

    // -------------------------------------------------------------------------
    // 4. Live Browser cc_cached_schedules Hydration & Reload Deferral (#stu-p2-pin-box)
    // -------------------------------------------------------------------------
    console.log('--- 4. Live Browser Cache Hydration & Reload Deferral ---');

    await checkAsync('4.1: cc_cached_schedules hydrates live window.liveServerSchedule across browser reload', async () => {
      await cdp.eval(`
        (() => {
          sessionStorage.setItem('__ccsTestOmitCal', '1');
          const d = new Date();
          const todayKey = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
          localStorage.setItem('cc_cached_schedules', JSON.stringify({
            updatedAt: Date.now(),
            todayKey,
            calendarEvents: [{ classId: 'LIVE_303', title: 'LIVE_303', startTime: '08:00', endTime: '10:30' }],
            classSchedules: {
              LIVE_303: {
                daysOfWeek: [d.getDay()],
                startPeriod: 1,
                endPeriod: 3,
                sessionDates: ['01/09/2026', '03/09/2026']
              }
            }
          }));
        })()
      `);
      const loadDone = cdp.waitForEvent('Page.loadEventFired');
      loadDone.catch(() => {});
      try {
        await cdp.send('Page.reload');
        await loadDone;
      } catch (err) {
        if (typeof loadDone.cancel === 'function') loadDone.cancel();
        throw err;
      }
      await waitForAuditPageReady(cdp);

      const hydrated = await cdp.eval(`
        (() => {
          sessionStorage.removeItem('__ccsTestOmitCal');
          return {
            calLen: window.liveServerSchedule.calendarEvents.length,
            hasClass: Boolean(window.liveServerSchedule.classSchedules.LIVE_303),
            datesLen: getClassCourseSessionDates('LIVE_303').length
          };
        })()
      `);
      assert.strictEqual(hydrated.calLen, 1);
      assert.strictEqual(hydrated.hasClass, true);
      assert.strictEqual(hydrated.datesLen, 2);
    });

    await checkAsync('4.2: maybeScheduleSilentVersionReload_ defers while #stu-p2-pin-box open & reloads on cancelStudentPin10sModal', async () => {
      await waitForAuditPageReady(cdp);
      const deferred = await cdp.eval(`
        (() => {
          sessionStorage.removeItem('cc_ver_reloaded_3.14.99');
          window._pendingReloadVersion = '';
          window.__noReloadMarker = 'STILL_HERE';
          document.getElementById('stu-p2-pin-box').classList.remove('hidden');
          const res = maybeScheduleSilentVersionReload_('3.14.99');
          return {
            res,
            marker: window.__noReloadMarker,
            pending: window._pendingReloadVersion,
            guardSet: sessionStorage.getItem('cc_ver_reloaded_3.14.99')
          };
        })()
      `);
      assert.strictEqual(deferred.res, false, 'Must defer while #stu-p2-pin-box is open');
      assert.strictEqual(deferred.marker, 'STILL_HERE');
      assert.strictEqual(deferred.pending, '3.14.99');
      assert.strictEqual(deferred.guardSet, null);

      const readyBeforeCancel = await cdp.eval(`
        document.readyState === 'complete' &&
        typeof cancelStudentPin10sModal === 'function' &&
        typeof maybeScheduleSilentVersionReload_ === 'function'
      `);
      assert.strictEqual(readyBeforeCancel, true, 'Page scripts must be ready before cancelStudentPin10sModal()');

      const reloadFired = cdp.waitForEvent('Page.loadEventFired', 10000);
      reloadFired.catch(() => {});
      try {
        await cdp.eval(`cancelStudentPin10sModal()`);
        await reloadFired;
      } catch (err) {
        if (typeof reloadFired.cancel === 'function') reloadFired.cancel();
        throw err;
      }
      await waitForAuditPageReady(cdp);

      const afterReload = await cdp.eval(`
        (() => ({
          marker: window.__noReloadMarker || null,
          guardSet: sessionStorage.getItem('cc_ver_reloaded_3.14.99'),
          pending: window._pendingReloadVersion || ''
        }))()
      `);
      assert.strictEqual(afterReload.marker, null, 'Page must actually reload once #stu-p2-pin-box closes');
      assert.strictEqual(afterReload.guardSet, '1', 'sessionStorage reload guard must be set after reload');
      assert.strictEqual(afterReload.pending, '');
      await cdp.eval(`
        (() => {
          try { sessionStorage.removeItem('cc_ver_reloaded_3.14.99'); } catch (e) {}
          if (typeof stopStudentLiveSessionPolling === 'function') stopStudentLiveSessionPolling();
          if (typeof stopAllTeacherTimers === 'function') stopAllTeacherTimers();
        })()
      `);
    });

    await checkAsync('0.0: Zero console/page runtime JS errors throughout entire Chromium audit', async () => {
      assert.deepStrictEqual(jsErrors, [], 'Browser JS/console errors detected: ' + JSON.stringify(jsErrors));
    });

    console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) {
      try { chromeProc.kill('SIGKILL'); } catch (e) {}
    }
    if (serverObj && serverObj.server) {
      try { serverObj.server.close(); } catch (e) {}
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        fs.rmSync(tempUserData, { recursive: true, force: true });
        break;
      } catch (e) {
        await new Promise(r => setTimeout(r, 100));
      }
    }
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
