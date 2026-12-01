// translate-server.mjs
// Local:  node translate-server.mjs
// Render: Start Command = npm start
import express from "express";
import cors from "cors";
import translate from "google-translate-api-x";

const app = express();


const ALLOWED_ORIGINS = (
  process.env.ALLOWED_ORIGINS ||
  "https://mhcreatix.com,https://www.mhcreatix.com,http://localhost:5173,http://localhost:8080"
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      // origin nahi hota jab curl / server-to-server call ho
      if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      cb(new Error("Not allowed by CORS"));
    },
  }),
);
app.use(express.json({ limit: "1mb" }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===== LANG MAP (Google ko zh-CN chahiye) =====
const MAP = { zh: "zh-CN" };

// ===== SESSION CACHE (request khatam = delete) =====
const sessions = new Map(); // sid -> { cache, timer }
function getSession(sid) {
  let s = sessions.get(sid);
  if (!s) {
    s = { cache: {} };
    sessions.set(sid, s);
  }
  clearTimeout(s.timer);
  s.timer = setTimeout(() => sessions.delete(sid), 10 * 60 * 1000); // safety: 10 min
  return s;
}

// ===== PLACEHOLDER PROTECT =====
function protect(s) {
  const tokens = [];
  const text = s.replace(/\{[^}]*\}/g, (m) => {
    tokens.push(m);
    return `ZZ${tokens.length - 1}ZZ`;
  });
  return { text, tokens };
}
const restore = (s, tokens) =>
  s.replace(/ZZ(\d+)ZZ/g, (_, i) => tokens[+i] ?? "");
const toks = (s) => (s.match(/\{[^}]*\}/g) || []).sort().join("|");

// ===== CONCURRENCY LIMIT =====
let active = 0;
const queue = [];
const MAX = 5;
function limit(fn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      active++;
      try {
        resolve(await fn());
      } catch (e) {
        reject(e);
      } finally {
        active--;
        queue.shift()?.();
      }
    };
    active < MAX ? run() : queue.push(run);
  });
}

// ===== TRANSLATE WITH RETRY =====
async function translateOne(text, to) {
  for (let i = 0; i < 5; i++) {
    try {
      return (await translate(text, { from: "en", to })).text;
    } catch {
      await sleep(3000 * (i + 1)); // 3s, 6s, 9s...
    }
  }
  return null;
}

// ===== HEALTH CHECK (Render ke liye) =====
app.get("/", (req, res) => res.json({ ok: true, service: "translate" }));

// ===== ROUTE: TRANSLATE =====
app.post("/translate", async (req, res) => {
  try {
    const { text, to, sid } = req.body || {};
    if (!text || !to)
      return res.status(400).json({ error: "text and to required" });

    const session = sid ? getSession(sid) : null;
    const key = `${to}::${text}`;
    if (session?.cache[key]) return res.json({ text: session.cache[key] });

    const { text: safe, tokens } = protect(text);
    const out = await limit(async () => {
      const r = await translateOne(safe, MAP[to] || to);
      await sleep(150);
      return r;
    });
    if (!out) return res.status(502).json({ error: "translation failed" });

    const final = restore(out, tokens);
    if (session && toks(final) === toks(text)) session.cache[key] = final;
    res.json({ text: final });
  } catch (err) {
    console.error("Translate route error:", err);
    res.status(500).json({ error: "server error" });
  }
});

// ===== ROUTE: CLEAR CACHE =====
app.post("/clear", (req, res) => {
  const s = sessions.get(req.body?.sid);
  if (s) {
    clearTimeout(s.timer);
    sessions.delete(req.body.sid);
  }
  res.json({ ok: true });
});

// ===== START =====
// Render PORT deta hai; local par 3001. 0.0.0.0 zaroori hai warna Render ko nazar nahi aata.
const PORT = process.env.PORT || 3001;
app.listen(PORT, "0.0.0.0", () =>
  console.log(`Translate service running on port ${PORT}`),
);