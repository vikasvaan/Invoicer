// groq-parse — turns a spoken Hinglish sentence into invoice fields (Voice AI, Pro).
// Secret: GROQ_API_KEY (set in Supabase dashboard).
// Contract with the app (index.html): request { transcript } → response fields the app reads:
//   customer (name), items: [{ name, qty, price }], status ('paid' | 'due').
// Also returns the longer field names (buyer_name, desc, rate, paid, gst_rate) for other clients.
// Example: 'Raju ke liye 4 shoes 1500 ka' → customer Raju, one item shoes qty 4 price 1500, status paid.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const GROQ_MODEL = "openai/gpt-oss-120b"; // Groq retired llama-3.3-70b-versatile + llama-3.1-8b-instant on 16 Aug 2026; gpt-oss-120b is Groq's named replacement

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
      model: GROQ_MODEL,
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
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return new Response(JSON.stringify({ error: "AI is taking a quick nap. Please type manually.", detail: detail.slice(0, 300) }), { status: 502 });
  }
  const data = await res.json();
  let parsed: { buyer_name?: string | null; items?: { desc?: string; qty?: number; unit?: string; rate?: number }[]; gst_rate?: number | null; paid?: boolean } = {};
  try { parsed = JSON.parse(data.choices[0].message.content); } catch { /* fall through */ }
  const items = (parsed.items ?? []).map((i) => ({
    desc: i.desc ?? "",
    name: i.desc ?? "",
    qty: typeof i.qty === "number" ? i.qty : 1,
    unit: i.unit ?? "",
    rate: typeof i.rate === "number" ? i.rate : 0,
    price: typeof i.rate === "number" ? i.rate : 0,
  }));
  const paid = parsed.paid !== false;
  return new Response(JSON.stringify({
    buyer_name: parsed.buyer_name ?? null,
    customer: parsed.buyer_name ?? null,
    items,
    gst_rate: parsed.gst_rate ?? null,
    paid,
    status: paid ? "paid" : "due",
  }), { headers: { "Content-Type": "application/json" } });
});
