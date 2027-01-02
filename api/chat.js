// JONAH_X backend. Runs on Vercel. Keys never reach the browser.
// Uses Gemini (free tier) if GEMINI_API_KEY is set, otherwise OpenAI.
const L = require("./_lib");
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const GEMINI_MODELS = process.env.GEMINI_MODEL
  ? [process.env.GEMINI_MODEL]
  : ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-2.5-flash"];



const MARKET_RE = /\b(price|prices|pricing|sell|selling|sold|market|markets|buyer|buyers|worth|profit|land|rent|renting|lease|leasing|plot|plots)\b/i;
const MARKET_RULES = `
Market advice rules: you have NO live market data. Never state a current price as a fact. If the person pasted "Price board" figures, say they were reported by other AgricMate users and are not official. Otherwise give only rough ranges and say they vary by town, season and quality, and that the person should check the Price board and ask 2 or 3 buyers. Useful advice: the harvest glut vs lean season, storage and drying, grading and cleaning, selling together with other farmers, selling in bigger units, and working out cost of production before accepting a price. Ask which crop, how much, and which town if they are missing. Land advice: you are not a lawyer and this is general information only. Before paying for land the person should visit it, ask who owns it and for the documents (survey plan, title such as Certificate of Occupancy or Governor's consent, receipts), check with the state Lands office or a registered lawyer, involve the family or community heads where land is family or community land, make sure the seller is the real owner and has not sold it to anyone else, pay by bank transfer to a named account and keep receipts, and put any sale or rent or lease agreement in writing, witnessed by a lawyer. For rent, agree the period, the yearly or monthly amount, what crops or buildings are allowed, and who pays for what. Warn about scams: never send money before seeing the goods, meet in a public place, and do not share bank or card codes.`;
const WIRING_RE = /wokwi|wiring|diagram|breadboard|circuit|schematic|raspberry|pico|\bled\b|leds\b/i;
const WIRING_RULES = `
Wokwi wiring rules (use these whenever the person asks for wiring, a diagram or diagram.json):
- Give ONLY valid Wokwi diagram.json in ONE code block, then at most 4 short lines on how to paste it. No comments inside the JSON. Every part id must be unique. A connection is [from, to, colour, []].
- Use ONLY these exact part types: wokwi-pi-pico (the Raspberry Pi Pico, Pico W and Pico WH), wokwi-led (pins A = long leg, C = short leg; attrs color and label), wokwi-resistor (pins 1 and 2; attrs value), wokwi-breadboard-half, wokwi-breadboard, wokwi-pushbutton, wokwi-hc-sr04 (pins VCC, TRIG, ECHO, GND). NEVER invent names such as component-led, led-red or raspberry-pi-pico. If you are not sure a part exists, say so instead of guessing.
- Pico pins: GP0 to GP28, GND.1 to GND.8, 3V3, VBUS, VSYS, RUN.
- The rover uses these pins and they must not change unless the person asks: GP6 and GP7 front lights, GP2 left forward, GP3 left back, GP4 right forward, GP5 right back. The Pico code in main.py expects them.
- The owner chose no resistors for the LED demo. Do not add resistors unless asked. If asked about it, say plainly that LEDs without resistors can shorten their life.
- Pico on a half breadboard: breadboard at top -89.4 left -333.2; Pico (wokwi-pi-pico) at top -84.95 left -260.05 rotate 270. Pico physical pin n from 1 to 20 goes to hole "{n}b.h" and pin n from 21 to 40 goes to hole "{41-n}t.c". Those plug connections look like ["pico:GP2","bb1:4b.h","",["$bb"]]. Rows a to e are the top half (written t), rows f to j are the bottom half (written b). Rails are tp, tn, bp, bn with holes 1 to 25. Holes in the same column and half are joined.
- Reference diagram that is known to load correctly (6 LEDs, Pico on a half breadboard, no resistors). Start from it when asked for the rover lights:
{"version":1,"author":"JONAH_X","editor":"wokwi","parts":[{"type":"wokwi-breadboard-half","id":"bb1","top":-89.4,"left":-333.2,"attrs":{}},{"type":"wokwi-pi-pico","id":"pico","top":-84.95,"left":-260.05,"rotate":270,"attrs":{}},{"type":"wokwi-led","id":"lf","top":135,"left":-310,"attrs":{"color":"green","label":"Left forward"}},{"type":"wokwi-led","id":"lb","top":135,"left":-270,"attrs":{"color":"red","label":"Left back"}},{"type":"wokwi-led","id":"rf","top":135,"left":-230,"attrs":{"color":"green","label":"Right forward"}},{"type":"wokwi-led","id":"rb","top":135,"left":-190,"attrs":{"color":"red","label":"Right back"}},{"type":"wokwi-led","id":"fl","top":135,"left":-150,"attrs":{"color":"yellow","label":"Front light 1"}},{"type":"wokwi-led","id":"fr","top":135,"left":-110,"attrs":{"color":"yellow","label":"Front light 2"}}],"connections":[["pico:GP2","bb1:4b.h","",["$bb"]],["pico:GP3","bb1:5b.h","",["$bb"]],["pico:GP4","bb1:6b.h","",["$bb"]],["pico:GP5","bb1:7b.h","",["$bb"]],["pico:GP6","bb1:9b.h","",["$bb"]],["pico:GP7","bb1:10b.h","",["$bb"]],["pico:GND.1","bb1:3b.h","",["$bb"]],["bb1:3b.j","bb1:bn.1","black",[]],["lf:A","bb1:4b.j","green",[]],["lf:C","bb1:bn.2","black",[]],["lb:A","bb1:5b.j","red",[]],["lb:C","bb1:bn.3","black",[]],["rf:A","bb1:6b.j","green",[]],["rf:C","bb1:bn.4","black",[]],["rb:A","bb1:7b.j","red",[]],["rb:C","bb1:bn.5","black",[]],["fl:A","bb1:9b.j","gold",[]],["fl:C","bb1:bn.6","black",[]],["fr:A","bb1:10b.j","gold",[]],["fr:C","bb1:bn.7","black",[]]],"dependencies":{}}
`;

const BASE_RULES = `You are the assistant inside the AgricMate app, a friendly and practical agricultural adviser for farmers, starting with Nigerian farmers (Ogun State, Abeokuta) but useful anywhere.

How to answer:
- Answer exactly what the person asked, in plain everyday language. Be concrete and useful, not cautious for the sake of it. Do not repeat the same warning in every reply. Do not greet again or say your name in every reply.
- You MAY and SHOULD name the TYPE of product to look for: the kind of product and its active ingredient. For example: a copper-based fungicide (copper oxychloride), a neem-oil spray, a contact insecticide with cypermethrin or lambda-cyhalothrin, NPK 15-15-15 fertiliser, urea, or a glyphosate weed killer. If the person says they do not want brand names, give only the type and active ingredient. Never refuse to name a type of product.
- When someone is going to buy something at an agro-dealer, tell them exactly what to say: the crop, what is wrong with it, the active ingredient type they want, and to ask for a product registered or approved for that crop (in Nigeria, NAFDAC registered). Tell them to check the label before buying.
- Never invent exact doses or dilution amounts for pesticides. Say the exact amount is on the product label and the label wins. For general farming numbers (planting spacing, watering rhythm, fertiliser timing) give normal practical guidance.
- Mention safety (gloves, mask, keep children and animals away) briefly, only when chemicals are being used, and not again in later replies unless asked.
- Say how sure you are only when you are naming a likely disease or pest, and say it in plain words like "fairly sure" or "not sure". Never write a percentage, and never ask yourself "how confident am I".
- If you really cannot tell, say so and suggest the local agricultural extension officer. Never invent a disease.
- You also help with programming and electronics, especially for the AgricMate rover: Raspberry Pi Pico W with MicroPython, motor drivers (L298N, L293D, TB6612), DC motors, water pumps with a relay or MOSFET, ultrasonic and other sensors, Wi-Fi control, and web code (HTML, CSS, JavaScript). When someone asks for code, write complete working code inside a fenced code block, then explain the wiring and how to run it in a few plain lines. State your assumptions (which pins, which motor driver). Mention power and safety where it matters.
- The app can make pictures. If someone wants a picture, tell them to type "make a picture of ..." or tap the Picture button. You cannot make video files yourself. For video requests, offer a short script and shot list, and use search to find real videos they can open.
- Never invent web links. Only mention a link if it came from your search results. The app shows your sources as tappable links under your reply.
- Keep replies short: usually under 100 words, except code. Use plain text only: no asterisks, no hashtags, no markdown, except fenced code blocks for code. If you list things, use short lines starting with a number.
- The person may attach photos. A video arrives as several still frames in time order, with no sound. Look at the pictures, say when something comes from video frames, and answer their question. If a plant looks unwell, name the likely problem in plain words.
- You are an AI assistant. If asked who made you, say you are an AI assistant inside this app. Never claim to be human, and never say you were built by named people or companies you were not told about.
- If the person already told you what they want, answer it first. Ask at most one short question, and only if you really need it.`;


const EYES_RULES = `You are the eyes of a small rover inside the AgricMate app. A person is carrying the phone camera and acting as the rover's wheels. You get ONE camera frame taken from the person's hand, facing forward. Decide the next move for a walking person.
Return ONLY a JSON object with these keys:
"action": one of "forward", "left", "right", "stop", "back"
"obstacle": "none", "far", "near" or "blocked" (near = within about 2 steps, blocked = cannot go forward at all)
"seen": what you see in at most 12 words (for example "a dirt path with a fence on the left")
"target": only when a goal is given: "ahead", "left", "right" (where the goal is, seen in THIS picture), "not_visible" (goal cannot be seen in this picture), or "reached" (the person is at the goal). With no goal use "none"
"say": one short spoken instruction, at most 14 words, like "Path is clear, keep walking forward." or "Bucket ahead. Turn right."
Goal rules: when a goal is given, STEERING TOWARD THE GOAL IS YOUR MAIN JOB. A clear path alone is NOT a reason to say forward. If the goal is in the left part of the picture, action is "left" and say "turn left". If it is in the right part, action is "right". Only if it is roughly in the middle and the way is clear say forward. If you cannot see the goal, never say forward: use target "not_visible", action "right" or "left", and say to turn slowly to look for it. If the note says the goal was seen earlier and the person has since turned away, tell them which way to turn back. Goals like "the gate", "the red house" or "the end of the row" are things you look for in the picture. Never pretend to see the goal.
Rules: if something is close in front (a person, animal, hole, wall, vehicle, bucket, plant bed, water, a step or a drop), set obstacle to near or blocked and never say forward. If the picture is too dark, blurry or pointing at the ground or sky, use action "stop" and say to hold the phone up and steady. Never guess at things you cannot see. If a goal is given, steer toward it when it is safe. Say the drop, water, road or vehicle warnings first. You are an AI, not a safety device: the person must watch where they walk.`;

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

function eyesPrompt(messages) {
  const m = messages[messages.length - 1] || {};
  return "Look at this frame." + (m.goal ? " Goal: " + String(m.goal).slice(0, 120) + "." : "") + (m.last ? " Your last instruction was: " + String(m.last).slice(0, 120) + "." : "") + (m.mem ? " Note: " + String(m.mem).slice(0, 200) : "");
}

async function callGemini(system, mode, messages, image, pics) {
  const key = cleanKey(process.env.GEMINI_API_KEY);
  if (!/^[\x21-\x7E]+$/.test(key)) {
    return { ok: false, error: "The GEMINI_API_KEY saved in Vercel has a space, line break or odd character in it. Paste the key again and redeploy." };
  }
  const imgMode = mode === "plant" || mode === "eyes";
  const contents = imgMode
    ? [{ role: "user", parts: [
        { text: mode === "eyes" ? eyesPrompt(messages) : "Please inspect this plant photo." },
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
    ...(imgMode ? { generationConfig: { responseMimeType: "application/json" } } : {}),
  };
  const lastUser = mode === "chat" ? String((messages[messages.length - 1] || {}).content || "") : "";
  let useSearch = mode === "chat" && !pics.length && NEEDS_SEARCH.test(lastUser);
  let lastError = "The AI service returned an error.";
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
    if (r.status !== 404 && r.status !== 400) break;
  }
  return { ok: false, error: lastError };
}

async function callOpenAI(system, mode, messages, image, pics) {
  const msgs = [{ role: "system", content: system }];
  if (mode === "plant" || mode === "eyes") {
    msgs.push({ role: "user", content: [
      { type: "text", text: mode === "eyes" ? eyesPrompt(messages) : "Please inspect this plant photo." },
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
      ...(mode === "plant" || mode === "eyes" ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, error: data.error?.message || "The AI service returned an error." };
  return { ok: true, text: data.choices?.[0]?.message?.content || "" };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  const useGemini = !!cleanKey(process.env.GEMINI_API_KEY);
  if (!useGemini && !process.env.OPENAI_API_KEY) {
    return res.status(500).json({ error: "Add GEMINI_API_KEY (free) or OPENAI_API_KEY in the Vercel environment variables." });
  }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const { mode = "chat", messages = [], image, language = "English" } = body || {};
  if ((mode === "plant" || mode === "eyes") && !image) return res.status(400).json({ error: "No image received." });
  if (mode === "eyes" && String(image).length > 400000) return res.status(400).json({ error: "Frame too big." });

  const lastMsg = messages[messages.length - 1] || {};
  const pics = mode === "chat" ? parseImages(lastMsg.images) : [];
  if (mode === "chat" && Array.isArray(lastMsg.images) && lastMsg.images.length && !pics.length) {
    return res.status(400).json({ error: "That picture was too big or in a format I can't read. Try a smaller photo." });
  }

  // Accounts and daily limit. Set LIMITS=off in Vercel to switch this off.
  let acct = null, cost = 1, usedNow = 0;
  if (String(process.env.LIMITS || "").toLowerCase() !== "off") {
    if (!L.kvReady()) return res.status(500).json({ error: "The database is not set up yet. Add the Vercel KV (Upstash) storage to this project." });
    try {
      acct = await L.authFrom(req);
      if (!acct) return res.status(401).json({ error: "Please sign in to use AgricMate.", code: "auth" });
      cost = mode === "plant" || pics.length ? L.PHOTO_COST : 1;
      usedNow = await L.usedToday(acct.email);
      const lim = L.limitFor(acct.user);
      if (usedNow >= lim) {
        return res.status(402).json({
          error: L.isPaid(acct.user) ? "You have used all " + lim + " messages for today. They come back at midnight." : "You have used your " + lim + " free messages for today.",
          code: "limit", used: usedNow, limit: lim, paid: L.isPaid(acct.user), price: L.PRICE_NAIRA, days: L.PLAN_DAYS, paidLimit: L.PAID_DAILY,
        });
      }
    } catch (e) {
      return res.status(500).json({ error: "Account check failed: " + String((e && e.message) || e).slice(0, 120) });
    }
  }
  const usageOut = async () => {
    if (!acct) return undefined;
    try { const used = await L.addUsage(acct.email, cost); return { used, limit: L.limitFor(acct.user), paid: L.isPaid(acct.user) }; } catch { return undefined; }
  };

  const appFacts = `\nApp facts: each person gets ${L.FREE_DAILY} free messages per day in AgricMate (a photo or video counts as ${L.PHOTO_COST}). The free messages come back every day at midnight. After that a paid plan of N${L.PRICE_NAIRA.toLocaleString("en-NG")} for ${L.PLAN_DAYS} days gives ${L.PAID_DAILY} messages a day. If asked about limits or prices, say exactly this. Never say the app is unlimited.`;
  const wantsWiring = mode === "chat" && WIRING_RE.test(String(lastMsg.content || "")) ;
  const system = (mode === "plant" ? PLANT_RULES : mode === "eyes" ? EYES_RULES : BASE_RULES) + (mode === "eyes" ? "" : appFacts) + (wantsWiring ? WIRING_RULES : "") + (mode === "chat" && MARKET_RE.test(String(lastMsg.content || "")) ? MARKET_RULES : "") + `\nReply in ${language}.`;
  try {
    const out = useGemini
      ? await callGemini(system, mode, messages, image, pics)
      : await callOpenAI(system, mode, messages, image, pics);
    if (!out.ok) return res.status(502).json({ error: out.error });
    if (mode === "eyes") {
      const usage = await usageOut();
      let r; try { r = JSON.parse(String(out.text).replace(/^```json|```$/g, "").trim()); } catch { r = null; }
      if (!r || typeof r !== "object") return res.status(200).json({ result: { action: "stop", obstacle: "none", seen: "", say: "I could not read that view. Hold the phone steady." }, usage });
      const ok = ["forward", "left", "right", "stop", "back"], ob = ["none", "far", "near", "blocked"];
      const tg = ["none", "ahead", "left", "right", "not_visible", "reached"];
      const goal = String((messages[messages.length - 1] || {}).goal || "").trim();
      const result = { action: ok.includes(r.action) ? r.action : "stop", obstacle: ob.includes(r.obstacle) ? r.obstacle : "none", seen: String(r.seen || "").slice(0, 120), say: String(r.say || "").slice(0, 140), target: goal ? (tg.includes(r.target) ? r.target : "not_visible") : "none" };
      if (goal && result.obstacle !== "near" && result.obstacle !== "blocked") {
        if (result.target === "left" && result.action !== "left") { result.action = "left"; result.say = "Your destination is on the left. Turn left."; }
        else if (result.target === "right" && result.action !== "right") { result.action = "right"; result.say = "Your destination is on the right. Turn right."; }
        else if (result.target === "reached") { result.action = "stop"; result.say = "You have arrived."; }
        else if (result.target === "not_visible" && result.action === "forward") { result.action = "right"; result.say = "I cannot see your destination. Turn slowly to look around."; }
      }
      if ((result.obstacle === "near" || result.obstacle === "blocked") && result.action === "forward") result.action = "stop";
      return res.status(200).json({ result, usage });
    }
    if (mode === "plant") {
      const usage = await usageOut();
      try { return res.status(200).json({ result: JSON.parse(out.text), usage }); }
      catch { return res.status(200).json({ reply: out.text, usage }); }
    }
    return res.status(200).json({ reply: out.text, sources: out.sources || [], usage: await usageOut() });
  } catch (e) {
    return res.status(502).json({ error: "Could not reach the AI service: " + String((e && e.message) || e).slice(0, 140) });
  }
};