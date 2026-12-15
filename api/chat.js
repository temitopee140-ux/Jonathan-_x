export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  try {
    const { mode, messages, image, language } = req.body;
    let prompt = "";
    if (mode === "plant") {
      prompt = (language || "en") + ". You are JONAH_X plant doctor. Look at leaf photo and return JSON with status, likely_issue, confidence, plant, what_i_see, treatment, chemical_note, safety. Simple farmer language.";
    } else {
      const last = messages[messages.length - 1].content;
      prompt = (language || "en") + ". You are JONAH_X, farm assistant. Answer short, simple: " + last;
    }
    const parts = [{ text: prompt }];
    if (image) parts.push({ inline_data: { mime_type: "image/jpeg", data: image.split(",")[1] } });
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }] })
    });
    const data = await r.json();
    let text = data.candidates?.[0]?.content?.parts?.[0]?.text || "Sorry, try again.";
    if (mode === "plant") {
      try {
        const clean = text.replace(/```json|```/g, "").trim();
        return res.json({ result: JSON.parse(clean), reply: text });
      } catch { return res.json({ result: null, reply: text }); }
    }
    res.json({ reply: text });
  } catch (e) { res.json({ reply: "Error: " + e.message }); }
}
