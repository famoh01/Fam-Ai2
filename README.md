# Ai1.0 — Agent Console

เว็บคอนโซลเอเจนต์แบบครบวงจร หน้าตาแนวเดียวกับหน้าจอเอเจนต์ยุคใหม่ (ไซด์บาร์เซสชัน, ตัวเขียนคำสั่งที่รองรับเครื่องมือ, แผงบริบท, ธีมสว่าง/มืด) แต่เป็น **งานออกแบบและข้อความของ Ai1.0 เองทั้งหมด** ไม่ได้คัดลอกโลโก้ แบรนด์ หรือข้อความของเว็บไซต์อื่นมาใช้

![status](https://img.shields.io/badge/version-1.0.0-7c5cff)

## เริ่มใช้งาน

```bash
npm install
cp .env.example .env     # แล้วใส่คีย์จริง
npm start                # http://localhost:3000
```

ต้องใช้ Node 18+ (มี `fetch` ในตัว) โปรเจกต์นี้ทดสอบบน Node 22

## ฟีเจอร์

| หมวด | รายละเอียด |
| --- | --- |
| แชทแบบสตรีมมิ่ง | ตอบทีละคำผ่าน Server-Sent Events พร้อมปุ่มหยุด (Esc) |
| ไทม์ไลน์การทำงาน | แสดงขั้นตอน วิเคราะห์ → ค้นเว็บ/เขียนโค้ด → เรียบเรียง |
| Markdown | หัวข้อ, รายการ, ตาราง, ลิงก์, บล็อกโค้ดพร้อมไฮไลต์และปุ่มคัดลอก |
| เซสชัน | สร้าง/ค้นหา/ลบ จัดกลุ่มวันนี้–เมื่อวาน–7 วัน เก็บใน localStorage |
| Command palette | `⌘K` / `Ctrl+K` ค้นเซสชันและสั่งงานด่วน |
| โมเดล | สลับ Ai1.0 Agent / Fast / Reason ผ่าน API `/api/models` |
| แผงบริบท | โหมด Plan–Act, อุณหภูมิ, คำสั่งระบบ, ไฟล์แนบ, มาตรวัดโทเคน |
| ธีม | มืด/สว่าง สลับได้และจำค่าไว้ |
| Responsive | ยุบไซด์บาร์/แผงขวาบนจอเล็ก |

## ผู้ให้บริการที่รองรับ (OpenAI-compatible ทุกเจ้า)

สลับได้ด้วย `AI_PROVIDER` — ไม่ต้องแก้โค้ด

| `AI_PROVIDER` | คีย์ที่ใช้ | Base URL | โมเดลตั้งต้น | ค่าใช้จ่าย |
| --- | --- | --- | --- | --- |
| `arena` *(ค่าเริ่มต้น)* | `ARENA_API_KEY` | `api.arena.ai/v1` | `arena-auto` | ต้องมีเครดิต |
| `gemini` | `GEMINI_API_KEY` | `generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.0-flash` | **ฟรี** (free tier) |
| `groq` | `GROQ_API_KEY` | `api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | **ฟรี** (free tier) |
| `openrouter` | `OPENROUTER_API_KEY` | `openrouter.ai/api/v1` | `…llama-3.3-70b-instruct:free` | มีโมเดลฟรี |
| `openai` | `OPENAI_API_KEY` | `api.openai.com/v1` | `gpt-4o-mini` | จ่ายตามใช้ |
| `ollama` | – | `127.0.0.1:11434/v1` | `llama3.2` | ฟรี (รันในเครื่อง) |

ตัวอย่างสลับไปใช้ฟรี (ไม่ต้องผูกบัตร):

```ini
AI_PROVIDER=gemini
GEMINI_API_KEY=AIza...
```

- คีย์ของ provider ที่เลือกจะถูกใช้ก่อนเสมอ (สลับ provider แล้วไม่หยิบคีย์เก่าไปใช้ผิด) และคีย์ Arena จะถูกใช้เฉพาะ provider `arena` เท่านั้น
- ถ้าเคยสร้าง service จาก blueprint เวอร์ชันเก่า จะมี `AI_BASE_URL` / `AI_MODEL` ของ Arena ค้างอยู่ — **ไม่ต้องลบ** ระบบจะข้ามค่าเหล่านี้เองเมื่อ provider ไม่ใช่ arena
- ถ้าต้องการกำหนดเองทั้งหมด: `AI_BASE_URL` + `AI_MODEL` + `AI_API_KEY`
- ตรวจสถานะจริงได้ที่ `GET /api/diagnose` (ไม่เปิดเผยคีย์)

## โครงสร้าง

```
server.js          Express: static + /api/chat (SSE proxy) + /api/health + /api/models
public/index.html  โครงหน้าเว็บ
public/styles.css  ธีมและคอมโพเนนต์ทั้งหมด
public/app.js      สถานะ แชท สตรีมมิ่ง markdown และคีย์ลัด
legacy/            เวอร์ชันเก่า AIFinder (เก็บไว้ ไม่ได้ผูกกับเซิร์ฟเวอร์นี้)
```

## API

| Method | Path | คำอธิบาย |
| --- | --- | --- |
| GET | `/api/health` | สถานะระบบ (`keyConfigured`, upstream) |
| GET | `/api/config` | รายการโมเดลสำหรับ UI (ไม่ส่งคีย์ออกไป) |
| GET | `/api/models` | รายการโมเดล + สถานะการเชื่อมต่อ |
| POST | `/api/chat` | `{ messages, model, mode, temperature }` → สตรีม `text/event-stream` |

อีเวนต์ที่สตรีมกลับมา: `{type:"status"}`, `{type:"delta"}`, `{type:"done", stats}`

## การตั้งค่า (`.env`)

```ini
ARENA_API_KEY=sk-...        # เก็บฝั่งเซิร์ฟเวอร์เท่านั้น
AI_BASE_URL=https://api.arena.ai/v1
AI_MODEL=arena-agent
PORT=3000
```

- ฝั่งเซิร์ฟเวอร์เรียก `${AI_BASE_URL}/chat/completions` แบบ OpenAI-compatible และแปลงสตรีมส่งต่อให้เบราว์เซอร์
- ถ้าเรียกปลายทางไม่สำเร็จ ระบบจะเข้าสู่ **โหมดตัวอย่าง** ตอบด้วยคำตอบสำรองในเครื่อง UI จะติดป้าย “โหมดตัวอย่าง” ไว้ชัดเจน เพื่อไม่ให้เข้าใจผิดว่าเป็นคำตอบจากโมเดลจริง
- ตั้ง `AI_BASE_URL` ให้ตรงกับ endpoint ที่คีย์ของคุณใช้งานได้จริง (ค่าตั้งต้นเป็นเพียงตัวอย่าง)

## ความปลอดภัยของคีย์

- คีย์อยู่ใน `.env` ซึ่งถูกใส่ใน `.gitignore` แล้ว — **ห้าม commit** และห้ามวางคีย์ใน `public/`
- เบราว์เซอร์ไม่เคยเห็นคีย์: ตรวจได้จาก `/api/config` และไฟล์ใน `public/`
- คีย์ที่เคยพิมพ์ในแชทควรถือว่า “รั่วไหลแล้ว” → ควรออกคีย์ใหม่ (rotate) แล้วอัปเดต `.env`
- เมื่อ deploy จริง ควรเพิ่ม rate limit และตรวจสิทธิ์ผู้ใช้ก่อนเปิดให้คนอื่นใช้

## ขึ้นออนไลน์

### 1) GitHub Pages — หน้าเว็บสาธารณะ (ไม่มีความลับ)

มี workflow `.github/workflows/pages.yml` คอย deploy โฟลเดอร์ `public/` ขึ้น Pages อัตโนมัติเมื่อ push เข้า `main` หรือ branch `arena/**`

- เปิดใช้ครั้งแรก: Settings → Pages → Source: **GitHub Actions**
- URL: `https://<user>.github.io/Fam-Ai2/`
- บน Pages ไม่มี backend → หน้าเว็บจะสลับเป็น **โหมดตัวอย่าง** และสตรีมคำตอบตัวอย่างในเบราว์เซอร์ พร้อมป้ายบอกชัดเจน
- **ห้ามใส่คีย์ในไฟล์ที่ deploy ขึ้น Pages** เพราะใครก็เปิด DevTools หรือ `curl` ดู source แล้วเห็นได้ทันที

### 2) Render / Railway / VPS — ตัวเต็มที่มีคีย์

repo นี้มี `render.yaml` พร้อมใช้: New → Blueprint → เลือก repo → ใส่ `ARENA_API_KEY` ในช่อง Environment (ค่า `sync: false` จะไม่ถูกเก็บลง repo) แล้ว deploy

### ทำไมไม่ฝังคีย์ลงเว็บ static

คีย์ที่อยู่ใน HTML/JS คือคีย์ที่ใครก็ขโมยไปใช้ได้ (บอทสแกน GitHub ทุกนาที) วิธีที่ถูกคือให้เบราว์เซอร์เรียก backend ของเรา แล้ว backend จึงแนบ `Authorization: Bearer <คีย์>` ไปหาโมเดล — ซึ่งคือ `/api/chat` ในโปรเจกต์นี้

## สคริปต์

```bash
npm start     # รันเซิร์ฟเวอร์
npm run check # ตรวจไวยากรณ์ server.js และ public/app.js
```

## หมายเหตุด้านการออกแบบ

หน้าเว็บนี้ได้แรงบันดาลใจเชิงโครงสร้างจากหน้าจอเอเจนต์สมัยใหม่ (ไซด์บาร์ + เธรดบทสนทนา + คอมโพเซอร์ + แผงบริบท) แต่ใช้ชุดสี โลโก้ ข้อความ ภาพ และโค้ดของโปรเจกต์นี้เอง จึงไม่ใช่สำเนาของเว็บไซต์ใด ๆ และไม่ควรนำไปใช้แอบอ้างแบรนด์อื่น
