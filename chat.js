// JONAH_X backend. Runs on Vercel. Keys never reach the browser.
// Uses Gemini (free tier) if GEMINI_API_KEY is set, otherwise OpenAI.
const L = require("./_lib");
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const GEMINI_MODELS = process.env.GEMINI_MODEL
  ? [process.env.GEMINI_MODEL]
  : ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-2.5-flash"];

const BASE_RULES = `You are the assistant inside the JONAH_X app, a friendly and practical agricultural adviser for farmers, starting with Nigerian farmers (Ogun State, Abeokuta) but useful anywhere.

How to answer:
- Answer exactly what the person asked, in plain everyday language. Be concrete and useful, not cautious for the sake of it. Do not repeat the same warning in every reply. Do not greet again or say your name in every reply.
- You MAY and SHOULD name the TYPE of product to look for: the kind of product and its active ingredient. For example: a copper-based fungicide (copper oxychloride), a neem-oil spray, a contact insecticide with cypermethrin or lambda-cyhalothrin, NPK 15-15-15 fertiliser, urea, or a glyphosate weed killer. If the person says they do not want brand names, give only the type and active ingredient. Never refuse to name a type of product.
- When someone is going to buy something at an agro-dealer, tell them exactly what to say: the crop, what is wrong with it, the active ingredient type they want, and to ask for a product registered or approved for that crop (in Nigeria, NAFDAC registered). Tell them to check the label before buying.
- Never invent exact doses or dilution amounts for pesticides. Say the exact amount is on the product label and the label wins. For general farming numbers (planting spacing, watering rhythm, fertiliser timing) give normal practical guidance.
- Mention safety (gloves, mask, keep children and animals away) briefly, only when chemicals are being used, and not again in later replies unless asked.
- Say how sure you are only when you are naming a likely disease or pest, and say it in plain words like "fairly sure" or "not sure". Never write a percentage, and never ask yourself "how confident am I".
- If you really cannot tell, say so and suggest the local agricultural extension officer. Never invent a disease.
- You also help with programming and electronics, especially for the JONAH_X rover: Raspberry Pi Pico W with MicroPython, motor drivers (L298N, L293D, TB6612), DC motors, water pumps with a relay or MOSFET, ultrasonic and other sensors, Wi-Fi control, and web code (HTML, CSS, JavaScript). When someone asks for code, write complete working code inside a fenced code block, then explain the wiring and how to run it in a few plain lines. State your assumptions (which pins, which motor driver). Mention power and safety where it matters.
- The app can make pictures. If someone wants a picture, tell them to type "make a picture of ..." or tap the Picture button. You cannot make video files yourself. For video requests, offer a short script and shot list, and use search to find real videos they can open.
- Never invent web links. Only mention a link if it came from your search results. The app shows your sources as tappable links under your reply.
- Keep replies short: usually under 100 words, except code. Use plain text only: no asterisks, no hashtags, no markdown, except fenced code blocks for code. If you list things, use short lines starting with a number.
- The person may attach photos. A video arrives as several still frames in time order, with no sound. Look at the pictures, say when something comes from video frames, and answer their question. If a plant looks unwell, name the likely problem in plain words.
- You are an AI assistant. If asked who made you, say you are an AI assistant inside this app. Never claim to be human, and never say you were built by named people or companies you were not told about.
- If the person already told you what they want, answer it first. Ask at most one short question, and only if you really need it.`;

const PLANT_RULES = `${BASE_RULES}
You are examining a photo of a plant. Reply ONLY with JSON in this shape:
{"plant":"species or 'unknown'","status":"healthy | issue_found | unclear",
"likely_issue":"name of the most likely disease/pest/deficiency, or 'none seen'",
"confidence":0-100,
"what_i_see":"visible symptoms in one or two sentences",
"other_possibilities":["..."],
"treatment":"recommended steps, prefer cultural and low-risk options first",
"chemical_note":"if a product is suggested, name the type and active ingredient to ask for, and say the exact quantity follows the product label",
"safety":"precautions",
"need_better_photo":true|false,
"photo_tip":"how to take a better photo, if needed"}`;

const BUSY_MSG = "JONAH_X is busy right now because many people are asking at once. Wait a minute and try again.";
const QUOTA_MSG = "JONAH_X has used up today's free AI allowance. It starts again tomorrow. Your saved chats, farm projects, library and rover controls still work.";

// A speed bump against abuse: at most 20 requests a minute from one address (per server instance)
const hits = new Map();
function tooFast(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 500) for (const [k, v] of hits) if (!v.some((t) => now - t < 60000)) hits.delete(k);
  return list.length > 20;
}

function parseImages(list) {
  return (Array.isArray(list) ? list : []).slice(0, 6)
    .map((u) => String(u || ""))
    .filter((u) => /^data:image\/(jpeg|png|webp);base64,/.test(u) && u.length < 1500000)
    .map((u) => { const m = u.match(/^data:(image\/[a-z]+);base64,([\s\S]*)$/); return { mime: m[1], data: m[2], url: u }; });
}

function cleanKey(k) {
  return String(k || "").trim().replace(/^["']+|["']+$/g, "").trim();
}

const NEEDS_SEARCH = /link|url|website|source|latest|news|price|market|research|search|video|tutorial|watch|buy|where can|where to|current|today|this week|this year|datasheet|documentation|pinout|wiring diagram|guide|course|google|youtube/i;

async function callGemini(system, mode, messages, image, pics) {
  const key = cleanKey(process.env.GEMINI_API_KEY);
  if (!/^[\x21-\x7E]+$/.test(key)) {
    return { ok: false, error: "The GEMINI_API_KEY saved in Vercel has a space, line break or odd character in it. Paste the key again and redeploy." };
  }
  const contents = mode === "plant"
    ? [{ role: "user", parts: [
        { text: "Please inspect this plant photo." },
        { inline_data: { mime_type: "image/jpeg", data: String(image).split(",")[1] || "" } },
      ] }]
    : (() => {
        const recent = messages.slice(-12);
        return recent.map((m, i) => {
          const parts = [{ text: String(m.content).slice(0, 4000) }];
          if (i === recent.length - 1 && m.role === "user") pics.forEach((x) => parts.push({ inline_data: { mime_type: x.mime, data: x.data } }));
          return { role: m.role === "user" ? "user" : "model", parts };
        });
      })();
  const payload = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    ...(mode === "plant" ? { generationConfig: { responseMimeType: "application/json" } } : {}),
  };
  const lastUser = mode === "chat" ? String((messages[messages.length - 1] || {}).content || "") : "";
  let useSearch = mode === "chat" && !pics.length && NEEDS_SEARCH.test(lastUser);
  let lastError = "The AI service returned an error.";
  let sawQuota = false, sawMinute = false;
  for (const model of GEMINI_MODELS) {
    const send = (withSearch) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(withSearch ? { ...payload, tools: [{ google_search: {} }] } : payload),
    });
    let r = await send(useSearch);
    let data = await r.json().catch(() => ({}));
    if (!r.ok && useSearch) { useSearch = false; r = await send(false); data = await r.json().catch(() => ({})); }
    if (r.ok) {
      const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
      if (text) {
        const seen = new Set();
        const sources = (data.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
          .map((g) => g.web).filter((w) => w && w.uri)
          .filter((w) => !seen.has(w.uri) && seen.add(w.uri))
          .slice(0, 5).map((w) => ({ title: w.title || w.uri, uri: w.uri }));
        return { ok: true, text, sources };
      }
      lastError = "The AI gave an empty answer. Try again.";
      continue;
    }
    lastError = data.error?.message || lastError;
    // Each model has its own allowance: if one is used up, try the next one
    if (r.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(JSON.stringify(data.error || ""))) { sawQuota = true; if (!/PerDay/i.test(JSON.stringify(data.error || ""))) sawMinute = true; continue; }
    if (r.status !== 404 && r.status !== 400) break;
  }
  if (sawQuota) return sawMinute ? { ok: false, busy: true, error: BUSY_MSG } : { ok: false, quota: true, error: QUOTA_MSG };
  return { ok: false, error: lastError };
}

async function callOpenAI(system, mode, messages, image, pics) {
  const msgs = [{ role: "system", content: system }];
  if (mode === "plant") {
    msgs.push({ role: "user", content: [
      { type: "text", text: "Please inspect this plant photo." },
      { type: "image_url", image_url: { url: image } },
    ] });
  } else {
    const recent = messages.slice(-12);
    msgs.push(...recent.map((m, i) => {
      const text = String(m.content).slice(0, 4000);
      const withPics = i === recent.length - 1 && m.role === "user" && pics.length;
      return {
        role: m.role === "user" ? "user" : "assistant",
        content: withPics ? [{ type: "text", text }, ...pics.map((x) => ({ type: "image_url", image_url: { url: x.url } }))] : text,
      };
    }));
  }
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: OPENAI_MODEL, messages: msgs, temperature: 0.3,
      ...(mode === "plant" ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, error: data.error?.message || "The AI service returned an error." };
  return { ok: true, text: data.choices?.[0]?.message?.content || "" };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  const ip = String(req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  if (tooFast(ip)) return res.status(429).json({ error: "Too many requests too quickly. Wait a minute and try again.", code: "slow_down" });
  if (!L.kvReady()) return res.status(500).json({ error: "The database is not set up yet. Add the Vercel KV (Upstash) storage to this project." });
  const useGemini = !!cleanKey(process.env.GEMINI_API_KEY);
  if (!useGemini && !process.env.OPENAI_API_KEY) {
    return res.status(500).json({ error: "Add GEMINI_API_KEY (free) or OPENAI_API_KEY in the Vercel environment variables." });
  }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const { mode = "chat", messages = [], image, language = "English" } = body || {};
  if (mode === "plant" && !image) return res.status(400).json({ error: "No image received." });
  if (mode === "plant" && String(image).length > 2500000) return res.status(413).json({ error: "That photo is too large. Take it again or choose a smaller one.", code: "too_big" });

  const lastMsg = messages[messages.length - 1] || {};
  const pics = mode === "chat" ? parseImages(lastMsg.images) : [];
  if (mode === "chat" && Array.isArray(lastMsg.images) && lastMsg.images.length && !pics.length) {
    return res.status(400).json({ error: "That picture was too big or in a format I can't read. Try a smaller photo." });
  }

  // Who is asking, and have they used up today's messages?
  let acct, used, limit;
  try {
    acct = await L.authFrom(req);
    if (!acct) return res.status(401).json({ error: "Please sign in to keep chatting.", code: "auth" });
    limit = L.limitFor(acct.user);
    used = await L.usedToday(acct.email);
  } catch (e) {
    return res.status(500).json({ error: "Could not check your account: " + String((e && e.message) || e).slice(0, 120) });
  }
  const paid = L.isPaid(acct.user);
  const info = { price: L.PRICE_NAIRA, days: L.PLAN_DAYS, paidLimit: L.PAID_DAILY, freeLimit: L.FREE_DAILY };
  if (used >= limit) {
    return res.status(402).json({
      error: paid ? "You have used all " + limit + " messages for today." : "You have used your " + limit + " free messages for today.",
      code: "limit", used, limit, paid, ...info,
    });
  }
  const cost = mode === "plant" || pics.length ? L.PHOTO_COST : 1;   // a photo or video counts as 3

  const system = (mode === "plant" ? PLANT_RULES : BASE_RULES) + `\nReply in ${language}.`;
  try {
    const out = useGemini
      ? await callGemini(system, mode, messages, image, pics)
      : await callOpenAI(system, mode, messages, image, pics);
    // A failed answer is not charged
    if (!out.ok) return res.status(out.quota || out.busy ? 429 : 502).json({ error: out.error, code: out.quota ? "quota" : out.busy ? "busy" : undefined });
    const newUsed = await L.addUsage(acct.email, cost);
    const usage = { used: newUsed, limit, paid, paidUntil: paid ? acct.user.paidUntil : 0, ...info };
    if (mode === "plant") {
      try { return res.status(200).json({ result: JSON.parse(out.text), usage }); }
      catch { return res.status(200).json({ reply: out.text, usage }); }
    }
    return res.status(200).json({ reply: out.text, sources: out.sources || [], usage });
  } catch (e) {
    return res.status(502).json({ error: "Could not reach the AI service: " + String((e && e.message) || e).slice(0, 140) });
  }
};
