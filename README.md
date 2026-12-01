# shipcrop

**ShipCrop** — Free in-browser shipping label PDF cropper and 4x6 thermal label formatter for Indian e-commerce sellers.

🌐 Live site: https://shipcrop.com
📩 Contact: support@shipcrop.com

## What it does

- Crops marketplace shipping-label PDFs to exact thermal-label sizes (4x6 and platform presets)
- Platforms: **Amazon, Flipkart, Meesho, Healthmug**
- PDF tools: Crop, Merge, Split, Remove Pages, PDF to Image, Image to PDF, Edit PDF, Scan PDF
- **OrderFlow** — order/label organizer
- **Tracking Center** — shipment tracking from label PDFs
- Customer accounts with email-OTP password reset, admin panel, and support chat

Everything runs in the browser / on the site's own PHP API — no label PDFs are sent to third-party services.

## Repository contents

This repository holds the website's deploy tree (HTML, CSS, JS, PHP API) as of 2026-12-01, cleaned for version control:

- Hardcoded master-password backdoor **removed** — admin access is gated by a server-side `MASTER_ADMIN_PASS` value in `api/config.php` (empty by default).
- `devOtp` handling **removed** — OTPs are only ever delivered by email.
- Homepage heading fixed in `site-settings.json`.

## Not included in this snapshot

- **Binary assets**: marketplace logos, favicon, preview images, and the vendor PDF fonts/CMaps (`vendor/cmaps/*.bcmap`, `vendor/standard_fonts/*.pfb` / `*.ttf`). These live on the web server and in the local deploy package; the GitHub snapshot channel used for this upload accepts UTF-8 text files only.
- **`data/` and `messages.json`**: live customer data and support chats — never committed.

## Server configuration

Secrets are set **on the server only**, never in this repo: fill real values in the live `api/config.php` (DB, SMTP) and set `MASTER_ADMIN_PASS` there if the gated admin path is needed. The copy in this repo contains placeholders/empty defaults only.
