# Clipito Lite: PRD

A web app that fills, signs and sends PDFs in one flow. Final class project, built in 7 days.

Prototype: https://claude.ai/artifact/DGozPrPRKAMXXNaRfy65Hb
Spanish version: [PRD.es.md](PRD.es.md)

## TL;DR

- **What:** a free, open-source web app that fills, signs and sends PDFs in one flow. You drop in a PDF and one button does the next step: Fill → Sign → Send → Download.
- **For whom:** anyone in Spain with PDF paperwork, both people doing their own forms and freelancers sending contracts to clients.
- **Why it's different:** no tool grid. The other person signs from a link on their phone with no account. FNMT certificate signing works without AutoFirma. Files stay in the browser.
- **Features:** edit pages and download, sign and add things, fill and edit text, ask in plain words, firma digital, and send for signature by link.
- **Cost:** free for users. The only cost is a $10 cap on the AI ask box, and it runs on Netlify's free plan at lite.clipito.app.
- **Main risks:** a drawn signature carries less legal weight, the AI can make mistakes (everything can be undone), flat PDFs are hard to fill, and 7 days is tight.

## Problem

People in Spain keep repeating three PDF jobs, for their own paperwork and for work:

1. Typing the same name, DNI/NIE, address and IBAN into flat PDFs.
2. Getting someone else's signature (a landlord, a client, a family member). They use WhatsApp, but e-sign tools use email and accounts.
3. Signing with an FNMT certificate, which needs AutoFirma and often fails on Mac.

PDF tools offer a grid of 30–40 tools instead of doing the job.

## Target customer

- **Everyone in Spain who has to fill in and sign PDFs**, in two groups:
  - **People, for their own paperwork:** rental contracts, school authorisations, bank and insurance forms, forms for Hacienda and the town hall.
  - **Autónomos and micro-businesses (1–5 people)** who send contracts and quotes to clients over WhatsApp, such as designers, renovation businesses, landlords and tutors.
- **Not for now:** companies with legal teams, and people outside Spain.

## Competitors

What people actually use today. Most use the free, built-in options, so those are the real competition.

| Tool | Price | Gap |
|---|---|---|
| Adobe Acrobat | €18.30/month (Standard), about €24/month (Pro), yearly commitment | Heavy and paid, and signing goes by email |
| iLovePDF / Smallpdf | Free with limits. iLovePDF Premium $5–9/month, Smallpdf Pro about $9–15/month | Tool grid with one job per tool, and signing goes by email |
| DocuSign / Signaturit | DocuSign Personal $10–15/month for 5 envelopes. Signaturit about €30 per user per month, or a quote | Built for companies, and the signer needs email and a long flow |
| AutoFirma | Free | Hard to install, and it can't fill or edit |
| Phone or Mac markup (iPhone Markup, Mac Preview) | Free, built in | Fine for one signature. No filling, no signing link, and the client has to do the same |
| WhatsApp + printer | Free, plus printing | The result is a photo, not a PDF |
| **Clipito Lite** | **Free and open source** | |

**Differentiators**
1. One button that changes with the document: Fill → Sign → Send → Download.
2. Clients sign from a link, with no account. You can send it on WhatsApp or anywhere else.
3. Made for Spain: DNI/NIE, and FNMT signing without AutoFirma.
4. Works on flat PDFs.
5. The ask box takes requests in plain words.
6. Files stay in the browser unless sent.
7. Open source (MIT), so anyone can check how files and signatures are handled.

## Features (in build order)

1. **Open, edit pages, download.** Thumbnails can be reordered, rotated or deleted, and you can add a PDF. Download offers PDF, smaller PDF, this page, locked PDF or signing record. The original is never overwritten.
2. **Sign and add.** *Sign for me* finds signature spots, shows a preview and signs on press. **Sign with your phone:** scan a QR code, draw your signature with a finger, and it appears on the computer. The **+** button adds a signature, initials, a digital signature, a company stamp (name, CIF and address, or an uploaded image), text, a date, a checkmark or an image anywhere. Added items can be moved and removed.
3. **Fill and edit.** *Fill for me* works on form fields and flat PDFs.
   - **First time:** it asks only for the details this PDF needs, for example "This document needs 4 details". *Remember in this browser* is on by default.
   - **Where details live:** only on the device, in the browser's storage. Nothing goes to a server and there's no account.
   - **Next time:** it fills at once and asks only for details it doesn't have yet (an IBAN on a bank form, for example).
   - **Not remembering:** with *Remember* off, it fills this once and keeps nothing.
   - **Changing or forgetting:** under the arrow menu, *Your details*.
   - **Typing directly:** you can click any blank and type, or click any text to edit it, without saving anything.
4. **Ask box.** "Say what you need", handled by Claude Haiku 5.5. It runs page edits, adds text or dates, fills fields, compresses, signs and sends, and answers questions. Every action can be undone. Limited to 10 requests per person per day.
5. **Firma digital.** A .p12/.pfx certificate signs in the browser (PAdES) with a visible stamp. Nothing is uploaded.
6. **Send for signature by link.** Open WhatsApp or copy the link to send it anywhere. The signer signs with a finger, with no account. Your copy shows "Waiting" until they sign.

Each feature is done when it works end to end on real Spanish PDFs.

## Screens

1. **Files:** drop zone and your files.
2. **Document:** top bar (Files, Send, Download, main button), thumbnails, PDF, and the ask box with + beside it. No tabs.
3. **Signer (phone):** document, signature pad, Done.

Dark Clipito UI, simplified, with subtle motion that turns off when reduced motion is on.

## Out of scope

Accounts, DNIe chip, SMS codes, qualified timestamps, payments, templates and CSV.

## Tech

Vite and plain JS, pdf.js, pdf-lib, and node-forge with @signpdf. Netlify Functions run `/api/ask` (Haiku) and `/api/sign-requests` (Netlify Blobs). Details are saved in the browser.

## Costs

The app is free for users at launch. Prices were checked in December 2026. Confirm them on each official pricing page before presenting.

| Tool | Free plan | What we pay |
|---|---|---|
| pdf.js, pdf-lib, node-forge, @signpdf | Open source | $0 |
| WhatsApp link (`wa.me`) | Free, no API needed | $0 |
| Netlify (hosting, functions, Blobs) | 300 credits a month. This is a hard cap: the site pauses when they run out | $0. The Personal plan is $9/month if we outgrow the free one |
| Claude Haiku 5.5 | No free plan, prepaid credit | $0.10 per million tokens in and $0.50 per million out, so about $0.0005 per request. $5 of credit covers about 10,000 requests |
| Domain | We already own clipito.app. The app runs at `lite.clipito.app` | $0 |

**To launch:** $10 of API credit. Nothing else.

**Netlify credits:**
- What costs credits: a production deploy costs 15, 1 GB of bandwidth costs 20, 10,000 requests cost 2, and 1 GB-hour of functions costs 10.
- So 300 credits is about 20 deploys or 15 GB of bandwidth.
- During the 7 days, use deploy previews, which are free, and deploy to production only a few times.

**API budget: $10 maximum.**
- Buy $10 of Anthropic credit once and turn auto-reload off. When it runs out, the API stops, so we can never pay more.
- Each request is about $0.0005: up to about 3,000 tokens in (only the text of the current page) and 300 tokens out. $10 covers about 20,000 requests.
- **10 requests per person per day**, counted by browser and by IP address in the `/api/ask` function.
- **500 requests per day for the whole app**, about $0.25 a day. That way $10 lasts at least 40 days even if one day is busy.
- When a limit is reached, the ask box says "Limit reached for today". Everything else still works, because only the ask box uses the API.
- Sent PDFs are deleted 30 days after signing.

## Risks

| Risk | Mitigation |
|---|---|
| Signatures drawn from a link carry less legal weight | Say so in the app, add a signing record, and offer firma digital |
| Certificate safety | Never uploaded or stored |
| The AI makes mistakes | Undo on every action (also Cmd/Ctrl+Z), and the original file is never overwritten |
| Flat PDFs are hard to fill | Editable preview, and test on real forms |
| GDPR | Store only sent PDFs, in the EU, and delete them after 30 days |
| API abuse | 10 requests per person and 500 per app per day, $10 prepaid credit with auto-reload off |
| Netlify's free credits run out and the site pauses | Few production deploys, check usage weekly, move to Personal ($9) if needed |
| Competitors copy the idea | Our focus on Spain and the one-button flow |
| 7 days is tight | Build in the order above so there's always a working demo. If we fall behind, firma digital and signing by link are shown with the prototype |

## Success measures

- Fill and sign in under 60 seconds.
- The ask box handles 8 of 10 test requests correctly.
- Everything works in Chrome and Safari, and signing works on a phone.
