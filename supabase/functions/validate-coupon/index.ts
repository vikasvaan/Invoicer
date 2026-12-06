// validate-coupon — server-side coupon validation only. The client never decides.
// Input: { code, user_id } → Output: { valid, credits, percent, message }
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
  if (req.method !== "POST") return json({ valid: false, message: "Method not allowed" }, 405);
  const { code, user_id } = await req.json().catch(() => ({}));
  if (!code || !user_id) return json({ valid: false, message: "code and user_id required" }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: coupon } = await supabase
    .from("coupons")
    .select("*")
    .eq("code", String(code).trim().toUpperCase())
    .eq("active", true)
    .single();
  if (!coupon) return json({ valid: false, message: "Invalid coupon" });
  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
    return json({ valid: false, message: "Coupon expired" });
  }
  const { count: totalUses } = await supabase.from("coupon_redemptions").select("*", { count: "exact", head: true }).eq("coupon_id", coupon.id);
  if (coupon.max_uses !== null && (totalUses ?? 0) >= coupon.max_uses) {
    return json({ valid: false, message: "Coupon fully used" });
  }
  const { count: myUses } = await supabase.from("coupon_redemptions").select("*", { count: "exact", head: true }).eq("coupon_id", coupon.id).eq("user_id", user_id);
  if (coupon.per_user_limit !== null && (myUses ?? 0) >= coupon.per_user_limit) {
    return json({ valid: false, message: "Coupon already used by you" });
  }
  return json({
    valid: true, coupon_id: coupon.id,
    credits: coupon.free_credits ?? 0, percent: coupon.discount_percent ?? 0,
  });
});
