// validate-coupon — server-side coupon validation only. The client never decides.
// Input: { code, user_id } → Output: { valid, credits, percent, message }
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const { code, user_id } = await req.json().catch(() => ({}));
  if (!code || !user_id) return new Response(JSON.stringify({ valid: false, message: "code and user_id required" }), { status: 400 });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: coupon } = await supabase
    .from("coupons")
    .select("*")
    .eq("code", String(code).trim().toUpperCase())
    .eq("active", true)
    .single();
  if (!coupon) return new Response(JSON.stringify({ valid: false, message: "Invalid coupon" }), { headers: { "Content-Type": "application/json" } });
  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
    return new Response(JSON.stringify({ valid: false, message: "Coupon expired" }), { headers: { "Content-Type": "application/json" } });
  }
  const { count: totalUses } = await supabase.from("coupon_redemptions").select("*", { count: "exact", head: true }).eq("coupon_id", coupon.id);
  if (coupon.max_uses !== null && (totalUses ?? 0) >= coupon.max_uses) {
    return new Response(JSON.stringify({ valid: false, message: "Coupon fully used" }), { headers: { "Content-Type": "application/json" } });
  }
  const { count: myUses } = await supabase.from("coupon_redemptions").select("*", { count: "exact", head: true }).eq("coupon_id", coupon.id).eq("user_id", user_id);
  if (coupon.per_user_limit !== null && (myUses ?? 0) >= coupon.per_user_limit) {
    return new Response(JSON.stringify({ valid: false, message: "Coupon already used by you" }), { headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({
    valid: true, coupon_id: coupon.id,
    credits: coupon.free_credits ?? 0, percent: coupon.discount_percent ?? 0,
  }), { headers: { "Content-Type": "application/json" } });
});
