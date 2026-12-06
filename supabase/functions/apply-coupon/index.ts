// apply-coupon — redeem a coupon server-side. The client never decides.
// Input: { code, user_id, purpose, redeem }
//   purpose: 'pro_monthly' | 'starter_recharge' | 'voice_topup'
//   redeem: false → validate only (no use recorded).
//           true  → record the redemption; a 100% Pro coupon grants Pro
//                   (is_pro + 30-day expiry) without any Cashfree payment,
//                   a 100% voice coupon grants 50 voice credits.
// Output: { ok, percent, credits, redeemed, granted, message }
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: cors });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method not allowed" }, 405);
  const { code, user_id, purpose, redeem } = await req.json().catch(() => ({}));
  if (!code || !user_id) return json({ ok: false, message: "code and user_id required" }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: coupon } = await supabase
    .from("coupons")
    .select("*")
    .eq("code", String(code).trim().toUpperCase())
    .eq("active", true)
    .single();
  if (!coupon) return json({ ok: false, message: "Invalid coupon" });
  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
    return json({ ok: false, message: "Coupon expired" });
  }
  // applies_to: 'both' | 'payg' | 'pro'
  const want = purpose === "pro_monthly" ? "pro" : "payg";
  if (coupon.applies_to && coupon.applies_to !== "both" && coupon.applies_to !== want) {
    return json({ ok: false, message: "This coupon does not apply here" });
  }
  const { count: totalUses } = await supabase.from("coupon_redemptions").select("*", { count: "exact", head: true }).eq("coupon_id", coupon.id);
  if (coupon.max_uses !== null && (totalUses ?? 0) >= coupon.max_uses) {
    return json({ ok: false, message: "Coupon fully used" });
  }
  const { count: myUses } = await supabase.from("coupon_redemptions").select("*", { count: "exact", head: true }).eq("coupon_id", coupon.id).eq("user_id", user_id);
  if (coupon.per_user_limit !== null && (myUses ?? 0) >= coupon.per_user_limit) {
    return json({ ok: false, message: "Coupon already used by you" });
  }
  const percent = coupon.discount_percent ?? 0;
  const credits = coupon.free_credits ?? 0;
  if (!redeem) return json({ ok: true, percent, credits, redeemed: false, granted: null });

  const { error: rErr } = await supabase.from("coupon_redemptions").insert({
    coupon_id: coupon.id, user_id, credits_granted: credits, discount_applied: percent,
  });
  if (rErr) return json({ ok: false, message: "Could not record coupon use" });

  let granted: string | null = null;
  if (purpose === "pro_monthly" && percent >= 100) {
    const exp = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await supabase.from("profiles").update({ is_pro: true, pro_expiry_date: exp }).eq("id", user_id);
    granted = "pro";
  }
  if (purpose === "voice_topup" && percent >= 100) {
    const { data: prof } = await supabase.from("profiles").select("voice_credits_left").eq("id", user_id).single();
    await supabase.from("profiles").update({ voice_credits_left: (prof?.voice_credits_left ?? 0) + 50 }).eq("id", user_id);
    granted = "voice";
  }
  return json({ ok: true, percent, credits, redeemed: true, granted });
});
