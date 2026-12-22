'use strict';

/* ============================================================
   Ai1.0 — agent console (client)
   ============================================================ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const DEFAULT_SYSTEM =
  'คุณคือ Ai1.0 เอเจนต์ที่ลงมือทำจริง ตอบเป็นภาษาเดียวกับผู้ใช้ กระชับ ตรงประเด็น และบอกข้อจำกัดอย่างตรงไปตรงมา';

const state = {
  sessions: [],
  activeId: null,
  model: { id: 'arena-auto', label: 'Ai1.0 Auto' },
  models: [],
  mode: 'act',
  tools: new Set(['search']),
  temperature: 0.7,
  system: DEFAULT_SYSTEM,
  streaming: false,
  controller: null,
  search: '',
  paletteIndex: 0,
  paletteItems: [],
  keyConfigured: false,
  files: [],
};

/* ------------------------------------------------------------ storage --- */
const KEY = 'ai1.console.v1';

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    state.sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
    state.temperature = typeof raw.temperature === 'number' ? raw.temperature : 0.7;
    state.system = raw.system || DEFAULT_SYSTEM;
    if (raw.model) state.model = raw.model;
    if (raw.theme) document.documentElement.dataset.theme = raw.theme;
    if (raw.activeId && state.sessions.some((s) => s.id === raw.activeId)) state.activeId = raw.activeId;
  } catch {
    state.sessions = [];
  }
  if (!state.sessions.length) createSession(true);
  if (!state.activeId) state.activeId = state.sessions[0].id;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          sessions: state.sessions.slice(0, 60),
          activeId: state.activeId,
          model: state.model,
          temperature: state.temperature,
          system: state.system,
          theme: document.documentElement.dataset.theme,
        })
      );
    } catch { /* quota */ }
  }, 160);
}

const active = () => state.sessions.find((s) => s.id === state.activeId);

function createSession(silent) {
  const s = {
    id: uid(),
    title: 'เซสชันใหม่',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
    files: [],
  };
  state.sessions.unshift(s);
  state.activeId = s.id;
  state.files = s.files;
  if (!silent) { renderAll(); save(); }
  return s;
}

/* ------------------------------------------------------------- helpers -- */
const esc = (s) =>
  String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const escAttr = (s) => esc(s).replace(/"/g, '&quot;');

function fmtTokens(n) {
  if (!n) return '0';
  if (n < 1000) return String(n);
  return (n / 1000).toFixed(1).replace('.0', '') + 'k';
}

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

function relDay(ts) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date(Date.now() - 864e5);
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, today)) return 'วันนี้';
  if (same(d, y)) return 'เมื่อวาน';
  if (Date.now() - ts < 7 * 864e5) return '7 วันล่าสุด';
  return 'ก่อนหน้านี้';
}

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = '<svg class="ic"><use href="#i-check"/></svg><span></span>';
  el.querySelector('span').textContent = text;
  $('#toasts').append(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 320);
  }, 2100);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('คัดลอกแล้ว');
  } catch {
    toast('คัดลอกไม่สำเร็จ');
  }
}

/* ---------------------------------------------------------- markdown ---- */
const CODE_LANGS = {
  js: 'javascript', javascript: 'javascript', ts: 'typescript', typescript: 'typescript',
  jsx: 'jsx', tsx: 'tsx', json: 'json', html: 'html', css: 'css', scss: 'css',
  bash: 'bash', sh: 'bash', shell: 'bash', python: 'python', py: 'python',
  sql: 'sql', go: 'go', rust: 'rust', yaml: 'yaml', yml: 'yaml', md: 'markdown',
};

function highlight(code, lang) {
  const l = CODE_LANGS[lang] || '';
  const HARD = new Set(['python', 'py', 'bash', 'sh', 'shell', 'yaml', 'yml', 'sql']);
  const comment = HARD.has(l) ? '#[^\\n]*' : '\\/\\/[^\\n]*';
  const rx = new RegExp(
    '(' + comment + '|\\/\\*[\\s\\S]*?\\*\\/|&lt;!--[\\s\\S]*?--&gt;)' + // comments
      '|("(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|`(?:\\\\.|[^`\\\\])*`)' + // strings
      '|\\b(0x[0-9a-fA-F]+|\\d+(?:\\.\\d+)?)\\b' + // numbers
      '|\\b(const|let|var|function|return|if|else|for|while|class|extends|new|import|from|export|default|await|async|try|catch|finally|throw|typeof|instanceof|this|null|undefined|true|false|def|elif|lambda|print|in|not|and|or|None|True|False|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|JOIN|public|private|static|void|interface|type|enum|package|func|struct|impl|use|mod|console|document|window|fetch|require)\\b',
    'g'
  );
  return code.replace(rx, (m, c, s, n, k) => {
    if (c) return `<span class="tok-c">${c}</span>`;
    if (s) return `<span class="tok-s">${s}</span>`;
    if (n) return `<span class="tok-n">${n}</span>`;
    if (k) return `<span class="tok-k">${k}</span>`;
    return m;
  });
}

function codeBlock(code, lang) {
  const label = CODE_LANGS[lang] || lang || 'text';
  const body = highlight(esc(code), lang);
  const id = 'cb' + uid();
  return (
    `<div class="code-block" data-lang="${escAttr(lang || 'text')}">` +
    `<div class="code-head"><b>${esc(label)}</b><span>${code.split('\n').length} บรรทัด</span>` +
    `<button type="button" class="copy-code" data-target="${id}"><svg class="ic" style="width:11px;height:11px"><use href="#i-copy"/></svg> คัดลอก</button></div>` +
    `<pre><code id="${id}">${body}</code></pre></div>`
  );
}

function inline(text) {
  const codes = [];
  let out = text.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = esc(out);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
  return out;
}

function md(src) {
  let text = String(src || '');
  // close an unterminated fence while streaming
  if ((text.match(/```/g) || []).length % 2 === 1) text += '\n```';

  const blocks = [];
  text = text.replace(/```([\w+-]*)\n?([\s\S]*?)(?:```|$)/g, (_, lang, code) => {
    blocks.push(codeBlock(code.replace(/\n$/, ''), (lang || '').toLowerCase()));
    return `\u0001${blocks.length - 1}\u0001`;
  });

  const lines = text.split('\n');
  let html = '';
  let list = null;
  let para = [];
  const flushPara = () => {
    if (para.length) {
      html += `<p>${inline(para.join(' '))}</p>`;
      para = [];
    }
  };
  const closeList = () => {
    if (list) {
      html += `</${list}>`;
      list = null;
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const block = line.match(/^\u0001(\d+)\u0001$/);
    if (block) {
      flushPara(); closeList();
      html += blocks[+block[1]];
      continue;
    }
    if (!line.trim()) { flushPara(); closeList(); continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flushPara(); closeList();
      const lvl = Math.min(3, h[1].length);
      html += `<h${lvl}>${inline(h[2])}</h${lvl}>`;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) { flushPara(); closeList(); html += '<hr>'; continue; }
    if (/^>\s?/.test(line)) { flushPara(); closeList(); html += `<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`; continue; }

    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      flushPara();
      const want = ul ? 'ul' : 'ol';
      if (list !== want) { closeList(); html += `<${want}>`; list = want; }
      html += `<li>${inline((ul || ol)[1])}</li>`;
      continue;
    }
    if (list) closeList();
    para.push(line.trim());
  }
  flushPara(); closeList();
  return html;
}

/* --------------------------------------------------------------- UI ----- */
function renderSidebar() {
  const q = state.search.trim().toLowerCase();
  const list = $('#sessionList');
  const filtered = state.sessions.filter((s) => !q || s.title.toLowerCase().includes(q));
  if (!filtered.length) {
    list.innerHTML = `<p class="empty-list">${q ? 'ไม่พบเซสชันที่ตรงกับคำค้น' : 'ยังไม่มีเซสชัน'}</p>`;
    return;
  }
  let html = '';
  let group = '';
  for (const s of filtered) {
    const g = relDay(s.updatedAt);
    if (g !== group) {
      if (group) html += '</div>';
      html += `<div class="session-group">${g}</div><div>`;
      group = g;
    }
    html +=
      `<button class="session-item${s.id === state.activeId ? ' active' : ''}" data-id="${s.id}">` +
      `<span class="dot"></span><span class="t">${esc(s.title)}</span>` +
      `<span class="kill" data-kill="${s.id}" role="button" aria-label="ลบ"><svg class="ic" style="width:12px;height:12px"><use href="#i-close"/></svg></span>` +
      `</button>`;
  }
  if (group) html += '</div>';
  list.innerHTML = html;
}

function renderRail() {
  const s = active();
  const msgs = s ? s.messages : [];
  const tokens = msgs.reduce((n, m) => n + Math.round((m.content || '').length / 4), 0);
  $('#railModel').textContent = state.model.label;
  $('#railMode').textContent = state.mode === 'plan' ? 'Plan' : 'Act';
  $('#railCount').textContent = String(msgs.length);
  $('#railTokens').textContent = fmtTokens(tokens);
  $('#tokenMeter').style.width = Math.min(100, (tokens / 8000) * 100) + '%';
  $('#modelPillText').textContent = state.model.label;

  const files = (s && s.files) || [];
  $('#fileList').innerHTML = files.length
    ? files
        .map(
          (f, i) =>
            `<div class="file-row"><svg class="ic" style="width:13px;height:13px"><use href="#i-file"/></svg>` +
            `<span title="${escAttr(f.name)}">${esc(f.name)}</span><small>${f.size}</small>` +
            `<button type="button" data-rmfile="${i}" aria-label="ลบไฟล์"><svg class="ic" style="width:11px;height:11px"><use href="#i-close"/></svg></button></div>`
        )
        .join('')
    : '<p class="empty">ยังไม่มีไฟล์ในเซสชันนี้</p>';

  const usageToday = state.sessions
    .filter((x) => relDay(x.updatedAt) === 'วันนี้')
    .reduce((n, x) => n + x.messages.reduce((k, m) => k + Math.round((m.content || '').length / 4), 0), 0);
  $('#usageText').textContent = `${fmtTokens(usageToday)} / 200k`;
  $('#usageBar').style.width = Math.min(100, (usageToday / 200000) * 100) + '%';
}

function msgFooter(m, i) {
  const meta = [];
  if (m.stats?.tokens) meta.push(`${fmtTokens(m.stats.tokens)} โทเคน`);
  if (m.stats?.ms) meta.push(`${(m.stats.ms / 1000).toFixed(1)} วิ`);
  if (m.demo) meta.push('<span class="demo-flag">โหมดตัวอย่าง</span>');
  return (
    `<div class="ai-foot">` +
    (meta.length ? `<span class="meta">${meta.join(' · ')}</span>` : '') +
    `<button class="act" data-copy="${i}"><svg class="ic" style="width:13px;height:13px"><use href="#i-copy"/></svg></button>` +
    `<button class="act" data-retry="${i}"><svg class="ic" style="width:13px;height:13px"><use href="#i-refresh"/></svg></button>` +
    `<button class="act" data-like="${i}"><svg class="ic" style="width:13px;height:13px"><use href="#i-thumb"/></svg></button>` +
    `<button class="act" data-dislike="${i}"><svg class="ic" style="width:13px;height:13px"><use href="#i-thumb-down"/></svg></button>` +
    `</div>`
  );
}

function renderThread() {
  const s = active();
  const thread = $('#thread');
  const msgs = s ? s.messages : [];
  $('#hero').classList.toggle('hide', msgs.length > 0);
  $('#crumbTitle').textContent = s ? s.title : 'เซสชันใหม่';

  thread.innerHTML = msgs
    .map((m, i) => {
      if (m.role === 'user') {
        return (
          `<div class="msg msg-user"><div class="bubble">${esc(m.content)}</div>` +
          `<div class="stamp">${fmtTime(m.ts)}</div></div>`
        );
      }
      return (
        `<div class="msg msg-ai" data-ai="${i}">` +
        `<div class="ai-head"><div class="ai-mark">A1</div><span class="ai-name">Ai1.0</span>` +
        `<span class="ai-model">${esc(m.model || state.model.label)}</span></div>` +
        `<div class="ai-body"><div class="prose">${md(m.content)}</div></div>` +
        (m.pending ? '' : msgFooter(m, i)) +
        `</div>`
      );
    })
    .join('');

  wireThread();
  renderRail();
  scrollToEnd();
}

function wireThread() {
  $$('[data-copy]').forEach((b) =>
    b.addEventListener('click', () => {
      const m = active().messages[+b.dataset.copy];
      if (m) copy(m.content);
    })
  );
  $$('[data-retry]').forEach((b) =>
    b.addEventListener('click', () => {
      const msgs = active().messages;
      const idx = +b.dataset.retry;
      const lastUser = [...msgs.slice(0, idx)].reverse().find((m) => m.role === 'user');
      if (lastUser) {
        active().messages = msgs.slice(0, idx);
        renderThread();
        run(lastUser.content, true);
      }
    })
  );
  $$('[data-like], [data-dislike]').forEach((b) =>
    b.addEventListener('click', () => {
      $$('.act.on').forEach((x) => x.classList.remove('on'));
      b.classList.toggle('on');
      toast(b.dataset.like ? 'ขอบคุณสำหรับผลตอบรับ' : 'บันทึกไว้แล้ว ขอบคุณที่บอก');
    })
  );
  $$('.copy-code').forEach((b) =>
    b.addEventListener('click', () => {
      const code = $('#' + b.dataset.target);
      if (code) copy(code.textContent);
    })
  );
}

function scrollTo(scroller, smooth = true) {
  if (!scroller) return;
  if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  } else {
    scroller.scrollTop = scroller.scrollHeight;
  }
}

function scrollToEnd(smooth = true) {
  scrollTo($('#stage'), smooth);
}

function renderAll() {
  renderSidebar();
  renderThread();
}

/* --------------------------------------------------------- demo mode ---- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * คำตอบตัวอย่างที่สร้างในเบราว์เซอร์ ใช้เมื่อไม่มีเซิร์ฟเวอร์ (เช่น GitHub Pages)
 * ตั้งใจให้ติดป้าย "โหมดตัวอย่าง" ชัดเจน เพื่อไม่ให้เข้าใจผิดว่าเป็นคำตอบจากโมเดลจริง
 */
function localDemo(prompt) {
  const ask = String(prompt || '').trim();
  const short = ask.length > 80 ? ask.slice(0, 80) + '…' : ask || 'งานที่ยังไม่ได้ระบุ';
  return [
    `## แผนทำงาน: ${short}`,
    '',
    'หน้านี้รันแบบ **static** (เช่น GitHub Pages) จึงยังไม่มีเซิร์ฟเวอร์สำหรับเรียกโมเดลจริง ' +
      'คำตอบนี้เป็นตัวอย่างการจัดรูปแบบเท่านั้น เมื่อเชื่อม backend แล้วจะถูกแทนที่ด้วยคำตอบจาก Ai1.0',
    '',
    '### ลำดับที่เอเจนต์จะทำ',
    '1. แยกโจทย์เป็นงานย่อยที่ตรวจสอบผลได้',
    '2. เลือกเครื่องมือที่ต้องใช้ — ค้นเว็บ, รันโค้ด, อ่านไฟล์',
    '3. ลงมือทำ ตรวจผล แล้วสรุปพร้อมข้อจำกัด',
    '',
    '### ตัวอย่างการเรียก endpoint',
    '```js',
    "const res = await fetch('/api/chat', {",
    "  method: 'POST',",
    "  headers: { 'Content-Type': 'application/json' },",
    "  body: JSON.stringify({ messages: [{ role: 'user', content: 'สวัสดี Ai1.0' }] }),",
    '});',
    'for await (const chunk of res.body) {',
    '  /* อ่าน SSE: { type: "delta", text: ... } */',
    '}',
    '```',
    '',
    '> คีย์ API ไม่เคยอยู่ในไฟล์ฝั่งหน้าเว็บ — เก็บเป็น environment variable ของเซิร์ฟเวอร์เท่านั้น',
    '',
    `**พร้อมรับงาน:** “${short}”`,
  ].join('\n');
}

/* ----------------------------------------------------------- streaming -- */
function addStep(timeline, label, done) {
  let row = timeline.querySelector(`.step[data-k="${CSS.escape(label)}"]`);
  if (row) return row;
  $$('.step.now', timeline).forEach((el) => {
    el.classList.remove('now');
    el.classList.add('done');
    el.querySelector('.tick').innerHTML = '<svg class="ic"><use href="#i-check"/></svg>';
  });
  row = document.createElement('div');
  row.className = 'step' + (done ? ' done' : ' now');
  row.dataset.k = label;
  row.innerHTML = `<span class="tick"></span><span>${esc(label)}</span>`;
  timeline.append(row);
  return row;
}

function finishSteps(timeline) {
  $$('.step', timeline).forEach((el) => {
    el.classList.remove('now');
    el.classList.add('done');
    el.querySelector('.tick').innerHTML = '<svg class="ic"><use href="#i-check"/></svg>';
  });
}

async function run(prompt, isRetry) {
  const s = active();
  if (!s || state.streaming) return;

  if (!isRetry) {
    s.messages.push({ role: 'user', content: prompt, ts: Date.now() });
    if (s.title === 'เซสชันใหม่') s.title = prompt.slice(0, 46) + (prompt.length > 46 ? '…' : '');
  }
  s.updatedAt = Date.now();

  const assistant = {
    role: 'assistant',
    content: '',
    ts: Date.now(),
    model: state.model.label,
    pending: true,
  };
  s.messages.push(assistant);
  const idx = s.messages.length - 1;

  renderSidebar();
  renderThread();
  const node = $(`[data-ai="${idx}"]`);
  if (!node) {
    assistant.pending = false;
    renderThread();
    save();
    return;
  }
  const body = $('.prose', node);
  const head = $('.ai-head', node);
  const timeline = document.createElement('div');
  timeline.className = 'timeline';
  body.before(timeline);
  body.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';

  state.streaming = true;
  setStreamingUI(true);
  const controller = new AbortController();
  state.controller = controller;

  let acc = '';
  let stats = null;
  let errorMsg = null;
  let dirty = false;
  const t0 = Date.now();

  const paint = () => {
    if (!dirty) return;
    dirty = false;
    body.innerHTML = md(acc) + (state.streaming ? '<span class="caret"></span>' : '');
  };

  const messages = s.messages
    .slice(0, idx)
    .filter((m) => m.content && !m.pending)
    .map((m) => ({ role: m.role, content: m.content }));
  const systemNote = state.tools.size
    ? ` [เครื่องมือที่เปิด: ${[...state.tools].join(', ')}]`
    : '';

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: state.model.id,
        mode: state.mode,
        temperature: state.temperature,
        messages: [
          { role: 'system', content: state.system },
          ...messages,
        ].map((m, i, arr) =>
          i === arr.length - 1 && m.role === 'user' && systemNote
            ? { ...m, content: m.content + systemNote }
            : m
        ),
      }),
    });

    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        let ev;
        try { ev = JSON.parse(t.slice(5).trim()); } catch { continue; }

        if (ev.type === 'status') {
          addStep(timeline, ev.label);
        } else if (ev.type === 'delta') {
          acc += ev.text;
          dirty = true;
          if (acc.length > 40 && !timeline.classList.contains('faded')) {
            timeline.classList.add('faded');
          }
          requestAnimationFrame(paint);
        } else if (ev.type === 'done') {
          stats = ev.stats || null;
          if (stats?.error) errorMsg = stats.error;
        }
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      errorMsg = null;
    } else {
      // ไม่มีเซิร์ฟเวอร์ (static hosting) → สตรีมคำตอบตัวอย่างในเบราว์เซอร์
      errorMsg = 'โหมดตัวอย่างในเบราว์เซอร์ — ยังไม่เชื่อมต่อเซิร์ฟเวอร์/โมเดลจริง';
      for (const step of ['ทำความเข้าใจคำขอ', 'วางโครงคำตอบ', 'เรียบเรียง']) {
        if (controller.signal.aborted) break;
        addStep(timeline, step);
        await sleep(200);
      }
      const text = localDemo(prompt);
      const parts = text.match(/\s*\S+/g) || [text];
      for (let i = 0; i < parts.length; i += 3) {
        if (controller.signal.aborted) break;
        acc += parts.slice(i, i + 3).join('');
        dirty = true;
        requestAnimationFrame(paint);
        await sleep(18);
      }
      stats = { demo: true, tokens: Math.round(acc.length / 4), ms: Date.now() - t0 };
    }
  }

  state.streaming = false;
  state.controller = null;
  setStreamingUI(false);
  finishSteps(timeline);

  assistant.content = acc || (errorMsg ? '' : '(ไม่มีเนื้อหาตอบกลับ)');
  assistant.demo = Boolean(stats?.demo);
  assistant.stats = stats;
  assistant.pending = false;
  s.updatedAt = Date.now();

  renderThread();
  const finalNode = $(`[data-ai="${idx}"]`);
  if (errorMsg && finalNode) {
    const box = document.createElement('div');
    box.className = 'error-box';
    box.textContent = errorMsg;
    $('.ai-body', finalNode).append(box);
  }
  save();
  renderRail();
}

function setStreamingUI(on) {
  const btn = $('#sendBtn');
  btn.classList.toggle('streaming', on);
  btn.innerHTML = on
    ? '<svg class="ic"><use href="#i-stop"/></svg>'
    : '<svg class="ic"><use href="#i-send"/></svg>';
  btn.setAttribute('aria-label', on ? 'หยุด' : 'ส่ง');
  $('#prompt').disabled = false;
}

/* ---------------------------------------------------------- controls ---- */
function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(190, el.scrollHeight) + 'px';
}

function send() {
  const ta = $('#prompt');
  const text = ta.value.trim();
  if (!text) return;
  if (state.streaming) { stop(); return; }
  ta.value = '';
  autoGrow(ta);
  run(text);
  const stage = $('#stage');
  if (typeof stage.scrollTo === 'function') stage.scrollTo({ top: 0, behavior: 'smooth' });
  else stage.scrollTop = 0;
}

function stop() {
  if (state.controller) state.controller.abort();
}

function setModel(id) {
  const m = state.models.find((x) => x.id === id) || { id, label: id };
  state.model = { id: m.id, label: m.label };
  $('#modelPillText').textContent = m.label;
  renderRail();
  save();
}

function openModels() {
  renderModelList();
  $('#modelOverlay').hidden = false;
}

function renderModelList() {
  const list = state.models.length
    ? state.models
    : [
        { id: 'arena-auto', label: 'Ai1.0 Auto', desc: 'เลือกโมเดลอัตโนมัติตามงาน (Arena Auto)' },
      ];
  $('#modelList').innerHTML = list
    .map(
      (m) =>
        `<button class="model-item${m.id === state.model.id ? ' on' : ''}" data-mid="${escAttr(m.id)}" data-mlabel="${escAttr(m.label)}">` +
        `<span class="mi-ic"><svg class="ic" style="width:14px;height:14px"><use href="#i-spark"/></svg></span>` +
        `<span class="mi-txt"><b>${esc(m.label)}</b><small>${esc(m.desc || m.hint || '')}</small></span>` +
        `<span class="tickmark"><svg class="ic" style="width:14px;height:14px"><use href="#i-check"/></svg></span>` +
        `</button>`
    )
    .join('');
  $$('#modelList .model-item').forEach((b) =>
    b.addEventListener('click', () => {
      setModel(b.dataset.mid, b.dataset.mlabel);
      state.model.label = b.dataset.mlabel;
      $('#modelOverlay').hidden = true;
      toast('เปลี่ยนโมเดลเป็น ' + b.dataset.mlabel);
    })
  );
}

/* ---------------------------------------------------------- palette ----- */
function paletteData() {
  const q = $('#paletteInput').value.trim().toLowerCase();
  const actions = [
    { kind: 'action', icon: 'i-plus', label: 'เซสชันใหม่', hint: '⌘N', run: () => createSession() },
    { kind: 'action', icon: 'i-spark', label: 'เลือกโมเดล', hint: '', run: () => openModels() },
    {
      kind: 'action',
      icon: 'i-moon',
      label: 'สลับธีม สว่าง/มืด',
      hint: '',
      run: () => toggleTheme(),
    },
    {
      kind: 'action',
      icon: 'i-trash',
      label: 'ล้างประวัติทั้งหมด',
      hint: '',
      run: () => clearAll(),
    },
  ].filter((a) => !q || a.label.toLowerCase().includes(q));

  const sessions = state.sessions
    .filter((s) => q && s.title.toLowerCase().includes(q))
    .slice(0, 6)
    .map((s) => ({
      kind: 'session',
      icon: 'i-panel',
      label: s.title,
      hint: s.messages.length + ' ข้อความ',
      run: () => {
        state.activeId = s.id;
        state.files = s.files || [];
        renderAll();
        save();
      },
    }));

  return [...sessions, ...actions];
}

function openPalette() {
  $('#overlay').hidden = false;
  const input = $('#paletteInput');
  input.value = '';
  state.paletteIndex = 0;
  renderPalette();
  setTimeout(() => input.focus(), 30);
}

function renderPalette() {
  const items = paletteData();
  state.paletteItems = items;
  state.paletteIndex = Math.min(state.paletteIndex, Math.max(0, items.length - 1));
  $('#paletteBody').innerHTML = items.length
    ? items
        .map(
          (it, i) =>
            `<button class="palette-item${i === state.paletteIndex ? ' sel' : ''}" data-pi="${i}">` +
            `<svg class="ic"><use href="#${it.icon}"/></svg><span class="t">${esc(it.label)}</span>` +
            `<small>${esc(it.hint || '')}</small></button>`
        )
        .join('')
    : '<p class="empty-list">ไม่พบรายการ</p>';
  $$('#paletteBody .palette-item').forEach((b) =>
    b.addEventListener('click', () => {
      const it = state.paletteItems[+b.dataset.pi];
      closePalette();
      it?.run();
    })
  );
}

function closePalette() {
  $('#overlay').hidden = true;
}

function toggleTheme() {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  $('#themeBtn').innerHTML =
    root.dataset.theme === 'dark'
      ? '<svg class="ic"><use href="#i-moon"/></svg>'
      : '<svg class="ic"><use href="#i-sun"/></svg>';
  save();
}

function clearAll() {
  if (!state.sessions.length) return;
  state.sessions = [];
  createSession(true);
  renderAll();
  save();
  toast('ล้างประวัติแล้ว');
}

/* ------------------------------------------------------------ files ----- */
function addFiles(fileList) {
  const s = active();
  if (!s) return;
  for (const f of fileList) {
    const kb = f.size / 1024;
    s.files = s.files || [];
    s.files.push({ name: f.name, size: kb > 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(kb)) + ' KB' });
  }
  renderRail();
  save();
  toast('แนบไฟล์ ' + fileList.length + ' รายการ');
}

/* ------------------------------------------------------------- boot ----- */
async function boot() {
  load();
  $('#themeBtn').innerHTML =
    document.documentElement.dataset.theme === 'dark'
      ? '<svg class="ic"><use href="#i-moon"/></svg>'
      : '<svg class="ic"><use href="#i-sun"/></svg>';
  $('#temp').value = state.temperature;
  $('#tempVal').textContent = Number(state.temperature).toFixed(1);
  $('#systemPrompt').value = state.system;
  renderAll();

  try {
    const res = await fetch('/api/config');
    const cfg = await res.json();
    state.models = cfg.models || [];
    state.keyConfigured = Boolean(cfg.keyConfigured);
    let current = state.models.find((m) => m.id === state.model.id);
    if (!current && state.models.length) {
      current =
        state.models.find((m) => m.id === cfg.model) ||
        state.models.find((m) => m.id === 'arena-auto') ||
        state.models[0];
      state.model = { id: current.id, label: current.label };
    }
    if (current) state.model.label = current.label;
    const pill = $('#statusPill');
    pill.classList.toggle('offline', !state.keyConfigured);
    $('#statusText').textContent = state.keyConfigured ? 'เชื่อมต่อแล้ว' : 'โหมดตัวอย่าง';
    renderModelList();
    renderRail();
  } catch {
    const pill = $('#statusPill');
    pill.classList.add('offline');
    $('#statusText').textContent = 'โหมดตัวอย่าง';
    renderModelList();
  }
}

/* ------------------------------------------------------------ events ---- */
function wire() {
  $('#composer').addEventListener('submit', (e) => {
    e.preventDefault();
    send();
  });
  const ta = $('#prompt');
  ta.addEventListener('input', () => autoGrow(ta));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });

  $('#newSession').addEventListener('click', () => {
    if (state.streaming) return toast('กำลังสร้างคำตอบ — กด Esc เพื่อหยุดก่อน');
    createSession();
    closeMobile();
    ta.focus();
  });

  $('#sessionList').addEventListener('click', (e) => {
    const kill = e.target.closest('[data-kill]');
    if (kill) {
      e.stopPropagation();
      const id = kill.dataset.kill;
      state.sessions = state.sessions.filter((s) => s.id !== id);
      if (state.activeId === id) state.activeId = state.sessions[0]?.id || null;
      if (!state.sessions.length) createSession(true);
      state.files = active()?.files || [];
      renderAll();
      save();
      return;
    }
    const item = e.target.closest('.session-item');
    if (item) {
      if (state.streaming) return toast('กำลังสร้างคำตอบ — กด Esc เพื่อหยุดก่อน');
      if (item.dataset.id === state.activeId) return closeMobile();
      state.activeId = item.dataset.id;
      state.files = active()?.files || [];
      renderAll();
      save();
      closeMobile();
    }
  });

  $('#sessionSearch').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderSidebar();
  });

  $('#clearAll').addEventListener('click', clearAll);

  $('#cards').addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    ta.value = card.dataset.prompt;
    autoGrow(ta);
    send();
  });

  $$('#modeSeg button').forEach((b) =>
    b.addEventListener('click', () => {
      $$('#modeSeg button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      state.mode = b.dataset.mode;
      renderRail();
    })
  );

  $$('.tool[data-tool]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = b.dataset.tool;
      if (state.tools.has(t)) state.tools.delete(t);
      else state.tools.add(t);
      b.classList.toggle('on', state.tools.has(t));
    })
  );

  $('#attachBtn').addEventListener('click', () => $('#fileInput').click());
  $('#fakeAttach').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', (e) => {
    if (e.target.files?.length) addFiles(e.target.files);
    e.target.value = '';
  });

  $('#fileList').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rmfile]');
    if (!rm) return;
    const s = active();
    s.files.splice(+rm.dataset.rmfile, 1);
    renderRail();
    save();
  });

  $('#modelPill').addEventListener('click', openModels);
  $('#closeModels').addEventListener('click', () => ($('#modelOverlay').hidden = true));
  $('#modelOverlay').addEventListener('click', (e) => {
    if (e.target.id === 'modelOverlay') $('#modelOverlay').hidden = true;
  });

  $('#themeBtn').addEventListener('click', toggleTheme);

  $('#shareBtn').addEventListener('click', () => {
    const s = active();
    if (!s || !s.messages.length) return toast('ยังไม่มีบทสนทนาให้แชร์');
    const text =
      `**${s.title}**\n\n` +
      s.messages.map((m) => (m.role === 'user' ? `**ฉัน:** ${m.content}` : `**Ai1.0:**\n\n${m.content}`)).join('\n\n---\n\n');
    copy(text);
  });

  $('#railBtn').addEventListener('click', () => {
    $('#rail').classList.toggle('open');
    $('#app').classList.toggle('rail-closed', !$('#rail').classList.contains('open'));
  });
  $('#closeRail').addEventListener('click', () => {
    $('#rail').classList.remove('open');
    $('#app').classList.add('rail-closed');
  });

  $('#openSidebar').addEventListener('click', () => {
    $('#sidebar').classList.add('open');
    $('#scrim').classList.add('show');
  });
  $('#scrim').addEventListener('click', closeMobile);

  $('#temp').addEventListener('input', (e) => {
    state.temperature = Number(e.target.value);
    $('#tempVal').textContent = state.temperature.toFixed(1);
    save();
  });
  $('#systemPrompt').addEventListener('input', (e) => {
    state.system = e.target.value;
    save();
  });

  $('#userBtn').addEventListener('click', () => openPalette());

  $('#overlay').addEventListener('click', (e) => {
    if (e.target.id === 'overlay') closePalette();
  });
  $('#paletteInput').addEventListener('input', () => {
    state.paletteIndex = 0;
    renderPalette();
  });

  document.addEventListener('keydown', (e) => {
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('#overlay').hidden ? openPalette() : closePalette();
      return;
    }
    if (meta && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      if (!state.streaming) createSession();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('#overlay').hidden) return closePalette();
      if (!$('#modelOverlay').hidden) return ($('#modelOverlay').hidden = true);
      if (state.streaming) return stop();
      closeMobile();
    }
    if (!$('#overlay').hidden) {
      const items = state.paletteItems;
      if (!items.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.paletteIndex = (state.paletteIndex + 1) % items.length;
        renderPalette();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.paletteIndex = (state.paletteIndex - 1 + items.length) % items.length;
        renderPalette();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const it = items[state.paletteIndex];
        closePalette();
        it?.run();
      }
      return;
    }
    if (meta && e.key === 'Enter' && document.activeElement === ta) {
      e.preventDefault();
      send();
    }
  });
}

function closeMobile() {
  $('#sidebar').classList.remove('open');
  $('#scrim').classList.remove('show');
}

wire();
boot();
