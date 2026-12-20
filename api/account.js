// Accounts and payment for JONAH_X: sign up, sign in, usage, Paystack pay + verify.
const crypto = require("crypto");
const L = require("./_lib");

const bad = (res, code, error, extra) => res.status(code).json({ error, ...(extra || {}) });

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "Use POST.");
  if (!L.kvReady()) return bad(res, 500, "The database is not set up yet. Add the Vercel KV (Upstash) storage to this project.");
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const action = String(body.action || "");

  try {
    if (action === "signup" || action === "login") {
      const email = L.normEmail(body.email);
      const pw = String(body.password || "");
      if (!L.validEmail(email)) return bad(res, 400, "Enter a valid email address.");
      if (pw.length < 6 || pw.length > 100) return bad(res, 400, "Password must be at least 6 characters.");

      // slow down guessing: 10 tries per 15 minutes per email
      const fkey = "f:" + email;
      const fails = Number(await L.kv(["GET", fkey])) || 0;
      if (fails >= 10) return bad(res, 429, "Too many tries. Wait 15 minutes and try again.");

      let user = await L.getUser(email);
      if (action === "signup") {
        if (user) return bad(res, 409, "This email already has an account. Use Sign in.");
        const salt = crypto.randomBytes(16).toString("hex");
        user = { salt, hash: L.hashPw(pw, salt), created: Date.now(), paidUntil: 0 };
        await L.putUser(email, user);
      } else {
        const ok = user && L.safeEq(L.hashPw(pw, user.salt), user.hash);
        if (!ok) {
          await L.kv(["INCR", fkey]); await L.kv(["EXPIRE", fkey, "900"]);
          return bad(res, 401, "Wrong email or password.");
        }
        await L.kv(["DEL", fkey]);
      }
      const token = await L.newSession(email, user.ver);
      return res.status(200).json({ token, ...(await L.status(email, user)) });
    }

    if (action === "forgot") {
      // Free reset without email: the owner sees the request and sends a temporary password
      const email = L.normEmail(body.email);
      if (!L.validEmail(email)) return bad(res, 400, "Enter a valid email address.");
      if (await L.getUser(email)) {
        const first = await L.kv(["SET", "rq:" + email, "1", "NX", "EX", String(7 * 86400)]);
        if (first === "OK") await L.kv(["SADD", "resets", email]);
      }
      // same answer whether or not the email exists
      return res.status(200).json({ ok: true, contact: String(process.env.SUPPORT_CONTACT || "").slice(0, 120) });
    }

    const a = await L.authFrom(req);
    if (!a) return bad(res, 401, "Please sign in.", { code: "auth" });

    if (action === "me") return res.status(200).json(await L.status(a.email, a.user));

    if (action === "changepw") {
      const oldPw = String(body.old || ""), pw = String(body.password || "");
      if (pw.length < 6 || pw.length > 100) return bad(res, 400, "The new password must be at least 6 characters.");
      const fkey = "f:" + a.email;
      if ((Number(await L.kv(["GET", fkey])) || 0) >= 10) return bad(res, 429, "Too many tries. Wait 15 minutes and try again.");
      if (!L.safeEq(L.hashPw(oldPw, a.user.salt), a.user.hash)) {
        await L.kv(["INCR", fkey]); await L.kv(["EXPIRE", fkey, "900"]);
        return bad(res, 401, "Your current password is wrong.");
      }
      const user = await L.setPassword(a.email, a.user, pw);
      const token = await L.newSession(a.email, user.ver);
      return res.status(200).json({ ok: true, token });
    }

    if (action === "logout") {
      await L.kv(["DEL", "s:" + a.token]);
      return res.status(200).json({ ok: true });
    }

    if (action === "claim") {
      if (!L.opay().number) return bad(res, 400, "Bank transfer payment is not set up.");
      const note = String(body.note || "").trim().slice(0, 120);
      if (note.length < 3) return bad(res, 400, "Write the name on your OPay account, or the transaction number.");
      if (await L.kv(["GET", "cl:" + a.email])) return bad(res, 409, "You already sent a payment note. Please wait while it is checked.");
      const id = crypto.randomBytes(6).toString("hex");
      await L.kv(["SET", "c:" + id, JSON.stringify({ email: a.email, note, ts: Date.now() })]);
      await L.kv(["SADD", "claims", id]);
      await L.kv(["SET", "cl:" + a.email, id]);
      return res.status(200).json(await L.status(a.email, a.user));
    }

    if (action === "pay") {
      if (!L.paystackKey()) return bad(res, 500, "Payment is not set up yet (PAYSTACK_SECRET_KEY is missing).");
      const origin = String(body.origin || "");
      if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) return bad(res, 400, "Bad return address.");
      const p = await L.paystack("/transaction/initialize", {
        method: "POST",
        body: JSON.stringify({
          email: a.email,
          amount: L.PRICE_NAIRA * 100,
          currency: "NGN",
          callback_url: origin + "/",
          metadata: { app: "JONAH_X", email: a.email },
        }),
      });
      if (!p.ok || !p.data) return bad(res, 502, "Paystack said: " + (p.message || "could not start the payment."));
      return res.status(200).json({ url: p.data.authorization_url, reference: p.data.reference });
    }

    if (action === "verify") {
      const ref = String(body.reference || "").trim();
      if (!/^[A-Za-z0-9_.=-]{6,100}$/.test(ref)) return bad(res, 400, "Bad payment reference.");
      const v = await L.paystack("/transaction/verify/" + encodeURIComponent(ref), { method: "GET" });
      if (!v.ok || !v.data) return bad(res, 502, "Could not check the payment: " + (v.message || "try again."));
      const d = v.data;
      if (d.status !== "success") return res.status(200).json({ paid: false, message: "Payment not completed (status: " + d.status + ")." });
      const payer = L.normEmail((d.metadata && d.metadata.email) || (d.customer && d.customer.email));
      if (payer !== a.email) return bad(res, 403, "This payment belongs to a different account.");
      if (d.currency && d.currency !== "NGN") return bad(res, 400, "Wrong currency.");
      const c = await L.credit(a.email, ref, Number(d.amount) || 0);
      if (!c.ok) return bad(res, 400, c.error);
      const user = await L.getUser(a.email);
      return res.status(200).json({ paid: true, already: !!c.already, ...(await L.status(a.email, user)) });
    }

    return bad(res, 400, "Unknown action.");
  } catch (e) {
    return bad(res, 500, String((e && e.message) || e).slice(0, 160));
  }
};
