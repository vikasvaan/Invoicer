// cashfree-webhook — receives Cashfree payment webhooks, verifies the signature,
// and grants credits / Pro ONLY after a verified successful payment.
// Secrets: CASHFREE_SECRET_KEY (set in Supabase dashboard).
// Webhook URL: https://<project>.supabase.co/functions/v1/cashfree-webhook
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = Deno.env.get("CASHFREE_SECRET_KEY");
  if (!secret) return new Response("not configured", { status: 500 });

  const raw = await req.text();
  const signature = req.headers.get("x-webhook-signature") || "";
  const timestamp = req.headers.get("x-webhook-timestamp") || "";
  const expected = await hmacSha256Base64(secret, timestamp + "." + raw);
  if (signature !== expected) return new Response("bad signature", { status: 401 });

  const body = JSON.parse(raw);
  const type = body?.type || body?.data?.payment?.payment_status;
  const orderId = body?.data?.order?.order_id;
  const paymentId = body?.data?.payment?.cf_payment_id;
  const isSuccess = type === "PAYMENT_SUCCESS_WEBHOOK" || body?.data?.payment?.payment_status === "SUCCESS";
  if (!isSuccess || !orderId) return new Response("ignored", { status: 200 });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: payment } = await supabase.from("payments").select("*").eq("cashfree_order_id", orderId).single();
  if (!payment || payment.status === "paid") return new Response("already handled", { status: 200 });

  await supabase.from("payments").update({ status: "paid", cashfree_payment_id: paymentId }).eq("id", payment.id);

  if (payment.kind === "starter" || payment.kind === "voice_topup") {
    const kind = payment.kind === "starter" ? "purchase" : "voice_topup";
    await supabase.from("credits_ledger").insert({
      user_id: payment.user_id, amount: payment.credits, kind, payment_id: paymentId,
    });
  } else if (payment.kind === "pro") {
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await supabase.from("profiles").update({ plan: "pro", pro_expires_at: expires }).eq("id", payment.user_id);
  }
  return new Response("ok", { status: 200 });
});
