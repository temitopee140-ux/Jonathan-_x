// AgricMate market: crop price board (reported by users) and buy/sell posts.
// Everything needs a signed-in account. Storage: the same Upstash/Vercel KV as accounts.
const crypto = require("crypto");
const L = require("./_lib");

const CROPS = [
  ["yam", "Yam"], ["maize", "Maize (corn)"], ["rice", "Rice (local, paddy or milled)"], ["cassava", "Cassava"], ["garri", "Garri"],
  ["tomato", "Tomato"], ["pepper", "Pepper"], ["onion", "Onion"], ["beans", "Beans"], ["plantain", "Plantain"],
  ["palmoil", "Palm oil"], ["groundnut", "Groundnut"], ["soybean", "Soybean"], ["cocoa", "Cocoa"], ["vegetables", "Vegetables"], ["other", "Other"],
];
const UNITS = ["kg", "bag", "basket", "tuber", "bunch", "litre", "crate", "piece"];
const LAND_UNITS = ["total", "year", "month", "hectare", "acre", "plot"];
const KIND_TYPES = { produce: ["sell", "buy"], land: ["sell", "buy", "rent", "rentwant"] };
const CROP_IDS = CROPS.map((c) => c[0]);

const MAX_ACTIVE = 5, MAX_POSTS_DAY = 3, MAX_REPORTS_DAY = 10, POST_DAYS = 30, HIDE_AFTER = 3;
const MAX_PHOTO = 130000; // characters of the data URL (about 95 KB)

const bad = (res, c, e) => res.status(c).json({ error: e });
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const num = (v) => { const n = Number(String(v == null ? "" : v).replace(/[,\s₦]/g, "")); return Number.isFinite(n) ? n : NaN; };

function phoneNorm(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (/^0\d{10}$/.test(d)) return "234" + d.slice(1);
  if (/^234\d{10}$/.test(d)) return d;
  if (/^[789]\d{9}$/.test(d)) return "234" + d;
  if (/^[1-9]\d{7,14}$/.test(d)) return d;
  return "";
}

const median = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

async function prices() {
  const out = [];
  const lists = await Promise.all(CROP_IDS.map((id) => L.kv(["LRANGE", "pr:" + id, "0", "49"])));
  const cutoff = Date.now() - 14 * 86400e3;
  CROPS.forEach(([id, name], i) => {
    const rows = (lists[i] || []).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter((r) => r && r.ts > cutoff);
    if (!rows.length) { out.push({ id, name, n: 0 }); return; }
    const count = {}; rows.forEach((r) => { count[r.u] = (count[r.u] || 0) + 1; });
    const unit = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const use = rows.filter((r) => r.u === unit);
    const ps = use.map((r) => r.p);
    const latest = use.slice().sort((a, b) => b.ts - a.ts)[0];
    out.push({ id, name, n: use.length, unit, median: median(ps), min: Math.min(...ps), max: Math.max(...ps), place: latest.pl, ts: latest.ts });
  });
  return out;
}

async function activeIds(email) {
  const ids = (await L.kv(["SMEMBERS", "mu:" + email])) || [];
  if (!ids.length) return [];
  const vals = await L.kv(["MGET", ...ids.map((i) => "m:" + i)]);
  const live = [];
  for (let n = 0; n < ids.length; n++) { if (vals[n]) live.push(ids[n]); else await L.kv(["SREM", "mu:" + email, ids[n]]); }
  return live;
}

async function dropPost(id, email) {
  await L.kv(["DEL", "m:" + id]); await L.kv(["DEL", "mp:" + id]); await L.kv(["ZREM", "mlist", id]);
  if (email) await L.kv(["SREM", "mu:" + email, id]);
  await L.kv(["SREM", "mflag", id]); await L.kv(["DEL", "mrep:" + id]);
}

function pub(p, me) {
  return { id: p.id, kind: p.kind || "produce", type: p.type, title: p.title, price: p.price, unit: p.unit, qty: p.qty, place: p.place, phone: p.phone, desc: p.desc, photo: !!p.photo, ts: p.ts, mine: p.email === me };
}

async function list(me) {
  const ids = (await L.kv(["ZREVRANGE", "mlist", "0", "79"])) || [];
  if (!ids.length) return [];
  const vals = await L.kv(["MGET", ...ids.map((i) => "m:" + i)]);
  const out = [];
  for (let n = 0; n < ids.length; n++) {
    if (!vals[n]) { await L.kv(["ZREM", "mlist", ids[n]]); continue; }
    try { out.push(pub(JSON.parse(vals[n]), me)); } catch {}
  }
  return out;
}

module.exports = async (req, res) => {
  if (!L.kvReady()) return bad(res, 500, "The database is not set up yet.");

  // Photos are plain <img> requests, so they cannot carry a sign-in. Ids are random and long.
  if (req.method === "GET") {
    const id = String((req.query && req.query.photo) || "");
    if (!/^[a-f0-9]{16}$/.test(id)) return bad(res, 400, "Bad id.");
    try {
      const d = await L.kv(["GET", "mp:" + id]);
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(d || "");
      if (!m) return bad(res, 404, "No photo.");
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.status(200).send(Buffer.from(m[1], "base64"));
    } catch { return bad(res, 500, "Could not load the photo."); }
  }
  if (req.method !== "POST") return bad(res, 405, "Use POST.");

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  try {
    const acct = await L.authFrom(req);
    if (!acct) return res.status(401).json({ error: "Please sign in to use the market.", code: "auth" });
    const me = acct.email, action = String(body.action || "");
    const day = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);

    if (action === "prices") return res.status(200).json({ crops: CROPS.map(([id, name]) => ({ id, name })), units: UNITS, landUnits: LAND_UNITS, prices: await prices() });

    if (action === "report") {
      const crop = String(body.crop || ""), unit = String(body.unit || "");
      const p = Math.round(num(body.price)), place = clean(body.place, 40);
      if (!CROP_IDS.includes(crop)) return bad(res, 400, "Pick a crop.");
      if (!UNITS.includes(unit)) return bad(res, 400, "Pick a unit.");
      if (!(p >= 1 && p <= 10000000)) return bad(res, 400, "Enter a price in naira.");
      if (place.length < 2) return bad(res, 400, "Type the town or market.");
      if (await L.kv(["EXISTS", "mban:" + me])) return bad(res, 403, "You cannot post here.");
      const k = "prl:" + me + ":" + day;
      const n = await L.kv(["INCR", k]); if (n === 1) await L.kv(["EXPIRE", k, "90000"]);
      if (n > MAX_REPORTS_DAY) return bad(res, 429, "That is enough price reports for today. Thank you!");
      await L.kv(["LPUSH", "pr:" + crop, JSON.stringify({ p, u: unit, pl: place, ts: Date.now() })]);
      await L.kv(["LTRIM", "pr:" + crop, "0", "49"]);
      return res.status(200).json({ ok: true, prices: await prices() });
    }

    if (action === "list") return res.status(200).json({ posts: await list(me), max: MAX_ACTIVE });

    if (action === "post") {
      if (await L.kv(["EXISTS", "mban:" + me])) return bad(res, 403, "You cannot post here.");
      const kind = body.kind === "land" ? "land" : "produce";
      const type = KIND_TYPES[kind].includes(body.type) ? body.type : "sell";
      const title = clean(body.title, 60), place = clean(body.place, 40), desc = clean(body.desc, 300), qty = clean(body.qty, 30);
      const unit = (kind === "land" ? LAND_UNITS : UNITS).includes(body.unit) ? body.unit : "";
      const phone = phoneNorm(body.phone);
      let price = body.price === "" || body.price == null ? null : Math.round(num(body.price));
      if (title.length < 3) return bad(res, 400, "Give your post a short title.");
      if (place.length < 2) return bad(res, 400, "Type your town or area.");
      if (!phone) return bad(res, 400, "Enter a phone number like 08012345678.");
      if (price != null && !(price >= 0 && price <= 1000000000)) return bad(res, 400, "Check the price.");
      if ((type === "sell" || type === "rent") && price == null) return bad(res, 400, "Add the price you want.");
      let photo = "";
      if (body.photo) {
        photo = String(body.photo);
        if (photo.length > MAX_PHOTO || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo)) return bad(res, 400, "The photo is too big. Try a smaller one.");
      }
      const live = await activeIds(me);
      if (live.length >= MAX_ACTIVE) return bad(res, 429, "You already have " + MAX_ACTIVE + " posts. Delete one first.");
      const k = "mrl:" + me + ":" + day;
      const n = await L.kv(["INCR", k]); if (n === 1) await L.kv(["EXPIRE", k, "90000"]);
      if (n > MAX_POSTS_DAY) return bad(res, 429, "You can make " + MAX_POSTS_DAY + " posts a day. Try again tomorrow.");
      const id = crypto.randomBytes(8).toString("hex");
      const post = { id, email: me, kind, type, title, price, unit, qty, place, phone, desc, photo: !!photo, ts: Date.now() };
      const ttl = String(POST_DAYS * 86400);
      await L.kv(["SET", "m:" + id, JSON.stringify(post), "EX", ttl]);
      if (photo) await L.kv(["SET", "mp:" + id, photo, "EX", ttl]);
      await L.kv(["ZADD", "mlist", String(post.ts), id]);
      await L.kv(["SADD", "mu:" + me, id]);
      return res.status(200).json({ ok: true, post: pub(post, me) });
    }

    if (action === "remove") {
      const id = String(body.id || "");
      if (!/^[a-f0-9]{16}$/.test(id)) return bad(res, 400, "Bad id.");
      const raw = await L.kv(["GET", "m:" + id]);
      if (!raw) return res.status(200).json({ ok: true });
      const p = JSON.parse(raw);
      if (p.email !== me) return bad(res, 403, "That is not your post.");
      await dropPost(id, me);
      return res.status(200).json({ ok: true });
    }

    if (action === "flag") {
      const id = String(body.id || "");
      if (!/^[a-f0-9]{16}$/.test(id)) return bad(res, 400, "Bad id.");
      if (!(await L.kv(["EXISTS", "m:" + id]))) return res.status(200).json({ ok: true });
      await L.kv(["SADD", "mrep:" + id, me]); await L.kv(["EXPIRE", "mrep:" + id, String(POST_DAYS * 86400)]);
      await L.kv(["SADD", "mflag", id]);
      const c = await L.kv(["SCARD", "mrep:" + id]);
      if (c >= HIDE_AFTER) await L.kv(["ZREM", "mlist", id]); // hidden until the owner of the app looks at it
      return res.status(200).json({ ok: true });
    }

    return bad(res, 400, "Unknown action.");
  } catch (e) {
    return bad(res, 500, "Something went wrong. Try again.");
  }
};
module.exports.dropPost = dropPost;
module.exports.CROPS = CROPS;
