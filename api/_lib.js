// Shared helpers for JONAH_X accounts, daily limits and Paystack payments.
// Storage: Upstash Redis / Vercel KV over REST (no packages needed).
const crypto = require("crypto");

const FREE_DAILY = Number(process.env.FREE_DAILY || 25);   // free messages per day
const PAID_DAILY = Number(process.env.PAID_DAILY || 300);  // messages per day on the paid plan
const PRICE_NAIRA = Number(process.env.PRICE_NAIRA || 2000); // price of one plan, in naira
const PLAN_DAYS = Number(process.env.PLAN_DAYS || 30);     // days one payment lasts
const PHOTO_COST = 3;                                       // a photo or video counts as 3 messages

const KV_URL = () => (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/+$/, "");
const KV_TOKEN = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const kvReady = () => !!(KV_URL() && KV_TOKEN());

async function kv(cmd) {
  const r = await fetch(KV_URL(), {
    method: "POST",
    headers: { Authorization: "Bearer " + KV_TOKEN(), "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error("Database error: " + (d.error || r.status));
  return d.result;
}

const normEmail = (e) => String(e || "").trim().toLowerCase();
const validEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e) && e.length <= 254;

// "today" follows Nigerian time (UTC+1) so the limit resets at midnight in Lagos
const today = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);

function hashPw(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 32).toString("hex");
}
function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function getUser(email) {
  const raw = await kv(["GET", "u:" + email]);
  return raw ? JSON.parse(raw) : null;
}
const putUser = (email, u) => kv(["SET", "u:" + email, JSON.stringify(u)]);

async function setPassword(email, user, pw) {
  user.salt = crypto.randomBytes(16).toString("hex");
  user.hash = hashPw(pw, user.salt);
  user.ver = (user.ver || 0) + 1;
  await putUser(email, user);
  return user;
}
async function newSession(email, ver) {
  const token = crypto.randomBytes(32).toString("hex");
  await kv(["SET", "s:" + token, email + "|" + (ver || 0), "EX", String(90 * 86400)]);
  return token;
}
async function authFrom(req) {
  const h = String(req.headers.authorization || "");
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const raw = await kv(["GET", "s:" + token]);
  if (!raw) return null;
  const cut = raw.lastIndexOf("|");
  const email = cut < 0 ? raw : raw.slice(0, cut);
  const ver = cut < 0 ? 0 : Number(raw.slice(cut + 1)) || 0;
  const user = await getUser(email);
  // a password change or reset raises user.ver, which signs out every older session
  if (!user || (user.ver || 0) !== ver) return null;
  return { email, user, token };
}

const isPaid = (u) => !!(u && u.paidUntil && u.paidUntil > Date.now());
const limitFor = (u) => (isPaid(u) ? PAID_DAILY : FREE_DAILY);
async function usedToday(email) {
  return Number(await kv(["GET", `q:${email}:${today()}`])) || 0;
}
async function addUsage(email, n) {
  const key = `q:${email}:${today()}`;
  const v = await kv(["INCRBY", key, String(n)]);
  await kv(["EXPIRE", key, String(3 * 86400)]);
  return Number(v);
}
const opay = () => ({
  number: String(process.env.OPAY_NUMBER || "8145733737").trim(),
  name: String(process.env.OPAY_NAME || "Soyinka Temitope Esther").trim(),
  bank: String(process.env.OPAY_BANK || "OPay").trim(),
});
async function status(email, user) {
  const used = await usedToday(email);
  const o = opay();
  return {
    claim: !!(await kv(["GET", "cl:" + email])),
    manual: o.number ? o : null,
    card: !!paystackKey(),
    email, used, limit: limitFor(user), paid: isPaid(user),
    paidUntil: isPaid(user) ? user.paidUntil : 0,
    freeLimit: FREE_DAILY, paidLimit: PAID_DAILY, price: PRICE_NAIRA, days: PLAN_DAYS,
  };
}

// Give the plan to a person. Safe to call twice for the same payment.
async function credit(email, reference, amountKobo) {
  if (amountKobo < PRICE_NAIRA * 100) return { ok: false, error: "The amount paid is less than the plan price." };
  const first = await kv(["SET", "pay:" + reference, email, "NX"]);
  if (first !== "OK") return { ok: true, already: true };
  const user = await getUser(email);
  if (!user) return { ok: false, error: "No account for " + email };
  const base = Math.max(Date.now(), user.paidUntil || 0);
  user.paidUntil = base + PLAN_DAYS * 86400e3;
  await putUser(email, user);
  return { ok: true, paidUntil: user.paidUntil };
}

// Give one plan period without a payment record (used when you approve a transfer)
async function grant(email) {
  const user = await getUser(email);
  if (!user) return { ok: false, error: "No account for " + email };
  user.paidUntil = Math.max(Date.now(), user.paidUntil || 0) + PLAN_DAYS * 86400e3;
  await putUser(email, user);
  return { ok: true, paidUntil: user.paidUntil };
}

const paystackKey = () => String(process.env.PAYSTACK_SECRET_KEY || "").trim();
async function paystack(path, opts) {
  const r = await fetch("https://api.paystack.co" + path, {
    ...opts,
    headers: { Authorization: "Bearer " + paystackKey(), "Content-Type": "application/json" },
  });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok && d.status !== false, data: d.data, message: d.message };
}

module.exports = {
  FREE_DAILY, PAID_DAILY, PRICE_NAIRA, PLAN_DAYS, PHOTO_COST,
  kv, kvReady, normEmail, validEmail, hashPw, safeEq, getUser, putUser, setPassword, newSession,
  authFrom, isPaid, limitFor, usedToday, addUsage, status, credit, grant, opay, paystack, paystackKey,
};
