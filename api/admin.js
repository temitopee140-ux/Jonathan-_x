// Private page API: approve transfers to your OPay account. Needs ADMIN_KEY in Vercel.
const crypto = require("crypto");
const L = require("./_lib");
const M = require("./market");

const bad = (res, c, e) => res.status(c).json({ error: e });

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "Use POST.");
  if (!L.kvReady()) return bad(res, 500, "The database is not set up yet.");
  const want = String(process.env.ADMIN_KEY || "");
  if (want.length < 8) return bad(res, 500, "Set ADMIN_KEY (at least 8 characters) in Vercel first.");
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  try {
    const fails = Number(await L.kv(["GET", "f:admin"])) || 0;
    if (fails >= 10) return bad(res, 429, "Too many wrong tries. Wait 15 minutes.");
    if (!L.safeEq(String(body.key || ""), want)) {
      await L.kv(["INCR", "f:admin"]); await L.kv(["EXPIRE", "f:admin", "900"]);
      return bad(res, 401, "Wrong admin key.");
    }
    const action = String(body.action || "");

    if (action === "list") {
      const ids = (await L.kv(["SMEMBERS", "claims"])) || [];
      let items = [];
      if (ids.length) {
        const vals = await L.kv(["MGET", ...ids.map((i) => "c:" + i)]);
        items = ids.map((id, n) => (vals[n] ? { id, ...JSON.parse(vals[n]) } : null)).filter(Boolean).sort((x, y) => x.ts - y.ts);
        // forget ids whose data is gone
        for (let n = 0; n < ids.length; n++) if (!vals[n]) await L.kv(["SREM", "claims", ids[n]]);
      }
      const rs = (await L.kv(["SMEMBERS", "resets"])) || [];
      return res.status(200).json({ items, resets: rs, price: L.PRICE_NAIRA, days: L.PLAN_DAYS });
    }

    if (action === "approve" || action === "reject") {
      const id = String(body.id || "");
      if (!/^[a-f0-9]{12}$/.test(id)) return bad(res, 400, "Bad id.");
      const raw = await L.kv(["GET", "c:" + id]);
      if (!raw) return bad(res, 404, "Already handled.");
      const c = JSON.parse(raw);
      if (action === "approve") {
        const g = await L.grant(c.email);
        if (!g.ok) return bad(res, 400, g.error);
      }
      await L.kv(["DEL", "c:" + id]);
      await L.kv(["DEL", "cl:" + c.email]);
      await L.kv(["SREM", "claims", id]);
      return res.status(200).json({ ok: true });
    }

    if (action === "resetpw") {
      const email = L.normEmail(body.email);
      const user = L.validEmail(email) ? await L.getUser(email) : null;
      if (!user) return bad(res, 400, "No account for that email.");
      // letters and digits that are easy to read out: no 0/O or 1/l/I
      const chars = "abcdefghjkmnpqrstuvwxyz23456789";
      const temp = Array.from(crypto.randomBytes(8), (b) => chars[b % chars.length]).join("");
      await L.setPassword(email, user, temp);
      await L.kv(["DEL", "f:" + email]);
      await L.kv(["DEL", "rq:" + email]);
      await L.kv(["SREM", "resets", email]);
      return res.status(200).json({ ok: true, temp });
    }

    if (action === "dismissreset") {
      const email = L.normEmail(body.email);
      await L.kv(["DEL", "rq:" + email]);
      await L.kv(["SREM", "resets", email]);
      return res.status(200).json({ ok: true });
    }

    if (action === "grant") {
      const email = L.normEmail(body.email);
      if (!L.validEmail(email)) return bad(res, 400, "Enter a valid email.");
      const g = await L.grant(email);
      if (!g.ok) return bad(res, 400, g.error);
      return res.status(200).json({ ok: true, paidUntil: g.paidUntil });
    }
    if (action === "mlist") {
      const ids = (await L.kv(["ZREVRANGE", "mlist", "0", "99"])) || [];
      const fl = (await L.kv(["SMEMBERS", "mflag"])) || [];
      const all = Array.from(new Set(ids.concat(fl)));
      const posts = [];
      if (all.length) {
        const vals = await L.kv(["MGET", ...all.map((i) => "m:" + i)]);
        for (let n = 0; n < all.length; n++) {
          if (!vals[n]) { await L.kv(["SREM", "mflag", all[n]]); continue; }
          const p = JSON.parse(vals[n]);
          const reports = await L.kv(["SCARD", "mrep:" + all[n]]);
          posts.push({ id: all[n], email: p.email, kind: p.kind || "produce", type: p.type, title: p.title, price: p.price, unit: p.unit, place: p.place, phone: p.phone, desc: p.desc, ts: p.ts, reports: Number(reports) || 0, hidden: !ids.includes(all[n]) });
        }
      }
      posts.sort((a, b) => b.reports - a.reports || b.ts - a.ts);
      return res.status(200).json({ posts });
    }
    if (action === "mremove") {
      const id = String(body.id || "");
      if (!/^[a-f0-9]{16}$/.test(id)) return bad(res, 400, "Bad id.");
      const raw = await L.kv(["GET", "m:" + id]);
      if (raw) { const p = JSON.parse(raw); await M.dropPost(id, p.email); if (body.ban) await L.kv(["SET", "mban:" + p.email, "1"]); }
      else await M.dropPost(id, "");
      return res.status(200).json({ ok: true });
    }
    if (action === "mkeep") {
      const id = String(body.id || "");
      if (!/^[a-f0-9]{16}$/.test(id)) return bad(res, 400, "Bad id.");
      const raw = await L.kv(["GET", "m:" + id]);
      if (raw) { const p = JSON.parse(raw); await L.kv(["ZADD", "mlist", String(p.ts), id]); }
      await L.kv(["SREM", "mflag", id]); await L.kv(["DEL", "mrep:" + id]);
      return res.status(200).json({ ok: true });
    }
    return bad(res, 400, "Unknown action.");
  } catch (e) {
    return bad(res, 500, String((e && e.message) || e).slice(0, 160));
  }
};
