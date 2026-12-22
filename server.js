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
const API_KEY = process.env.ARENA_API_KEY || process.env.AI_API_KEY || '';
const BASE_URL = (process.env.AI_BASE_URL || 'https://api.arena.ai/v1').replace(/\/+$/, '');
const DEFAULT_MODEL = process.env.AI_MODEL || 'arena-agent';

const MODELS = [
  {
    id: DEFAULT_MODEL,
    label: 'Ai1.0 Agent',
    hint: 'Reasoning + tools',
    desc: 'เอเจนต์หลักของ Ai1.0 วางแผน ใช้เครื่องมือ และลงมือทำจนจบงาน',
  },
  {
    id: 'arena-fast',
    label: 'Ai1.0 Fast',
    hint: 'Low latency',
    desc: 'ตอบเร็วสำหรับงานเบา สรุป อธิบาย และร่างข้อความ',
  },
  {
    id: 'arena-reason',
    label: 'Ai1.0 Reason',
    hint: 'Deep think',
    desc: 'ใช้เวลาคิดนานขึ้น เหมาะกับโจทย์คณิต ตรรกะ และการวางสถาปัตยกรรม',
  },
];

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
    model: DEFAULT_MODEL,
    keyConfigured: Boolean(API_KEY),
    upstream: new URL(BASE_URL).host,
    time: new Date().toISOString(),
  });
});

app.get('/api/models', (req, res) => {
  res.json({
    models: MODELS.map((m) => ({ ...m, available: Boolean(API_KEY) })),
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
  const { messages = [], model = DEFAULT_MODEL, temperature = 0.7, mode = 'act' } = req.body || {};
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

  try {
    if (!API_KEY) throw new Error('missing ARENA_API_KEY');
    const system = {
      role: 'system',
      content:
        mode === 'plan'
          ? 'You are Ai1.0. Reply with a concise numbered plan only. No preamble.'
          : 'You are Ai1.0, a capable agent. Answer in the language the user writes in, be concrete, and use markdown.',
    };
    result = await streamUpstream(res, {
      model,
      messages: [system, ...messages.filter((m) => m.role !== 'system').map(({ role, content }) => ({ role, content }))],
      temperature,
    });
    result.demo = false;
  } catch (err) {
    log('upstream failed → demo mode:', err.message);
    result.error = err.message;
    const demo = await streamDemo(res, { messages, model });
    result = { ...demo, demo: true, error: err.message };
  }

  if (!res.writableEnded && !res.destroyed) sse(res, {
    type: 'done',
    stats: {
      tokens: result.tokens,
      ms: now() - started,
      demo: Boolean(result.demo),
      model,
      error: result.error ? 'คำตอบนี้มาจากโหมดตัวอย่าง (เชื่อมต่อ API ไม่สำเร็จ)' : null,
    },
  });
  if (!res.writableEnded) res.end();
});

app.get('/api/config', (req, res) => {
  res.json({
    name: 'Ai1.0',
    models: MODELS,
    model: DEFAULT_MODEL,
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
