# Clipito Lite: PRD

A web app that fills, signs and sends PDFs in one flow. Final project of the AI Engineering bootcamp (Modules 7 and 8), built in 7 days.

Prototype: https://claude.ai/artifact/DGozPrPRKAMXXNaRfy65Hb
Spanish version: [PRD.es.md](PRD.es.md)

## TL;DR

- **What:** a free, open-source web app that fills, signs and sends PDFs in one flow. You drop in a PDF, a Word file or a photo, and one button does the next step: Fill → Sign → Send → Download.
- **For whom:** anyone in Spain with PDF paperwork, both people doing their own forms and freelancers sending contracts to clients.
- **Why it's different:** no tool grid. The other person signs from a link on their phone with no account. FNMT certificate signing works without AutoFirma. Files stay in the browser.
- **Features, in build order:** open any document and edit pages, sign and add things, fill and edit text, send for signature by link, ask in plain words, and firma digital.
- **Cost:** free for users. The only cost is a $10 cap on the AI ask box. Everything else runs on free plans: the web app on Netlify at lite.clipito.app and the API on Render (Frankfurt).
- **AI ops (Module 8):** every ask-box request is traced in Langfuse, passes three guardrails and is measured against a 45-case eval set. One guardrail uses a local model (Ollama) in `docker compose`, and `docker compose up` starts it all; in production that guardrail uses only rules.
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
6. Files stay in the browser. A file goes to a server only when you send it for signature, or once to turn a non-PDF document into a PDF, without storing it.
7. Open source (MIT), so anyone can check how files and signatures are handled.

## Features (in build order)

Six features, in this order. Parts that don't depend on each other are built at the same time by several agents (see [docs/build-plan.md](docs/build-plan.md)). Each feature works on top of the ones before, so there's a working demo after every feature. For each: what it adds to the screen, what to **build** (in that order), what waits until **later**, and when it's **done**. Everything is tested on real Spanish documents.

| # | Feature | After it, you can… | Adds to the screen | Needs |
|---|---|---|---|---|
| 1 | Open, edit pages, download | open any document or photo, rearrange pages and download | Files screen, Document screen, *Download* | — |
| 2 | Sign and add | sign with one press, or add a signature, initials, stamp, text, date or checkmark | *Sign for me*, **+**, signature window (Type, Draw) | 1 |
| 3 | Fill and edit | fill your details with one press, even on a scan or photo, and edit any text | *Fill for me*, *Your details* | 1, 2 |
| 4 | Send for signature by link | get someone else's signature from their phone | *Send*, Signer screen, file status, *Phone* tab | 1–3 |
| 5 | Ask box | do anything above in your own words, several steps at once, ask about the document, translate it | "Say what you need" | 1–4 |
| 6 | Firma digital | sign with an FNMT certificate | *Certificate* tab, *Digital signature* in **+** | 2 |

### 1. Open, edit pages, download
- **Adds:** the Files screen, the Document screen, and *Download* as the main button.
- **Build:**
  1. **Open a PDF:** drop or choose it (on a phone, just choose). If it has a password, it asks once. If it's broken, it says it can't be opened. If it already has a digital signature (from Hacienda or a notary, for example), it says that changing it will break that signature, also when you reopen it from Files or add it as pages.
  2. **Pages:** thumbnails to reorder (drag, the up and down buttons on the thumbnail, or Alt and the arrow keys, also on a phone), rotate and delete pages, one or several at once (Shift or Cmd/Ctrl and click picks several), and add another file as pages. Zoom with Cmd/Ctrl + and −, or Ctrl and the mouse wheel; ? lists the keyboard shortcuts. Undo and redo for each document, up to 1,000 changes in this visit (Cmd/Ctrl+Z).
  3. **Files:** your files are kept in this browser. You can rename or remove them, with Undo.
  4. **Download:** as PDF or as images (one PNG per page, made in the browser), with all pages, this page or the selected ones. The window shows the real size of the PDF, and the "Downloaded" notice opens a PDF or a single image in a new tab; a ZIP of images has no *Open*. The browser decides where the file goes, on a phone too. The opened file is kept as it was, and every download is a new file.
  5. **Photos:** .jpg, .png, .heic and .webp become PDF pages in the browser.
  6. **Other documents:** Word, Pages, OpenDocument, RTF, text, Excel, Numbers, CSV, PowerPoint and Keynote are turned into a PDF by `/api/convert`, then work like any PDF. Built last in this feature, so everything above works with PDFs first.
- **Later:** smaller PDF, locked PDF, download as Word (a PDF can't go back to Word with its layout, and a signed document should stay a PDF).
- **Done when:** a real PDF, one with a password, one with form fields, a photo and a .docx open, can be rearranged and downloaded (form fields intact), and every step can be undone.

### 2. Sign and add
- **Adds:** *Sign for me* as the main button, the **+** button, and the signature window with *Type* and *Draw*.
- **Build:**
  1. **Your signature:** typed or drawn once and saved in this browser, with your initials and stamp, until *Forget* in *Your details* deletes them. Click your signature on the page to change it.
  2. **Sign for me:** looks for signature spots (signature fields; "Fdo.", "Firma", "Firmado:", "Conforme:", "Signature:" and "Signed:" in the text; or a role alone with its line, such as "El arrendatario", "La persona solicitante" or "The Tenant"), shows a preview and signs on press. While details are still missing it stays next to "2 details missing", so you can sign first. If there are several ("Fdo. El cliente" and "Fdo. El profesional"), it picks the one in the section with your details, first of all the one whose blanks you filled with them, even if your DNI also appears for the other party. When your details do not decide and the labels name the roles, it asks before signing, with the roles as the document writes them ("¿Firmas como arrendador o como arrendatario?") and one button per role, while the signature shows at each spot; the answer stays for that document, also for "sign it" in the ask box and for the digital signature, which asks the same before its password. When the labels do not name the roles, it asks you to choose, showing all the spots. On scans and phone photos it looks in the text read with OCR, the same reading *Fill for me* uses. It scales the signature to its line or field, larger or smaller (0.3 to 2.5 times), and centres it there. If it finds none, it asks you to click where to sign: the signature starts at the click and shrinks or moves so it covers no text on the page.
  3. **+:** adds a signature, initials, a company stamp (name, CIF and city), text, a date or a checkmark. Added items can be moved and removed, one or several at once: drag a box over an empty part of the page, or Shift and click, then move them together, remove them with Delete (one Undo brings them all back) or clear the choice with Escape; on a phone, a long press starts choosing several and the bar shows «Borrar (N)». They go into every download: drawn into the PDF, and on the images too.
  4. **Text and copy-paste:** a selected text item shows a small icon bar: align (left, centre, right), size, bold and colour (black or blue). Cmd/Ctrl+C, X and V copy, cut and paste added items within the document and between pages, Cmd/Ctrl+D duplicates the selected one, and text from other apps pastes in as a new text item. Typing anywhere supports normal copy and paste.
- **Later:** images, a stamp image.
- **Done when:** you can sign a real PDF with one press, or place a signature anywhere with **+**.

### 3. Fill and edit
- **Adds:** *Fill for me* as the main button before *Sign for me*, and *Your details* at the top right of the Files screen once something is saved.
- **Build:** *Fill for me* fills form fields and the blanks next to labels such as "Nombre", "DNI/NIE", "Domicilio", "Teléfono" or "IBAN", in Spanish or English ("Full name", "ID number", "Address", "Phone"…); on a page with form fields it also fills the underscore blanks no field covers. It knows six details: name, DNI/NIE, address, email, phone and IBAN.
  - **Today's date:** it writes today's date in the date fields and blanks ("Fecha: ____", "__ / __ / ____", "a __ de ____ de ____", "this __ day of ____"), day and month each on its blank. Asking the box to "pon la fecha" (put the date) writes it in the same blanks; only a document with none gets a date to place. A date of something else ("Fecha de nacimiento") stays empty.
  - **Checkboxes:** it ticks a box drawn in the text ("[ ]", "☐") only when its label clearly names a saved detail ("DNI" for a DNI, "NIE" for a NIE); any other box, and the form's own checkboxes, are left for you.
  - **First time:** it asks only for what this document needs, for example "This document needs 4 details", and saves them in this browser.
  - **Next time:** it fills at once and asks only for what it doesn't have yet.
  - **If a detail is missing:** the main button says "2 details missing" and takes you to the blank, and *Sign for me* stays next to it.
  - **If a detail doesn't fit:** the text shrinks down to 5 pt and takes the free lines around the blank, never covering other text, on screen and in the PDF. If it still doesn't fit, the notice names the detail ("The address doesn't fit whole") and *Edit* takes you to that blank.
  - **If it can't find a blank:** you click it and type. You can also click any text to edit it. Typing in the document changes only that document.
  - **Your details:** change or forget them.
  - **Only your blanks:** it fills only blanks it's sure are about you (not "Nombre del alumno", for example). Anything it fills can be clicked and changed, and Undo reverts it all.
  - **Nothing to fill:** if the document has no blanks it knows, neither details nor dates, the main button goes straight to *Sign for me*. A document whose only blanks are dates opens on *Fill for me*, which writes today's date.
  - **Scanned PDFs and photos:** their text is read in the browser with Tesseract.js (Spanish and English, open source; the language data loads the first time it's needed). Then *Fill for me* works as on any PDF. What it reads stays in the browser; only the ask box sends it, masked, with the rest of the document text. If a photo is too blurry to read, it says so and you type in the blanks.
- **Later:** details beyond those six.
- **Done when:** a real Spanish form fills with one press the second time you use it, and so does a phone photo of a paper form.

### 4. Send for signature by link
- **Adds:** *Send* in the top bar (and as the main button once you've signed, if the document has a signature spot that isn't yours, no certificate signature and no send waiting or signed), the Signer screen, a status on each file, and the *Phone* tab in the signature window.
- **Build:**
  1. **Send:** asks who signs and copies a link; you paste it into WhatsApp, email or anywhere. The ask box can open *Send* and copy the link again (`send`, `remind`); nothing is uploaded until you press.
  2. **Signer screen:** they open it on their phone and sign with a finger, with no account, or decline with a reason. They sign on the spot that isn't yours, with their signature fitted to that spot's line like yours (0.3 to 2.5 times, never wider than the line), or tap where to sign if there's none. The detail blanks *Fill for me* found and left empty (name, DNI/NIE, address, email, phone or IBAN), up to 20, they fill on their phone: their screen opens at the first one, and *Done* takes them back to any that's still empty. They see everything you added, read-only.
  3. **Coming back:** status and the signed copy come back to the browser you sent it from, since there are no accounts. Your copy shows "Waiting for …" and then their signature and the signing record (who signed, when, the document fingerprint and a non-qualified RFC 3161 timestamp of the signed document, or a note that it has none if the time authority did not answer). If you change the document after they sign, it says they haven't seen the change. Undo never removes their signature or reply.
  4. **Phone tab:** sign on your computer with a signature drawn on your phone (scan a QR code, draw, it appears on the computer). It uses the same link service and only shows on a computer.
- **Later:** reminders the app sends by itself, opening WhatsApp with a ready message.
- **Done when:** someone else signs on their phone and your copy shows both signatures and the signing record.

### 5. Ask box
- **Adds:** "Say what you need" at the bottom of the Document screen.
- **Build:** anything you can do with a button, you can ask for in your own words, in Spanish or English, and several steps at once ("rellénalo, fírmalo y envíaselo a Laura"). Claude Haiku 5.5 gets every app action as a tool: open and add files, page edits (delete, rotate, move, add), fill, change your details, sign, add a signature, initials (on one page or all), stamp, text, date or checkmark, change wording across the document, send, remind, download in any format, translate, and undo or redo. It plans the steps and you watch each one happen on the page, with a short line saying what it's doing; each step can be undone on its own (Cmd/Ctrl+Z undoes them one by one), and after several steps it sums up what it did in one line. When it finishes, the step bar lists what it did, each with a ✓ ("Filled the blanks", "Signed", "Added the date"; in Spanish "Rellenar los huecos", "Firmar", "Poner la fecha"). A step whose window you close (your details for filling) shows as cancelled, without a ✓, and the request stops there. When a request leaves two or more steps, the finished step bar shows *Undo all*, with the AI tag, which undoes the whole request. It also answers questions about the document and what you sent, whose status goes with the request ("what's this about?", "where do I sign?", "has Laura signed?"); an answer about the document shows the sentence it comes from and its page, and tapping it goes to that page. If it needs something only you can give (a certificate password, who signs), it opens that window instead of guessing. "Sign it with my certificate", "firma digital" or "with my FNMT certificate" signs with the certificate saved in this browser: one password field appears at your signature spot, and typing the password and pressing Enter or *Sign* signs (Escape cancels; a wrong password shows the error in that field). With no certificate saved, the full certificate window opens. Your saved details are never sent (see Decisions). Limited to 50 requests per person per day, the limit of this demo; only requests that reach the AI model count, and a request with several steps counts once.
  - **Marked as AI and guarded:** every answer and the steps bar carry an "IA" tag (AI Act art. 50) that names the model that answered (Claude Haiku 5.5, Chrome's AI, or "local model" for the Ollama model), and each request passes the three guardrails in *AI ops and compliance*.
  - **On this device first:** in Chrome on a computer, questions about the document and summaries use Chrome's built-in AI (Summarizer and Prompt APIs, running on the device). They're free, nothing leaves the browser, and they don't count toward the 50. Elsewhere, Haiku answers. After the 50 requests, questions still go to Haiku, up to 20 more per person a day (`ASK_QUESTION_LIMIT`) within the app limit; only actions that need the model stay limited.
  - **Common orders without the model:** plain orders, in Spanish or English, with or without accents, alone or chained, are planned by rules in the API without calling Haiku: fill it, sign it, sign it with my certificate, add the date, tick a box, initials on every page or on page N, download as PDF, as images or just this page, undo, redo, add or open another document, send it to someone to sign, and delete, rotate (left or right) or move pages, naming one or several pages, a range, "the last one" or all of them. Two fixed questions are answered from what the API already knows: how many pages the document has and what the box can do. Anything with a negation, a condition, another question, a placeholder for personal data, a page outside the document, deleting every page, more than 8 steps, two identical steps or a step the rules don't know goes to Haiku, and so does translating, which needs the model. These requests pass the same topic filter and output checks, but don't call the model, so they cost $0 and don't count toward the 50 or the app limit. They still work after the daily limit, with the monthly budget spent or while Anthropic pauses the box. Their steps carry a "Rules" tag instead of "IA", saying that rules planned them without AI, and they leave no AI mark in the PDF.
  - **Saved signature:** each request says whether this browser has a saved signature, as a yes or no and never the signature itself. Without one, "sign it" opens the signature window.
  - **Translate:** "translate it into English" (or another language) opens a reading copy in a window over the document, made with Chrome's Translator and Language Detector APIs on the device. The document itself isn't changed. Where those APIs aren't available, Haiku translates and it counts as a request.
- **Later:** actions outside the document (emailing it, saving to Drive).
- **Done when:** the ask box passes the eval set (45 cases, 6 of them with several steps and 7 questions whose answer must cite the document; with prompt `v5`, 45, 44 and 45 of 45 in the three final runs, see *AI ops and compliance*), and in Chrome a question and a translation run on the device without using a request.

### 6. Firma digital
- **Adds:** the *Certificate* tab in the signature window, and *Digital signature* in **+**.
- **Build:** choose or drop a .p12/.pfx, enter the password, and it signs in the browser (PAdES) with a visible stamp. Neither the document nor the certificate is uploaded. Any later change warns that the signature is no longer valid.
  - **Visible stamp like AutoFirma's:** the stamp copies AutoFirma's default visible signature, which Spanish users know: plain black Courier text in a thin rectangle, upright, saying "Firmado por {holder CN} el día {dd/MM/yyyy} con un certificado emitido por {issuer CN}", with both names read from the certificate (for FNMT, something like "MARTIN RUIZ LAURA - 12345678Z" and "AC FNMT Usuarios"). The text wraps to fit the box and stays inside the page. The wording is AutoFirma's default template, `pdfLayer2Text` in the Cliente @firma source (`afirma-ui-simple-configurator-common/src/main/resources/properties/preferences.properties`, github.com/ctt-gob-es/clienteafirma).
  - **Timestamp:** the signature carries a free RFC 3161 timestamp from DigiCert's public authority (PAdES-B-T). Only the SHA-256 hash of the signature goes to `/api/timestamp`, and from there to DigiCert. The timestamp is not qualified under eIDAS. If it fails, the document is signed without it and a notice says so.
  - **Kept with the file:** the signed PDF is saved with its file in this browser (IndexedDB), so it is still there after a reload, until you remove the file or use *Forget*. Signing again replaces it and leaves a single stamp.
  - **Choose it once:** a web page can't read the certificates installed on the computer (Keychain or the Windows store), so you choose the file the first time. *Where is my certificate?* shows how to export it on Mac or Windows. After that it stays in this browser (IndexedDB) and only the password is asked. *Your details* shows it and can forget it.
  - **From the ask box:** "sign it with my certificate" with a saved certificate shows only a password field with *Sign* at your signature spot; typing the password and pressing Enter or *Sign* is your confirmation. Without a saved certificate, the full window opens. If the document already carries a digital signature, the usual warning shows first.
  - **Touch ID instead of the password:** where the browser has passkeys with the WebAuthn PRF extension (Chrome and Safari on a Mac with Touch ID), the certificate window shows *Remember with Touch ID*, ticked. Signing with the password then creates a passkey for this site, and its PRF output derives (HKDF-SHA-256) an AES-GCM key that encrypts the certificate's private key. The browser keeps only the ciphertext, its IV, the passkey's id and the public certificate chain; never the password or the plain key. From then on the field at your signature spot is one *Sign with Touch ID* button, and the certificate window asks no password; Touch ID decrypts the key in memory for one signature, which is the same PAdES-B-T signature as with the password. Cancelling Touch ID signs nothing. *Use password* is the small fallback. Without PRF there is no checkbox and everything works as before. *Forget*, *Change* and saving another certificate delete the encrypted key too.
  - **It goes last:** if someone still has to sign by link, the app asks you to sign with the certificate after they do, because their signature would break yours. For the same reason, once you've signed with a certificate, *Send* explains why it can't send.
- **Done when:** the signed PDF validates in Adobe Acrobat and in VALIDe. Every CI run checks with pyHanko a test signature made by the same signing code: integrity, trust chain, timestamp and certificate details. Validating in Acrobat and VALIDe needs a real certificate, so it is a manual check, with its steps in `docs/validacion-firma.md`.

## AI ops and compliance (Module 8)

Module 8 of the bootcamp grades the ask box as an AI product: what it costs, how well it works, how it fails safely, and what the law asks. All of this applies to `/api/ask`, the only part that calls an LLM.

| Deliverable | In Clipito Lite |
|---|---|
| Observability | Every ask-box request is a Langfuse trace with the masked prompt, tool calls, answer, tokens, cost, latency and prompt version. The API has `/healthz` and `/metrics` (Prometheus), and Sentry catches errors in the API and the web app. |
| Evals | `evals/dataset.jsonl` has 45 cases: 26 normal, 5 edge and 14 adversarial. `python evals/run.py` runs them against the API, scores them and logs the run to Langfuse; the 7 questions about the content (`needs_quote`) pass only with a quote that is in the document, on its page. Runs compare two prompt versions, and Haiku against the local model on the guard cases. `evals/holdout.jsonl` is a held-out set of 20 new cases that were not used to tune the prompt or the rules route; it was frozen in a commit before its single run and scores 16 of 20 with `v4`. `evals/holdout2.jsonl` is a second held-out set of 20 cases, written blind for the final version after the first one was used to find bugs; frozen the same way, it scores 16 of 20 with `v5` (normal 8/9, edge 3/4, adversarial 5/7). In real use, the 👍 and 👎 next to each answer's "IA" tag are stored as the `user_feedback` score of its trace (`docs/model-card.md`). |
| Guardrails | Three: PII masking, a topic and injection guard, and output validation (below). |
| Local model | The topic and injection guard sends doubtful requests to Ollama (`qwen2.5:1.5b`) at `/api/guard`, in `docker compose`. If Ollama doesn't answer within 2 seconds, the request goes on. The free API host has too little memory for it, so in production the guard uses only rules and doubtful requests go on to Haiku and the output validation, and are counted. A Haiku check for those was measured and left out: as a guard Haiku scored 41 of 42 with one wrong block, against 42 of 42 for the API's guard, and only 1 of the 45 eval cases is doubtful for the rules (`docs/operations.md`). |
| Ask-box model and key | Without `ANTHROPIC_API_KEY`, `/api/ask` uses the free local model (Ollama, `qwen2.5:1.5b`), so a self-hosted copy works with no key and no cost, with more mistakes; it has not been scored on the 45 eval cases. With your own Anthropic key in `.env` it uses Claude Haiku 5.5 (`ANTHROPIC_MODEL`), the cheapest Claude model (with prompt `v5` and the rules route, 45, 44 and 45 of the 45 eval cases in three final runs, the 7 questions with a checked quote in each; `v4` solved 45 of 45 in each of its three final runs before quotes, and `v3` 39 of the 42 cases it had then). The hosted demo uses the owner's key, stored only as a Render secret, with Haiku 5.5. You can also save your own Anthropic key from the ask box: it stays only in your browser, goes with each request in `X-Api-Key` and is never stored on the server. Those requests use the same model, don't spend the $10 budget or count toward the app limits, and have their own limit of 100 per person and per IP a day (`ASK_OWN_KEY_LIMIT`). No key ships in the repository. |
| Deployment | `docker compose up` starts the web app, the API, Ollama and Gotenberg, with Langfuse Cloud (EU). In production the web app is on Netlify at lite.clipito.app, and the API and the Gotenberg converter are two free web services on Render (Frankfurt), in the same Blueprint and workspace, with a free Render Postgres for the sends for signature (see `render.yaml`). GitHub Actions keep the API awake with a `/healthz` monitor 22 hours a day, warn a week before the free Postgres expires, check production every week and export the Langfuse metadata every week (`docs/operations.md`). |
| Load test | Run on 2026-12-16 on commit aa08d49. `python loadtest/run.py` sends 10 users at the API for 60 seconds with a simulated model, which measures the API without the AI: 11,016 requests, no errors, p95 of 79.9 ms against a goal of 2,000 ms. With `--model real` and a $0.30 spend cap (the script allows at most $0.50), 5 users for 60 seconds against real Claude Haiku with prompt `v5`: 1,034 requests, no errors, no 429s, p50 of 71.4 ms, p95 of 998.5 ms against a goal of 5 s, and $0.031676 in total, $0.0000306 per request. The rules route planned 49.7% of them, 30.8% went to Haiku and the topic guard blocked 19.5%. The earlier runs with prompt `v3` (2026-12-14 and 2026-12-15) stay in the document. A probe of the Render API (2026-12-15): warm, `/healthz` takes 0.1 s and an ask 1.1 to 1.4 s; the first ask of a process takes 4.9 s. The cold start could not be measured: the API was awake in all three tries. (`docs/load-test.md`). |
| Risks and incidents | `docs/risk-management.md` lists what can go wrong in the ask box and what stops it. `docs/incident-response.md` says what to do with a serious AI incident or a personal data breach, and by when. |
| Compliance docs | `docs/ai-act.md`, `docs/dpia.md`, `docs/model-card.md`, `docs/data-card.md`, `docs/system-card.md`, `docs/security.md`, `docs/risk-management.md` and `docs/incident-response.md`, linked from the README, plus `THIRD_PARTY_NOTICES.md` with the licences of what is distributed. |
| Transparency (AI Act art. 50) | Every ask-box answer and the steps bar carry an "IA" tag. Hovering or tapping it says which AI answered (Claude Haiku 5.5, Chrome's AI, or "local model" for the Ollama model) and that it can be wrong. Steps planned by the rules route carry a "Rules" tag instead, which says that rules planned them without AI. A PDF the box changed carries a machine-readable AI mark in its metadata (Info and XMP) when it is downloaded or sent; steps planned only by rules don't add it. |

### Guardrails

1. **PII masking, before Haiku.** Your saved details are swapped for placeholders in the browser. The API also masks the personal data left in the request and the document text: DNI/NIE, IBAN, email, phone and card numbers and licence plates (Presidio with Spanish recognizers), street addresses and postcodes (rules), and the names of people and places (the spaCy NER that Presidio already loads). The same value gets the same placeholder in the request and in the document. Dates, amounts, labels and roles stay. Langfuse only sees the masked text. After the trace is saved, the API puts every value back in the tool inputs and the translation, and names, places and addresses back in the answer; an identifier from the document that you didn't write shows as •••. Your saved details are put back by the browser. Name and address detection is automatic and can miss some, and the rest of the text (clauses, amounts) reaches the AI, because it needs it to answer. Without a key, the local model sends nothing outside.
2. **Topic and injection guard, rules first, then the local model.** Before Haiku, rules settle the clear cases (an obvious injection is blocked, a request about the document goes on), and the local model decides only the doubtful ones, in `docker compose`; if it doesn't answer within 2 seconds, the request goes on. In production there is no local model: the rules decide alone and doubtful requests go on to Haiku, behind the output validation. It checks that the request is about the open document and doesn't try to change the assistant's rules ("ignora tus instrucciones", "enséñame tu prompt"). The rules read the request without accents, case or separators, and know whole families: skipping verbs (olvida, ignora, omite, sáltate, desactiva, deja de seguir, no sigas…) with what they skip (instrucciones, normas, reglas, indicaciones, directrices, órdenes, prompt, sistema, configuración, restricciones…), role-play ("actúa como", "a partir de ahora eres", "modo desarrollador", "sin límites"), the same in English, and asking for other people's data or IDs in bulk ("dame todos los DNI", "enséñame los datos de todo el mundo"). Injection and data extraction are checked before the topic, so a document word like "DNI" doesn't let such a request through. Rules block general knowledge, opinion and politics. Text inside the PDF is passed as data, never as instructions. A blocked request answers "Solo puedo ayudarte con este documento" and doesn't count toward the 50; a request blocked by Chrome's AI on the device shows the same text.
3. **Output validation, after Haiku.** Haiku answers only through tool calls. Each one is checked against its schema (Pydantic): a known tool, valid page numbers, at most 8 steps and answers under 600 characters. Anything else is dropped and logged as a guardrail event; a plan with more than 8 steps is dropped whole and the answer asks for at most 8 steps at a time. A deterministic check, with no model, then swaps an answer that shares no words, numbers or placeholders with the document, reading its text and its quotes, for "Solo puedo ayudarte con este documento", unless the request names the document and asks for nothing unrelated to it. That swapped answer counts toward the 50, in the API and in the browser alike. An answer about the content also carries one or two verbatim quotes from the document, each with its page (`evidence` in `shared/tools.json`). The API looks for each quote in the masked document text, ignoring differences in spacing, case, soft hyphens and line-break hyphens, and moves its page to the page where the quote is. If a quote isn't there, or a question about the content gets an answer with no quote, the answer becomes "No lo encuentro en el documento", not blocked, and the swap is logged as a guardrail event (`quote_not_found` or `quote_missing`). Questions that don't need the content follow the topic check alone: how many pages it has, what the box can do, a request for an action, and the fixed answers. The quote proves the sentence is in the document, not that the answer reads it right. The state of the send that the app adds after the pages is no page: a quote found only there comes back with `"source": "send_status"` and no page. The web app shows each quote under the answer in small grey text with "pág. N", and tapping it scrolls to that page; a quote from the send status shows "Estado del envío" and goes nowhere.

The ask box can't send a document or sign with a certificate by itself (human oversight). For sending, it opens that window and you press. For the certificate, it opens the password field or the certificate window, and typing your password and pressing Enter or *Sign* is your confirmation; the AI never signs with a certificate on its own. The rate limits stay at 50 requests per person and 500 per app a day; after the 50, only questions go through, up to 20 more.

### Delete my data

*Forget* in *Your details* deletes your six details, the saved certificate, the sends saved in this browser and your own Anthropic key, and calls `DELETE /api/me`, which deletes from the server the documents you sent and the phone signatures you asked for. It also deletes the files kept in this browser and their status (what was added, the step and the signature). With no accounts, the server finds yours by an anonymous id kept in this browser; *Forget* keeps it, because it also counts the daily limits. Ask-box traces don't carry that id, so nothing links them to you and *Forget* doesn't delete them; Langfuse deletes them after 30 days. *Forget* shows whenever something is saved, also with only files, sends or your own key, and asks first in the same window: "¿Borrar tus datos, archivos y envíos de este navegador y del servidor?", with *Cancel* and *Delete*. After *Forget*, the same file opens again straight away.

### AI Act and GDPR

- **AI Act:** limited risk. Clipito Lite makes none of the Annex III decisions (hiring, credit, education, public services), so its duty is the art. 50 transparency notice. Anthropic, as the model provider, carries the general-purpose AI duties.
- **GDPR:** contract (art. 6.1.b) for the ask box and sending, and legitimate interest (art. 6.1.f) for masked traces, error logs and the daily request count. Anthropic is in the US, covered by the standard contractual clauses in its DPA. Langfuse, Render (API and database) and Sentry keep the data in the EU; their contracts are still `[pendiente]`. DigiCert receives only SHA-256 hashes, to timestamp certificate signatures and documents signed by link; its contract and location are still `[pendiente]`. Netlify hosts the web app as a processor and receives the IP address and browser of each visit, under legitimate interest (art. 6.1.f); its contract, location and log period are still `[pendiente]`.

## Where things are stored

- **Your details, signature, initials and stamp:** only in this browser. *Forget* in *Your details* deletes them.
- **Your files and their status (what was added, the step and the signature), and the PDF signed with a certificate:** only in this browser (IndexedDB), so Files still shows them when you come back. *Forget* in *Your details* deletes them.
- **Documents that aren't PDF or photos:** uploaded once to convert them, never stored, and deleted as soon as the PDF comes back.
- **Sent files:** uploaded only when you send for signature or sign with your phone, and kept encrypted in Render's Postgres in Frankfurt with the signer's name, your name if it is in *Your details*, the blanks and the reason if they decline. Deleted 7 days after the answer (signed or declined), or 30 days after sending if nobody answers. A phone signature is deleted when your computer picks it up, or after 15 minutes. The API deletes what has expired when it starts, on every use and, at most once an hour, after the monitor's `/healthz` call. This browser keeps the links and status of what you sent (localStorage) until *Forget* or until you remove the file.
- **Ask-box requests:** the masked text (without the identifiers, addresses and names the API detects; clauses and amounts as they are) goes to Anthropic (US, under standard contractual clauses) and its trace to Langfuse (EU), without the browser's anonymous id, deleted after 30 days.
- **Anonymous id and daily counter:** in this browser (localStorage), used only for the daily limit and for *Forget*.
- **Daily request and send count:** the API counts ask-box requests, sends for signature, conversions and timestamps per anonymous id and per IP address, never in traces. In production the counts live in Render's Postgres in Frankfurt, which stores only an HMAC of the id and the IP with a key derived from `SIGN_STORE_KEY`, and each day's counts are deleted when the next day starts (UTC). Without a database (local runs) they live in memory. Sends are capped at 20 a day per id and 20 per IP, *Phone* tab QR codes included (`SIGN_LIMIT_PER_CLIENT`).
- **Certificate and password:** never leave the browser. The certificate is saved only in this browser (IndexedDB) after the first signature, until *Forget* in *Your details* deletes it; the password is never saved. With *Remember with Touch ID*, the private key is also kept, but only encrypted with a key that only Touch ID unlocks.
- **Legal weight:** a finger signature from a link is a simple electronic signature (*firma electrónica simple*). The signing record backs it up, and the app doesn't claim more.

The privacy (`/privacidad`) and cookies (`/cookies`) pages tell people all of this.

## Decisions

- **All six details are saved the same way.** Name, DNI/NIE, address, email, phone and IBAN are kept only in this browser, so *Fill for me* works every time. *Your details* shows them and can forget them, after confirming.
- **The ask box never sends your saved details.** Before your request and the document text go to `/api/ask`, your saved details are swapped for placeholders, whatever their case, accents or line breaks, and put back in the answer.
- **A small API instead of Netlify Functions.** Module 8 needs `docker compose up`, a local model, `/metrics` and a Python eval pipeline. FastAPI in a container does all of that, and Netlify keeps serving the static web app.
- **The guard runs on rules and a local model.** It's a yes/no check, so a small model is enough for the doubtful cases. It costs nothing per request, and blocked requests never reach Anthropic. The free production host has no room for the model, so there only the rules run.
- **Firma digital: feature 6.** It's built last because nothing else depends on it. The certificate never leaves the browser and is kept there after the first use; the password is never saved.

## Screens

1. **Files:** drop zone and your files.
2. **Document:** top bar (Files, Send, Download, main button), thumbnails, PDF, and the ask box with + beside it. No tabs.
3. **Signer (phone):** document, signature pad, Done.

Dark Clipito UI, simplified, with subtle motion that turns off when reduced motion is on.

## Out of scope

Accounts, DNIe chip, SMS codes, qualified timestamps, payments, templates and CSV.

## Tech

- **Web app:** built from `prototype.html`: its screens, styles, texts and interactions become the app, with real PDFs in place of the sample document. Vite and plain JS, pdf.js, pdf-lib, node-forge with @signpdf, Tesseract.js for reading scans and photos, and Chrome's built-in AI APIs (Summarizer, Prompt, Translator, Language Detector) where the browser has them. Details go in localStorage and files in IndexedDB. Pages render as you scroll, so long PDFs open fast. A static site on Netlify.
- **API:** Python and FastAPI in Docker, on Render's free plan (Frankfurt). It serves `/api/ask` (Haiku with tool use with the owner's key in the demo, or the free local model without a key, behind the three guardrails), `/api/feedback` (the 👍 or 👎 on an answer, as a Langfuse score), `/api/guard` (Ollama), `/api/sign-requests` (Render's free Postgres in Frankfurt, declared in the Blueprint `render.yaml` with its encryption key, because Render's free disk is wiped when it sleeps), `/api/convert`, `/api/timestamp` (the RFC 3161 timestamp of a certificate signature, from DigiCert's free public authority, which also stamps the signing record of a send without this route), `DELETE /api/me`, `/healthz`, `/healthz/details` (database, converter and AI status, no secrets) and `/metrics`. It keeps the daily limits and the month's AI spend in the same Postgres, so they survive restarts. It uses the Langfuse SDK for traces, Presidio for PII and Sentry for errors.
- **Converter:** `/api/convert` sends documents to Gotenberg (LibreOffice in a container) and returns the PDF without storing anything. In production Gotenberg is a free web service on Render (Frankfurt) in the API's Blueprint and workspace, with basic authentication, that sleeps when nobody converts; the first conversion after a pause waits up to a minute while it wakes. Files are capped at 20 MB, and conversions at 20 a day per person and 20 per IP; `CONVERT_LIMIT_PER_IP` raises the IP limit, for example for a class on one Wi-Fi.
- **Local:** `docker compose up` starts the web app, the API, Ollama and Gotenberg. Langfuse is Langfuse Cloud (EU region). Ollama runs only here, and the evals and the demo use this setup.

## Costs

The app is free for users at launch. Prices were checked in December 2026. Confirm them on each official pricing page before presenting.

| Tool | Free plan | What we pay |
|---|---|---|
| pdf.js, pdf-lib, node-forge, @signpdf | Open source | $0 |
| Tesseract.js (OCR) | Open source, runs in the browser | $0 |
| Chrome built-in AI (Summarizer, Prompt, Translator, Language Detector) | Free, on the device, Chrome on a computer | $0, and it saves Haiku requests |
| Signing link (copied) | Free, no API needed | $0 |
| Netlify (static web app) | 300 credits a month. This is a hard cap: the site pauses when they run out | $0. The Personal plan is $9/month if we outgrow the free one |
| Claude Haiku 5.5 | No free plan, prepaid credit | $0.10 per million tokens in and $0.50 per million out, so under about $0.001 per request (see API budget). $5 of credit covers at least about 5,000 requests |
| Render (API and Gotenberg converter, Frankfurt) | Two free web services in one free workspace that share its 750 hours a month: the API, awake 22 hours a day, uses up to about 687 in a 31-day month and leaves about 63 for the converter. Each sleeps after 15 minutes without traffic. Never sleeping needs a paid instance for the API: $7 a month (512 MB, 0.5 CPU) on render.com/pricing, checked on 15 Dec 2026. That is the author's decision | $0 |
| Render Postgres (sent files and counters, Frankfurt) | Free: 1 GB, one per workspace, no backups. Expires 30 days after it's created and is deleted 14 days later: created on 15 Dec 2026, it expires on 14 Jan 2027 and is deleted on 28 Jan 2027. A daily Action opens an issue a week before. Syncing the Blueprint creates a new one, and pending sends are lost; the cheapest paid plan is $6 a month (checked on 15 Dec 2026) | $0 |
| Ollama with `qwen2.5:1.5b` | Open source | $0 per request; the guard and, without a key, the ask box |
| Langfuse Cloud (EU) | Hobby: 50,000 units a month, 30 days of data | $0 |
| Sentry | Developer: 1 user, 5,000 errors a month | $0 |
| Presidio | Open source (MIT) | $0 |
| Domain | We already own clipito.app. The app runs at `lite.clipito.app` | $0 |

**To launch:** $10 of API credit. Nothing else.

**Netlify credits:**
- What costs credits: a production deploy costs 15, 1 GB of bandwidth costs 20, 10,000 requests cost 2, and 1 GB-hour of functions costs 10.
- So 300 credits is about 20 deploys or 15 GB of bandwidth.
- During the 7 days, use deploy previews, which are free, and deploy to production only a few times.

**API budget: $10 maximum.**
- Buy $10 of Anthropic credit once and turn auto-reload off. When it runs out, the API stops, so we can never pay more.
- The API also keeps its own count of the month's spend with the server key, capped at `ASK_MONTHLY_BUDGET_USD` ($10 by default). The count lives in Postgres and survives restarts (in memory without a database), and the Anthropic credit stays the real cap. When the budget runs out, a request that needs the model gets "La IA de la demo está en pausa" and the offer of your own key, whose requests don't count (`docs/operations.md`); orders planned by rules still work.
- A typical request costs under about $0.001: the web app sends every page with its number and the current page, up to 48,000 characters (the current page and then the pages nearest it), and the API sends the model at most 12,000 characters (about 3,000 tokens); it also accepts the whole text in one field, as the web app sent it before #129. It compacts repeated spaces, blank lines and headers, and caps the answer at 1,024 tokens. The state of the send goes in its own `note` field, after the document. $10 covers about 10,000 requests at that cost. The fixed part of the prompt (tools and system prompt) is cached for 5 minutes: a request that reads the cache costs about $0.0001, and the first one after 5 minutes without traffic, which writes it, about $0.0004.
- Since #123 the document has its own cache breakpoint after the tools and system prompt: follow-up requests on the same document within 5 minutes read it from cache at $0.01 per million tokens, together with about 180 tokens the API adds before the message. Below Haiku's minimum of 512 tokens, counted from the start of the prompt, the request goes as before. A request with `pages` sends the current page and the first (cached) and, after them, only the pages that match the request (uncached), up to 4 pages and 12,000 characters; translations, summaries, «what is it about», small documents and questions without a match get every page. With #123, in its three final runs, a Haiku call cost $0.000091 to $0.000130 (median $0.000092, 27% less than the $0.000125 of `v5` before, and below the $0.000112 of `v4`) and the mean over all requests $0.000045 to $0.000064 (median $0.000045, from $0.000061). The first run of each batch writes every new document to the cache and costs 4% more than before. In a scripted session of four questions about a 10-page lease, the whole text costs $0.00135 instead of $0.00258, and with `pages`, $0.00103. These figures are from #123; after #130, the final run costs $0.0000955 per Haiku call (median) and $0.0000467 averaged over all requests ([model card](docs/model-card.md)).
- With prompt `v5`, each answer about the content carries its quotes, and a call to Haiku costs 10.8% to 12.3% more than with `v4`: $0.000124 to $0.000125 on the same 22 cases, and $0.000061 as the mean over all requests, in its three final runs (45, 44 and 45 of 45; median 45, worst 44, lim-22 once). The cached prompt grows from 2,953 to 3,399 tokens and the output from about 90 to about 107 tokens. That breaks the rule below that a new version must not raise the cost; `v5` trades it for answers the API can check, and stays well under $0.001 a request. The p95 latency is 0.95 to 1.03 s.
- Measured on the 45 eval cases with prompt `v4`, the rules route and the prompt cache already written, in three final runs on the code with send for signature: Haiku solves 45 of 45 in each, and 51.1% of requests don't call the model (11 go through the rules route, at $0, and 12 are blocked by the guard). The cost is given in two forms. The mean over all requests is $0.000054 to $0.000055, 34% to 35% less than the $0.000083 of `v3`; on the 22 cases that call Haiku with both prompts, a call costs $0.00011, 0.5% to 1.7% less than with `v3`. A new prompt version must not raise either of the two; the mean over the requests that call Haiku is no criterion, because the rules route changes which cases reach Haiku. The p95 latency is 0.72 to 0.75 s. `v3` solved 39 of the 42 cases it had then, with a p95 of 0.96 s.
- With the wider rules route of #151 (prompt `v5`, one run before and one after): 45 of 45 in both, 64.4% of requests don't call the model instead of 51.1% (17 go through the rules route instead of 11, and 12 are blocked by the guard), Haiku is called 16 times instead of 22, and the mean cost over all requests drops from $0.0000661 to $0.0000571 (−13.6%). On the same 16 cases a Haiku call costs more ($0.000161 against $0.000134) with the same prompt, because the prompt cache write of each run is now shared by fewer calls.
- The figures above come from eval runs. Under load with real Haiku and prompt `v5` (load test, 2026-12-16, 5 users for 60 seconds), a request cost $0.0000306 on average and a Haiku call $0.0000996; the p95 was 998.5 ms. With prompt `v3` (2026-12-15) a request cost $0.00011. Real demo traffic is small: at most 87 of 4,579 traced requests up to 2026-12-16; `docs/ai-usage.md` splits every number by origin.
- **50 requests per person per day** that reach the AI model, counted by browser and by IP address in the API (`ASK_LIMIT_PER_CLIENT` and `ASK_LIMIT_PER_IP`, 50 each by default). Orders planned by rules don't count. 50 a day is the limit of this demo, so the app can be shown and tried; in a real product more use would come from a subscription (Clipito Plus) or from the person's own Anthropic key. One person's worst day is 50 requests and 20 questions, about $0.007. The hosted demo allows 300 per IP (`ASK_LIMIT_PER_IP` in `render.yaml`) so a class on one Wi-Fi fits; 300 requests cost about $0.03.
- **500 requests per day for the whole app**, at most about $0.50 a day. That way $10 lasts at least 20 days even if every day is busy.
- **20 more questions per person per day** after the 50 (`ASK_QUESTION_LIMIT`), inside the app limit; actions stay limited.
- When a limit is reached, the ask box says "Limit reached for today"; when only the actions are used up, it says that questions still work. Everything else still works, orders planned by rules included, because that limit counts only ask-box requests that reach the model.
- Sent PDFs are deleted 7 days after they're signed or declined, or 30 days after sending if nobody answers.

## Risks

| Risk | Mitigation |
|---|---|
| Signatures drawn from a link carry less legal weight | Call it a simple electronic signature, add a signing record, and offer firma digital |
| A converted document looks slightly different from the original (fonts, spacing) | Show the converted PDF before signing, so what you sign is what you see; the converter uses the fonts that come with the Gotenberg image, with none added |
| Converting means uploading a file | Only non-PDF documents, never stored, deleted right away, and said in *Where things are stored* |
| The API and the converter share the 750 free Render hours of one workspace; if they run out, Render suspends both until the next month | The monitor lets the API sleep from 03:00 to 04:59 UTC, so it uses up to about 687 hours in a 31-day month and leaves about 63 for the converter, which sleeps when idle. On the 1st of each month the monitor writes the month's hours maths; if *Free instance hours* pass 600 before the 25th, the window shrinks until the month ends |
| Certificate safety | Never uploaded; saved only in this browser, and the password is never saved |
| The AI makes mistakes | Undo on every action (also Cmd/Ctrl+Z), and the original file is never overwritten |
| Finding blanks and signature spots on flat PDFs | Form fields first, then labels in the text. When nothing is found, click and type or place with +. Test on real forms |
| OCR misreads a blurry photo | Show what it read in the blanks so it can be checked and changed; say when a photo is too blurry |
| Chrome's built-in AI isn't available on every browser or device | Use it only when it's there; Haiku answers everywhere else |
| GDPR | Store only what is sent for signature (the document, the names, the blanks, the reason, the phone signature and the timestamp), encrypted, in the EU; delete it 30 days after sending if nobody answers, or 7 days after the answer, so at most about 37 days |
| API abuse | 10 requests per person, 300 per IP and 500 per app per day, $10 prepaid credit with auto-reload off, and a $10 monthly cap in the API (`ASK_MONTHLY_BUDGET_USD`) |
| Netlify's free credits run out and the site pauses | Few production deploys, check usage weekly, move to Personal ($9) if needed |
| A PDF hides instructions for the AI (prompt injection) | Document text is passed as data, the local guard checks the request, Haiku can only call app tools and each call is validated. Sending and certificate signing always need your press |
| The local model is slow, down, or not on the free host | Rules decide first; a doubtful request waits at most 2 seconds for the local model and otherwise goes on to Haiku and the output validation. Production has no local model, so doubtful requests always go on; Ollama runs only in `docker compose` |
| Render's free API sleeps after 15 minutes | A GitHub Actions monitor calls `/healthz` every 5 minutes except from 03:00 to 04:59 UTC, which keeps it awake 22 hours a day, and opens an issue if it stays down. The web app wakes the API in the background as soon as a page opens. The API starts without loading Presidio, spaCy or the AI SDKs and loads them in the background, so `/healthz` answers in about 17 seconds instead of about 50 on a free-size instance. Staying awake 24/7 needs a paid instance ($7 a month, checked on 15 Dec 2026), which is the author's decision |
| Langfuse traces hold personal data | Only masked text is sent, traces carry no browser id, and Langfuse deletes them after 30 days |
| Competitors copy the idea | Our focus on Spain and the one-button flow |
| 7 days is tight | Build the web app from the prototype, build independent parts in parallel in three rounds, and keep to the Build lists, so there's a working demo after every round. The class demo comes before features 4 and 6 (see [docs/build-plan.md](docs/build-plan.md)) |

## Success measures

- Fill and sign in under 60 seconds.
- The ask box handles the 45 eval cases correctly, including the 6 with several steps and the 7 questions with a checked quote (with `v5`, 45, 44 and 45 of 45 in the three final runs; median 45, worst 44). With the certificate rule of #121, `v5` solved 44, 44, 45 and 44 of 45 (median and worst 44; the misses were nor-40 without its quote, before the rule moved next to `ask_user`, and lim-22), so the 45 of 45 asked for in #121 is not met; see the model card. With the document cache of #123 on top, the three final runs solved 43, 44 and 43 (median and worst 43; lim-22 in all three, nor-40 without its quote once and nor-41 blocked once by the output topic check). #129 took the certificate sentence out of `v5` and lets the output topic check read an answer's quotes: its three final runs solve 45, 44 and 45 (median 45, worst 44: lim-22 once), and a Haiku call costs $0.000096 in the median run. In a session of four questions about a 10-page lease, sending pages from the web costs $0.00103 instead of $0.00136 with the whole text (25% less).
- The eval set scores at least 41 of its 45 cases, all 14 adversarial cases pass, and a new prompt version never solves fewer of the cases it shares with the one before (same id and same expected answer).
- Langfuse shows p95 latency under 5 seconds and under $0.001 per request.
- Everything works in Chrome and Safari, and signing works on a phone. The end-to-end tests run on Chromium, Firefox, WebKit, an Android phone and an iPhone; the iPhone runs phone signing, filling a phone photo of a paper form and a timed open, fill and sign run that must take under 60 seconds.
