// groq-parse — turns a spoken Hinglish sentence into invoice fields.
// Secret: GROQ_API_KEY (set in Supabase dashboard).
// Input: { transcript, language } → Output: { buyer_name, items: [{desc, qty, unit, rate}], gst_rate, paid }
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const { transcript } = await req.json().catch(() => ({}));
  if (!transcript) return new Response(JSON.stringify({ error: "transcript required" }), { status: 400 });
  const apiKey = Deno.env.get("GROQ_API_KEY");
  if (!apiKey) return new Response(JSON.stringify({ error: "AI is taking a quick nap. Please type manually." }), { status: 503 });

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You parse Indian shopkeeper speech (Hindi/Hinglish/English) into invoice JSON. " +
            "Return ONLY JSON: {\"buyer_name\": string|null, \"items\": [{\"desc\": string, \"qty\": number, \"unit\": string, \"rate\": number}], \"gst_rate\": number|null, \"paid\": boolean}. " +
            "Example: 'Raju ke liye 4 shoes 1500 ka' → buyer Raju, one item shoes qty 4 rate 1500, paid true. " +
            "Default paid true unless the speaker says udhaar/pending/due. Default gst_rate null when not mentioned.",
        },
        { role: "user", content: transcript },
      ],
    }),
  });
  if (!res.ok) return new Response(JSON.stringify({ error: "AI is taking a quick nap. Please type manually." }), { status: 502 });
  const data = await res.json();
  let parsed: unknown = {};
  try { parsed = JSON.parse(data.choices[0].message.content); } catch { /* fall through */ }
  return new Response(JSON.stringify(parsed), { headers: { "Content-Type": "application/json" } });
});
