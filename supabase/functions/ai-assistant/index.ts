// ai-assistant — Help-page chat. Tries Gemini first, falls back to Groq on any failure (incl. 429).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";

const SYSTEM = `You are the in-app help assistant for VAAN Invoicer, an Indian invoicing app for small businesses.
Answer ONLY about VAAN Invoicer usage: creating invoices, parties, items, payments, voice invoices, plans (Free/Pro), coupons, GST/tax settings, and troubleshooting.
Keep answers short (2-5 sentences), friendly, and practical. If asked something unrelated, politely steer back to VAAN Invoicer help.
Reply in the same language as the user (English or Hinglish).`;

async function askGemini(key: string, question: string): Promise<string> {
  const res = await fetch(`${GEMINI_URL}?key=${key}`, {
      method: "POST",
          headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                    systemInstruction: { parts: [{ text: SYSTEM }] },
                          contents: [{ role: "user", parts: [{ text: question }] }],
                                generationConfig: { temperature: 0.3, maxOutputTokens: 300 },
                                    }),
                                      });
                                        const data = await res.json().catch(() => ({}));
                                          if (!res.ok) throw new Error(data?.error?.message || `Gemini ${res.status}`);
                                            return data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
                                            }

                                            async function askGroq(key: string, question: string): Promise<string> {
                                              const res = await fetch(GROQ_URL, {
                                                  method: "POST",
                                                      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
                                                          body: JSON.stringify({
                                                                model: GROQ_MODEL,
                                                                      temperature: 0.3,
                                                                            max_tokens: 300,
                                                                                  messages: [
                                                                                          { role: "system", content: SYSTEM },
                                                                                                  { role: "user", content: question },
                                                                                                        ],
                                                                                                            }),
                                                                                                              });
                                                                                                                const data = await res.json().catch(() => ({}));
                                                                                                                  if (!res.ok) throw new Error(data?.error?.message || `Groq ${res.status}`);
                                                                                                                    return data?.choices?.[0]?.message?.content || "";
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
                                                                                                                                              const { question } = await req.json();
                                                                                                                                                  if (!question || typeof question !== "string" || !question.trim()) {
                                                                                                                                                        return Response.json({ error: "question required" }, { status: 400, headers: cors });
                                                                                                                                                            }

                                                                                                                                                                let answer = "";
                                                                                                                                                                    const geminiKey = Deno.env.get("GEMINI_API_KEY");
                                                                                                                                                                        if (geminiKey) {
                                                                                                                                                                              try { answer = await askGemini(geminiKey, question.trim()); } catch { answer = ""; }
                                                                                                                                                                                  }
                                                                                                                                                                                      if (!answer) {
                                                                                                                                                                                            const groqKey = Deno.env.get("GROQ_API_KEY");
                                                                                                                                                                                                  if (!groqKey) return Response.json({ error: "No AI provider configured" }, { status: 500, headers: cors });
                                                                                                                                                                                                        answer = await askGroq(groqKey, question.trim());
                                                                                                                                                                                                            }
                                                                                                                                                                                                                if (!answer) return Response.json({ error: "Empty AI response" }, { status: 502, headers: cors });
                                                                                                                                                                                                                    return Response.json({ answer }, { headers: cors });
                                                                                                                                                                                                                      } catch (e) {
                                                                                                                                                                                                                          return Response.json({ error: String(e) }, { status: 500, headers: cors });
                                                                                                                                                                                                                            }
                                                                                                                                                                                                                            });
                                                                                                                                                                                                                            