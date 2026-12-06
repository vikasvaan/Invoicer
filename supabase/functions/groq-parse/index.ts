// groq-parse — turns a spoken Hinglish sentence into invoice fields (Voice AI, Pro).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "openai/gpt-oss-120b";

const SYSTEM = `You convert a spoken Hinglish invoice sentence into strict JSON.
Return ONLY JSON, no markdown, no explanation.
Schema: {"partyName":string|null,"phone":string|null,"items":[{"name":string,"qty":number,"price":number}],"discount":number,"paymentMode":string|null}
Rules:
- partyName: customer name if spoken, else null.
- phone: digits only if spoken (Indian numbers may be spoken digit by digit in English or Hindi), else null.
- items: list of goods/services with qty and price. qty defaults to 1 if not spoken. price is per-unit in rupees.
- discount: total discount in rupees if spoken, else 0.
- paymentMode: "cash" | "upi" | "card" | "credit" if spoken, else null.
- Numbers may be in Hinglish words ("do", "teen", "sau", "hazaar") - convert to digits.
- If something is unclear, use null/0/[] rather than guessing.`;

function extractJSON(text: string): unknown {
  const cleaned = text.replace(/```json|```/g, "").trim();
    const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
        if (start === -1 || end === -1) throw new Error("No JSON in Groq response");
          return JSON.parse(cleaned.slice(start, end + 1));
          }

          serve(async (req) => {
            const cors = {
                "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
                        "Access-Control-Allow-Methods": "POST, OPTIONS",
                          };
                            if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
                              if (req.method !== "POST") return Response.json({ error: "POST only" }, { status: 405, headers: cors });

                                try {
                                    const { transcript } = await req.json();
                                        if (!transcript || typeof transcript !== "string" || !transcript.trim()) {
                                              return Response.json({ error: "transcript required" }, { status: 400, headers: cors });
                                                  }
                                                      const key = Deno.env.get("GROQ_API_KEY");
                                                          if (!key) return Response.json({ error: "GROQ_API_KEY missing" }, { status: 500, headers: cors });

                                                              const res = await fetch(GROQ_URL, {
                                                                    method: "POST",
                                                                          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
                                                                                body: JSON.stringify({
                                                                                        model: MODEL,
                                                                                                temperature: 0,
                                                                                                        response_format: { type: "json_object" },
                                                                                                                messages: [
                                                                                                                          { role: "system", content: SYSTEM },
                                                                                                                                    { role: "user", content: transcript.trim() },
                                                                                                                                            ],
                                                                                                                                                  }),
                                                                                                                                                      });
                                                                                                                                                          const data = await res.json().catch(() => ({}));
                                                                                                                                                              if (!res.ok) {
                                                                                                                                                                    return Response.json({ error: data?.error?.message || `Groq ${res.status}` }, { status: 502, headers: cors });
                                                                                                                                                                        }
                                                                                                                                                                            const content = data?.choices?.[0]?.message?.content || "";
                                                                                                                                                                                const parsed = extractJSON(content);
                                                                                                                                                                                    return Response.json({ parsed }, { headers: cors });
                                                                                                                                                                                      } catch (e) {
                                                                                                                                                                                          return Response.json({ error: String(e) }, { status: 500, headers: cors });
                                                                                                                                                                                            }
                                                                                                                                                                                            });
                                                                                                                                                                                            