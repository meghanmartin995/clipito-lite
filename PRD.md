# Clipito Lite: PRD

A web app that fills, signs and sends PDFs in one flow. Final class project, built in 7 days.

Prototype: https://claude.ai/artifact/DGozPrPRKAMXXNaRfy65Hb
Spanish version: [PRD.es.md](PRD.es.md)

## TL;DR

- **What:** a free, open-source web app that fills, signs and sends PDFs in one flow. You drop in a PDF and one button does the next step: Fill → Sign → Send → Download.
- **For whom:** anyone in Spain with PDF paperwork, both people doing their own forms and freelancers sending contracts to clients.
- **Why it's different:** no tool grid. The other person signs from a link on their phone with no account. FNMT certificate signing works without AutoFirma. Files stay in the browser.
- **Features, in build order:** open and edit pages, sign and add things, fill and edit text, send for signature by link, ask in plain words, and firma digital as a stretch goal.
- **Cost:** free for users. The only cost is a $10 cap on the AI ask box, and it runs on Netlify's free plan at lite.clipito.app.
- **Main risks:** finding where to fill and sign on flat PDFs, a drawn signature carries less legal weight, the AI can make mistakes (everything can be undone), and 7 days is tight.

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
6. Files stay in the browser. Only a file you send for signature goes to a server.
7. Open source (MIT), so anyone can check how files and signatures are handled.

## Features (in build order)

Build in this order so there's a working demo after each one. **Build** is what this version must do. **Later** is in the prototype but waits until the build list is done.

1. **Open, edit pages, download.**
   - **Build:** open a PDF, reorder, rotate and delete pages, add a PDF, and download as PDF or this page. The original is never overwritten.
   - **Later:** select several pages at once, smaller PDF, locked PDF, zoom and keyboard shortcuts.
2. **Sign and add.**
   - **Build:** *Sign for me* looks for signature spots (signature fields, or "Fdo." and "Firma" in the text), shows a preview and signs on press. If it finds none, you place the signature with **+**. The **+** button adds a signature, initials, a company stamp (name, CIF and city), text, a date or a checkmark. Added items can be moved and removed.
   - **Later:** an uploaded image or stamp image, duplicating an item.
3. **Fill and edit.**
   - **Build:** *Fill for me* fills form fields and, on flat PDFs, the blanks next to labels such as "Nombre", "DNI/NIE" or "Domicilio".
     - **First time:** it asks only for what this PDF needs, for example "This document needs 4 details", and saves it in this browser.
     - **Next time:** it fills at once and asks only for details it doesn't have yet.
     - **If a detail is missing,** the main button says "2 details missing" and takes you to the blank.
     - **If it can't find a blank,** you click it and type. You can also click any text to edit it. Typing in the document changes only that document.
     - **Your details** (arrow menu) changes or forgets them.
   - **Later:** details beyond name, DNI/NIE, address and email (IBAN, phone).
4. **Send for signature by link.**
   - **Build:** Send opens WhatsApp or copies a link. The signer opens it on their phone, signs with a finger with no account, or declines with a reason. Your copy shows "Waiting for …" and then their signature. Download adds the signing record (who signed, when, and the document fingerprint). Files shows the status of each document. If you change the document after they sign, it says they haven't seen the change.
   - **Also built here:** *Sign with your phone*. You scan a QR code, draw with a finger, and the signature appears on the computer. It uses the same link service.
   - **Later:** reminders, an editable WhatsApp message.
5. **Ask box.**
   - **Build:** "Say what you need", handled by Claude Haiku 5.5. It edits pages, adds text or a date, fills, signs, sends, and answers short questions about the document. Every action can be undone. Limited to 10 requests per person per day.
   - **Later:** find and replace text, initials on every page.
6. **Firma digital (stretch goal).**
   - **Build if there's time:** a .p12/.pfx certificate signs in the browser (PAdES) with a visible stamp. Nothing is uploaded. Any later change warns that the signature is no longer valid.

Each feature is done when it works end to end on real Spanish PDFs.

## Where things are stored

- **Your details, signature and stamp:** only in this browser.
- **Your files and their status:** only in this browser (IndexedDB), so Files still shows them when you come back.
- **Sent files:** uploaded only when you send for signature or sign with your phone, kept in the EU, and deleted 30 days after signing.
- **Certificates and passwords:** never leave the browser.
- **Legal weight:** a finger signature from a link is a simple electronic signature (*firma electrónica simple*). The signing record backs it up, and the app doesn't claim more.

## Decisions

- **DNI/NIE autofill: kept.** It's the first problem this app solves, and the details stay only in this browser.
- **The ask box never sends your saved details.** Before page text goes to `/api/ask`, your name, DNI/NIE, address and email are swapped for placeholders, and put back in the answer.
- **IBAN: later.** It's the most sensitive detail and few forms need it. Until then you click the blank and type it, and it isn't saved.
- **Firma digital: stretch goal.** It's built last and only if features 1–5 work. The certificate never leaves the browser.

## Screens

1. **Files:** drop zone and your files.
2. **Document:** top bar (Files, Send, Download, main button), thumbnails, PDF, and the ask box with + beside it. No tabs.
3. **Signer (phone):** document, signature pad, Done.

Dark Clipito UI, simplified, with subtle motion that turns off when reduced motion is on.

## Out of scope

Accounts, DNIe chip, SMS codes, qualified timestamps, payments, templates and CSV.

## Tech

Vite and plain JS, pdf.js, pdf-lib, and node-forge with @signpdf. Netlify Functions run `/api/ask` (Haiku) and `/api/sign-requests` (Netlify Blobs). Details go in localStorage and files in IndexedDB.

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
| Signatures drawn from a link carry less legal weight | Call it a simple electronic signature, add a signing record, and offer firma digital |
| Certificate safety | Never uploaded or stored |
| The AI makes mistakes | Undo on every action (also Cmd/Ctrl+Z), and the original file is never overwritten |
| Finding blanks and signature spots on flat PDFs | Form fields first, then labels in the text. When nothing is found, click and type or place with +. Test on real forms |
| GDPR | Store only sent PDFs, in the EU, and delete them after 30 days |
| API abuse | 10 requests per person and 500 per app per day, $10 prepaid credit with auto-reload off |
| Netlify's free credits run out and the site pauses | Few production deploys, check usage weekly, move to Personal ($9) if needed |
| Competitors copy the idea | Our focus on Spain and the one-button flow |
| 7 days is tight | Build in the order above and only the Build lists. Firma digital is a stretch goal; if we fall behind, it's shown with the prototype |

## Success measures

- Fill and sign in under 60 seconds.
- The ask box handles 8 of 10 test requests correctly.
- Everything works in Chrome and Safari, and signing works on a phone.
