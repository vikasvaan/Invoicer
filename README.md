# VAAN Invoicer

Navy + gold GST invoicing PWA for Indian small businesses — template builder, invoice & quotation, voice AI, dashboard, tax engine. Single-file app, no build step.

Live site target: **invoice.vaanconsultancy.in** (Cloudflare Pages).

## What's in this repo

- `index.html` — the whole app (single file; Supabase URL + publishable key in CONFIG)
- `manifest.json` + `sw.js` + `icons/` — PWA install + offline shell
- `supabase/schema.sql` — tables, RLS, `finalize_invoice()` numbering + credit deduction, coupons, voice usage
- `supabase/functions/` — Edge Functions (Deno): `cashfree-create-order`, `cashfree-webhook` (signature-verified), `groq-parse` (Hinglish voice → invoice fields), `ai-assistant` (Gemini → Groq fallback), `validate-coupon`

## Plans & credits

| Plan | Price | Invoices |
|---|---|---|
| Free | ₹0 | 3 credits total on signup (watermarked PDFs) |
| Starter | ₹1 = 1 credit | 1 credit per export (never expires, watermark) |
| Pro | ₹499/month | Unlimited invoices, no watermark, Dashboard, Voice AI 100/mo |

1 credit is deducted only on an invoice's first export. Re-downloads are free. Balance always comes from the `credits_ledger`. The watermark is burned into the exported canvas pixels.

## Setup

1. **Supabase:** create a project, run `supabase/schema.sql` in the SQL editor, enable Email + Google auth.
2. **Secrets** (Supabase dashboard → Edge Functions → Secrets): `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENVIRONMENT` (= `PRODUCTION`), `GROQ_API_KEY`, `GEMINI_API_KEY`.
3. **Deploy functions:** `supabase functions deploy cashfree-create-order cashfree-webhook groq-parse ai-assistant validate-coupon`
4. **Cashfree dashboard:** set the webhook URL to `https://<project>.supabase.co/functions/v1/cashfree-webhook`.
5. **Deploy the site:** connect this repo to Cloudflare Pages (or GitHub Pages) — output is static, no build command. Admin panel login: `invoicer@admin.in`.

## GST rules

- Same state → CGST + SGST (half each). Different state → IGST (full).
- Invoice numbers `INV/<FY>/<SEQ>`, per user per financial year, assigned server-side, never reused after cancellation.
- Amount in words uses the Indian system (lakh/crore).
