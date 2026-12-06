// cashfree-create-order — creates a Cashfree PG order and returns the payment session.
// Secrets (set in Supabase dashboard): CASHFREE_APP_ID, CASHFREE_SECRET_KEY, CASHFREE_ENVIRONMENT.
// Never trust the client's amount: prices are fixed here by kind.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PRICES: Record<string, { paise: number; credits: number }> = {
  starter: { paise: 100, credits: 1 }, // ₹1 = 1 credit; amount must be a whole-rupee multiple
  pro: { paise: 49900, credits: 0 },
  voice_topup: { paise: 9900, credits: 50 },
};

serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const { kind, amount_paise, user_id } = await req.json().catch(() => ({}));
  if (!kind || !user_id) return new Response(JSON.stringify({ error: "kind and user_id required" }), { status: 400 });

  const appId = Deno.env.get("CASHFREE_APP_ID");
  const secret = Deno.env.get("CASHFREE_SECRET_KEY");
  const env = (Deno.env.get("CASHFREE_ENVIRONMENT") || "PRODUCTION").toUpperCase();
  if (!appId || !secret) return new Response(JSON.stringify({ error: "Cashfree not configured" }), { status: 500 });

  // Server-side price check: starter amount must be whole rupees (₹1 = 1 credit);
  // pro and voice_topup have fixed prices.
  let price = PRICES[kind];
  if (!price) return new Response(JSON.stringify({ error: "unknown kind" }), { status: 400 });
  if (kind === "starter") {
    if (!amount_paise || amount_paise % 100 !== 0 || amount_paise < 100) {
      return new Response(JSON.stringify({ error: "starter amount must be whole rupees, min ₹1" }), { status: 400 });
    }
    price = { paise: amount_paise, credits: amount_paise / 100 };
  } else if (amount_paise !== price.paise) {
    return new Response(JSON.stringify({ error: "amount mismatch" }), { status: 400 });
  }

  const base = env === "SANDBOX" ? "https://sandbox.cashfree.com/pg" : "https://api.cashfree.com/pg";
  const orderId = `VAAN_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const res = await fetch(`${base}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-version": "2023-08-01",
      "x-client-id": appId,
      "x-client-secret": secret,
    },
    body: JSON.stringify({
      order_id: orderId,
      order_amount: price.paise / 100,
      order_currency: "INR",
      customer_details: { customer_id: user_id },
    }),
  });
  const data = await res.json();
  if (!res.ok) return new Response(JSON.stringify({ error: "cashfree order failed", detail: data }), { status: 502 });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  await supabase.from("payments").insert({
    user_id, cashfree_order_id: orderId, amount_paise: price.paise,
    credits: price.credits, kind, status: "created",
  });

  return new Response(JSON.stringify({ payment_session_id: data.payment_session_id, order_id: orderId }), {
    headers: { "Content-Type": "application/json" },
  });
});
