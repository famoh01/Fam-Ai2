'use strict';

/**
 * Ai1.0 — agent console server
 * -------------------------------------------------------------
 * - Serves the static UI from ./public
 * - Proxies chat requests to an OpenAI-compatible endpoint
 * - Streams Server-Sent Events back to the browser
 * - The API key lives ONLY here (process.env), never in the client
 */

const express = require('express');
const fs = require('fs');
const path = require('path');

/* ---------------------------------------------------------------- env ---- */
function loadEnv(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      let value = m[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(m[1] in process.env)) process.env[m[1]] = value;
    }
  } catch {
    /* .env is optional */
  }
}
loadEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
/* Provider presets — every one of these speaks the OpenAI chat-completions API. */
const PRESETS = {
  arena: { label: 'Arena', baseUrl: 'https://api.arena.ai/v1', model: 'arena-auto', keyEnv: 'ARENA_API_KEY' },
  groq: { label: 'Groq (free tier)', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyEnv: 'GROQ_API_KEY' },
  gemini: { label: 'Google Gemini (free tier)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-flash-latest', keyEnv: 'GEMINI_API_KEY' },
  openrouter: { label: 'OpenRouter (free models)', baseUrl: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct:free', keyEnv: 'OPENROUTER_API_KEY' },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyEnv: 'OPENAI_API_KEY' },
  ollama: { label: 'Ollama (local)', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2', keyEnv: 'OLLAMA_API_KEY' },
};

const PROVIDER = (process.env.AI_PROVIDER || 'arena').toLowerCase();
const PRESET = PRESETS[PROVIDER] || PRESETS.arena;

/**
 * Key resolution is strictly provider-scoped: an Arena key is used ONLY by the arena
 * provider, so leaving ARENA_API_KEY set never leaks it to Gemini/Groq/OpenAI.
 * AI_API_KEY is the explicit escape hatch for any provider.
 */
const PROVIDER_KEY_ENVS = [PRESET.keyEnv, 'AI_API_KEY'];
if (PROVIDER === 'arena') PROVIDER_KEY_ENVS.push('ARENA_API_KEY');
const API_KEY = PROVIDER_KEY_ENVS.map((k) => process.env[k]).find((v) => v) || '';
// A leftover Arena base URL (blueprint default) must not hijack a non-Arena provider.
const RAW_BASE = process.env.AI_BASE_URL || '';
const BASE_URL = (
  RAW_BASE && !(PROVIDER !== 'arena' && /arena\.ai/i.test(RAW_BASE)) ? RAW_BASE : PRESET.baseUrl
).replace(/\/+$/, '');
// If a non-Arena provider is selected, an inherited "arena-auto" model id would be invalid.
const RAW_MODEL = process.env.AI_MODEL || '';
const DEFAULT_MODEL =
  RAW_MODEL && !(PROVIDER !== 'arena' && RAW_MODEL === 'arena-auto') ? RAW_MODEL : PRESET.model;
const AUTO_MODEL = PROVIDER === 'arena' ? 'arena-auto' : DEFAULT_MODEL;

const FALLBACK_MODELS = [
  {
    id: DEFAULT_MODEL,
    label: DEFAULT_MODEL === 'arena-auto' ? 'Ai1.0 Auto' : DEFAULT_MODEL,
    hint: PRESET.label,
    desc:
      DEFAULT_MODEL === 'arena-auto'
        ? 'เลือกโมเดลให้อัตโนมัติตามงาน (Arena Auto) — แนะนำให้เริ่มที่นี่'
        : `โมเดลตั้งต้นของ ${PRESET.label}`,
  },
];

/* ------------------------------------------------------- model catalog -- */
let modelCache = { at: 0, list: FALLBACK_MODELS };
let activeModel = DEFAULT_MODEL;

const NON_CHAT = /(tts|image|imagen|embedding|aqa|learnlm|video|veo|audio|whisper|realtime|moderation)/i;

/** Pick a usable default when the configured model id is not available on this account. */
function pickModel(ids) {
  if (!ids.length) return DEFAULT_MODEL;
  if (ids.includes(DEFAULT_MODEL)) return DEFAULT_MODEL;
  const version = (id) => {
    const m = id.match(/(\d+)(?:\.(\d+))?/);
    return m ? Number(m[1]) + Number('0.' + (m[2] || 0)) : 0;
  };
  const prefs = [
    /^(arena-auto|arena\/auto)$/i,
    /flash-latest$/i,
    /pro-latest$/i,
  ];
  for (const re of prefs) {
    const hit = ids.find((id) => re.test(id));
    if (hit) return hit;
  }
  const flashes = ids
    .filter((id) => /flash/i.test(id) && !NON_CHAT.test(id))
    .sort((a, b) => version(b) - version(a));
  if (flashes.length) return flashes[0];
  return ids[0];
}

/** Ordered fallbacks to try when a model id is rejected (e.g. retired by the provider). */
function modelCandidates(requested) {
  const ids = modelCache.list.map((m) => m.id);
  const out = [];
  const push = (id) => {
    if (id && !out.includes(id)) out.push(id);
  };
  push(requested);
  push(AUTO_MODEL);
  ids.filter((id) => /-latest$/.test(id)).forEach(push);
  ids.filter((id) => /flash|mini|haiku/i.test(id) && !NON_CHAT.test(id)).forEach(push);
  ids.forEach(push);
  return out.slice(0, 5);
}

function prettify(id) {
  return id
    .replace(/^arena\//, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

async function fetchModels(force) {
  if (!force && Date.now() - modelCache.at < 10 * 60_000 && modelCache.list.length > 1) return modelCache.list;
  if (!API_KEY) return modelCache.list;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(`${BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${API_KEY}`, 'x-api-key': API_KEY },
      signal: ctl.signal,
    }).finally(() => clearTimeout(timer));
    if (!r.ok) throw new Error(`models ${r.status}`);
    const json = await r.json();
    const rows = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
    // Google returns "models/gemini-…" and mixes in TTS/image models; normalise and filter.
    const all = rows
      .map((m) => (typeof m === 'string' ? m : m.id || m.name))
      .filter(Boolean)
      .map((id) => String(id).replace(/^models\//, ''));
    const chatable = all.filter((id) => !NON_CHAT.test(id));
    const ids = [...new Set((chatable.length ? chatable : all).slice(0, 60))];

    const list = ids.map((id) => ({
      id,
      label: id === AUTO_MODEL ? 'Ai1.0 Auto' : prettify(id),
      hint: id === AUTO_MODEL ? 'router' : 'direct',
      desc: id === AUTO_MODEL ? 'เลือกโมเดลอัตโนมัติตามงาน (Arena Auto)' : `โมเดลตรง: ${id}`,
    }));
    if (list.length) {
      modelCache = { at: Date.now(), list };
      activeModel = pickModel(ids);
    }
  } catch (err) {
    log('model catalog failed:', err.message);
  }
  return modelCache.list;
}

/* -------------------------------------------------------------- helpers -- */
const now = () => Date.now();
const log = (...a) => console.log(new Date().toISOString(), ...a);

function sse(res, payload) {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function estimateTokens(text) {
  return Math.max(1, Math.round(String(text || '').length / 4));
}

/** Rough tool-intent detection, used for the status timeline. */
function planFor(messages) {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const text = String(last?.content || '').toLowerCase();
  const steps = ['ทำความเข้าใจคำขอ'];
  if (/ค้น|search|วิจัย|research|ล่าสุด|latest|ข่าว|news/.test(text)) steps.push('ค้นข้อมูลบนเว็บ');
  if (/โค้ด|code|แก้บั๊ก|debug|function|api|sql|สร้างเว็บ|เว็บไซต์/.test(text)) steps.push('ร่างและตรวจโค้ด');
  if (/ไฟล์|file|เอกสาร|pdf|sheet|ตาราง/.test(text)) steps.push('อ่านไฟล์แนบ');
  steps.push('เรียบเรียงคำตอบ');
  return steps;
}

/* ------------------------------------------------------------ demo mode -- */
function demoAnswer(messages, model) {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const ask = String(last?.content || '').trim() || 'งานที่ยังไม่ได้ระบุ';
  const short = ask.length > 90 ? ask.slice(0, 90) + '…' : ask;

  return [
    `## แผนทำงานสำหรับ “${short}”`,
    '',
    'ตอนนี้ Ai1.0 ทำงานใน **โหมดตัวอย่าง** เพราะยังเชื่อมต่อผู้ให้บริการโมเดลไม่สำเร็จ ' +
      'ตรวจ `AI_BASE_URL` และคีย์ใน `.env` แล้วรีสตาร์ตเซิร์ฟเวอร์ คำตอบจะถูกแทนที่ด้วยโมเดลจริงแบบสตรีมมิ่ง',
    '',
    '### สิ่งที่ผมจะทำ',
    '1. แยกโจทย์ออกเป็นงานย่อยที่ตรวจสอบผลได้',
    '2. เลือกเครื่องมือที่ต้องใช้ (ค้นเว็บ / รันโค้ด / อ่านไฟล์)',
    '3. ลงมือทำ แล้วสรุปผลพร้อมข้อจำกัดอย่างตรงไปตรงมา',
    '',
    '### ตัวอย่างโค้ดที่พร้อมใช้',
    '```js',
    '// เรียก Ai1.0 ผ่าน endpoint ภายในของเว็บนี้',
    "const res = await fetch('/api/chat', {",
    "  method: 'POST',",
    "  headers: { 'Content-Type': 'application/json' },",
    '  body: JSON.stringify({',
    `    model: '${model || DEFAULT_MODEL}',`,
    "    messages: [{ role: 'user', content: 'สวัสดี Ai1.0' }],",
    '  }),',
    '});',
    '```',
    '',
    '> คีย์ API ถูกเก็บไว้ฝั่งเซิร์ฟเวอร์เท่านั้น เบราว์เซอร์จะไม่เห็นคีย์',
    '',
    `**สรุป:** พร้อมรับงาน “${short}” — ตรวจการตั้งค่าใน \`.env\` เพื่อให้ได้คำตอบจากโมเดลจริง`,
  ].join('\n');
}

/* -------------------------------------------------------------- app ------ */
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    name: 'Ai1.0',
    version: '1.0.0',
    provider: PROVIDER,
    providerLabel: PRESET.label,
    model: activeModel,
    keyConfigured: Boolean(API_KEY),
    upstream: new URL(BASE_URL).host,
    time: new Date().toISOString(),
  });
});

app.get('/api/models', async (req, res) => {
  const list = await fetchModels(false);
  res.json({
    models: list.map((m) => ({ ...m, available: Boolean(API_KEY) })),
    model: activeModel,
    keyConfigured: Boolean(API_KEY),
  });
});

/* --- upstream streaming chat ------------------------------------------------- */
async function streamUpstream(res, { model, messages, temperature }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  res.on('close', () => controller.abort());

  const upstream = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    signal: controller.signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
      'x-api-key': API_KEY,
    },
    body: JSON.stringify({
      model: model || DEFAULT_MODEL,
      messages,
      temperature: typeof temperature === 'number' ? temperature : 0.7,
      stream: true,
    }),
  }).finally(() => clearTimeout(timeout));

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => '');
    const err = new Error(`upstream ${upstream.status}: ${detail.slice(0, 300)}`);
    err.status = upstream.status;
    err.body = detail;
    throw err;
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let outTokens = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const chunk = trimmed.slice(5).trim();
      if (!chunk || chunk === '[DONE]') continue;
      let json;
      try {
        json = JSON.parse(chunk);
      } catch {
        continue;
      }
      const delta =
        json.choices?.[0]?.delta?.content ??
        json.choices?.[0]?.message?.content ??
        json.delta ??
        '';
      if (delta) {
        full += delta;
        outTokens += 1;
        sse(res, { type: 'delta', text: delta });
      }
    }
  }
  return { text: full, tokens: outTokens || estimateTokens(full) };
}

function emitText(res, text, size = 90) {
  for (let i = 0; i < text.length; i += size) sse(res, { type: 'delta', text: text.slice(i, i + size) });
  return estimateTokens(text);
}

/* --- local streaming demo ---------------------------------------------------- */
function streamDemo(res, { messages, model }) {
  return new Promise((resolve) => {
    const text = demoAnswer(messages, model);
    const parts = text.match(/\s*\S+/g) || [text];
    let i = 0;
    let sent = '';
    const tick = () => {
      if (res.writableEnded) return resolve({ text: sent, tokens: estimateTokens(sent), aborted: true });
      if (i >= parts.length) return resolve({ text: sent, tokens: estimateTokens(sent) });
      const chunk = parts.slice(i, i + 3).join('');
      i += 3;
      sent += chunk;
      sse(res, { type: 'delta', text: chunk });
      setTimeout(tick, 18 + Math.random() * 26);
    };
    tick();
  });
}

app.post('/api/chat', async (req, res) => {
  const { messages = [], model, temperature = 0.7, mode = 'act' } = req.body || {};
  await fetchModels(false); // make sure the fallback chain knows real model ids
  const requested = model || activeModel;
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages[] is required' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.on('error', () => {});
  req.on('aborted', () => res.end());

  const started = now();
  const plan = planFor(messages);
  plan.forEach((label, i) => setTimeout(() => sse(res, { type: 'status', label, step: i + 1, total: plan.length }), i * 260));

  let result = { text: '', tokens: 0, demo: true, error: null };
  let usedModel = requested;

  try {
    if (!API_KEY) throw new Error(`missing ${PRESET.keyEnv} (AI_PROVIDER=${PROVIDER})`);
    const system = {
      role: 'system',
      content:
        mode === 'plan'
          ? 'You are Ai1.0. Reply with a concise numbered plan only. No preamble.'
          : 'You are Ai1.0, a capable agent. Answer in the language the user writes in, be concrete, and use markdown.',
    };
    const clean = [system, ...messages.filter((m) => m.role !== 'system').map(({ role, content }) => ({ role, content }))];
    const candidates = modelCandidates(usedModel);
    let lastErr = null;

    for (const [i, candidate] of candidates.entries()) {
      try {
        if (i > 0) sse(res, { type: 'status', label: `สลับไปใช้ ${candidate}` });
        result = await streamUpstream(res, { model: candidate, messages: clean, temperature });
        usedModel = candidate;
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const modelProblem = [400, 404, 422].includes(err.status);
        log(`model "${candidate}" failed (${err.status})${modelProblem ? ' → trying next' : ''}`);
        if (!modelProblem || i === candidates.length - 1) throw err;
      }
    }
    if (lastErr) throw lastErr;
    result.demo = false;
  } catch (err) {
    log('upstream failed:', err.message);
    const billing = err.status === 402 || /insufficient_credits|billing/i.test(err.body || err.message);

    if (billing) {
      const link = 'https://platform.arena.ai/dashboard/billing';
      const note = [
        '## เครดิต Arena ไม่พอสำหรับคำขอนี้',
        '',
        'ผู้ให้บริการตอบกลับ **HTTP 402 · `insufficient_credits_for_request`** — แปลว่า คีย์และ endpoint ทำงานถูกต้อง (ดึงรายการโมเดลได้ปกติ) แต่ยอดเงินใน workspace ไม่พอจ่ายค่าคำขอนี้',
        '',
        `👉 เติมเงินที่ ${link} แล้วลองส่งข้อความอีกครั้ง`,
        '',
        '### หรือสลับไปใช้ผู้ให้บริการฟรี (ไม่ต้องผูกบัตร)',
        'ตั้งค่าใน Environment แล้วรีสตาร์ต:',
        '```ini',
        'AI_PROVIDER=gemini        # gemini | groq | openrouter | openai | ollama | arena',
        'GEMINI_API_KEY=<คีย์ฟรีจาก aistudio.google.com/apikey>',
        '```',
        '',
        '> ระหว่างนี้ระบบจะไม่แต่งคำตอบขึ้นมาเอง เพื่อไม่ให้เข้าใจผิดว่าเป็นคำตอบจากโมเดลจริง',
      ].join('\n');
      result = {
        text: note,
        tokens: emitText(res, note),
        demo: false,
        error: `402 insufficient_credits_for_request — เติมเงินที่ ${link}`,
      };
    } else {
      const demo = await streamDemo(res, { messages, model });
      result = { ...demo, demo: true, error: `เชื่อมต่อโมเดลไม่สำเร็จ: ${String(err.message).slice(0, 140)}` };
    }
  }

  if (!res.writableEnded && !res.destroyed) sse(res, {
    type: 'done',
    stats: {
      tokens: result.tokens,
      ms: now() - started,
      demo: Boolean(result.demo),
      model: usedModel,
      error: result.error || null,
    },
  });
  if (!res.writableEnded) res.end();
});

/* --- one-shot upstream diagnostic (safe: never returns the key) ----------- */
let diagCache = { at: 0, data: null };

app.get('/api/diagnose', async (req, res) => {
  if (Date.now() - diagCache.at < 60_000 && diagCache.data) {
    return res.json({ cached: true, ...diagCache.data });
  }
  const out = {
    baseUrl: BASE_URL,
    defaultModel: activeModel,
    keyConfigured: Boolean(API_KEY),
    provider: PROVIDER,
    keyEnv: PRESET.keyEnv,
    node: process.version,
    models: null,
    chat: null,
  };

  try {
    const t0 = now();
    const r = await fetch(`${BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${API_KEY}`, 'x-api-key': API_KEY },
      signal: AbortSignal.timeout(15000),
    });
    const body = await r.text();
    let ids = [];
    try {
      const j = JSON.parse(body);
      ids = (j.data || j.models || []).map((m) => (typeof m === 'string' ? m : m.id)).filter(Boolean);
    } catch {
      /* keep raw */
    }
    out.models = { status: r.status, ms: now() - t0, count: ids.length, ids: ids.slice(0, 25), sample: body.slice(0, 240) };
  } catch (err) {
    out.models = { error: err.message };
  }

  try {
    const t0 = now();
    const r = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}`, 'x-api-key': API_KEY },
      body: JSON.stringify({
        model: activeModel,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 8,
      }),
      signal: AbortSignal.timeout(25000),
    });
    const body = await r.text();
    out.chat = { status: r.status, ok: r.ok, ms: now() - t0, model: activeModel, sample: body.slice(0, 400) };
  } catch (err) {
    out.chat = { error: err.message };
  }

  out.at = new Date().toISOString();
  diagCache = { at: now(), data: out };
  res.json(out);
});

app.get('/api/config', async (req, res) => {
  const list = await fetchModels(false);
  res.json({
    name: 'Ai1.0',
    provider: PROVIDER,
    providerLabel: PRESET.label,
    models: list,
    model: activeModel,
    keyConfigured: Boolean(API_KEY),
  });
});

app.use(
  express.static(path.join(__dirname, 'public'), {
    extensions: ['html'],
    etag: true,
    lastModified: true,
    setHeaders(res) {
      // Always revalidate: a stale cached app.js/styles.css hides UI fixes for up to an hour.
      res.setHeader('Cache-Control', 'no-cache');
    },
  })
);
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

process.on('uncaughtException', (err) => log('uncaught:', err.message));
process.on('unhandledRejection', (err) => log('unhandled:', err?.message || err));

app.listen(PORT, HOST, () => {
  log(`Ai1.0 running → http://${HOST}:${PORT}`);
  log(`model: ${DEFAULT_MODEL} · upstream: ${BASE_URL} · key: ${API_KEY ? 'configured' : 'MISSING'}`);
});
