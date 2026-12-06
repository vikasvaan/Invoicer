# VAAN Invoice

Mobile-first GST invoicing PWA for Indian small businesses — create invoices, voice-to-invoice, PDF download. Maroon theme, English / हिन्दी / Italiano.

Live site target: **invoice.vaanconsultancy.in** (Cloudflare Pages).

## What's in this repo

- `index.html` — the whole app (single file, no build step)
- `manifest.json` + `sw.js` + `icons/` — PWA install + offline shell
- `supabase/schema.sql` — tables, RLS policies, `finalize_invoice()` numbering + credit deduction

## Plans & credits

| Plan | Price | Invoices |
|---|---|---|
| Free | ₹0 | 3 credits total on signup (watermarked PDFs) |
| Starter | ₹1 = 1 credit | 1 credit per PDF (never expires) |
| Pro | ₹499/month | Unlimited invoices, 100 voice/month |

1 credit is deducted only when a PDF is first generated. Re-downloads are free. Balance always comes from the `credits_ledger` — never a stored number.

## Setup (5 minutes)

1. **Supabase:** create a project, run `supabase/schema.sql` in the SQL editor, enable Email auth.
2. **Cashfree:** create an app, get the App ID + Secret Key (test mode first).
3. **App:** open the site → Settings → paste the Supabase URL + anon key and the Cashfree App ID. (Until keys are set, the app runs on demo data and takes no payment.)
4. **Deploy:** connect this repo to Cloudflare Pages (or GitHub Pages) — output is static, no build command.

## GST rules

- Same state → CGST + SGST (half each). Different state → IGST (full).
- Invoice numbers `INV/<FY>/<SEQ>`, per user per financial year, assigned server-side, never reused after cancellation.
- Amount in words uses the Indian system (lakh/crore).
