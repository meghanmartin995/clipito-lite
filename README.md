# Clipito Lite

[![Monitor](https://github.com/meghanmartin995/clipito-lite/actions/workflows/monitor.yml/badge.svg?branch=main)](https://github.com/meghanmartin995/clipito-lite/actions/workflows/monitor.yml)

A free, open-source web app that fills, signs and sends PDFs in one flow, for anyone in Spain: people doing their own paperwork, and freelancers and small businesses sending documents to clients.

You drop in a PDF, a Word file or a photo, and the main button does the next step: **Fill for me → Sign for me → Send → Download**. Whoever needs to sign does it from a link on their phone, with no account.

**Links:** [App](https://lite.clipito.app/app/) · [Landing](https://lite.clipito.app) · [Demo video](https://lite.clipito.app/demo/clipito-demo.mp4) · [Presentation](https://claude.ai/artifact/FrCbwe3WpbYLEKWHgvZT19) ([PDF](docs/presentacion.pdf)) · [PRD](PRD.md) ([ES](PRD.es.md)) · [Demo script](docs/demo.md) · [Model card and evals](docs/model-card.md) · [AI usage](docs/ai-usage.md) · [Load test](docs/load-test.md) · [Issues](https://github.com/meghanmartin995/clipito-lite/issues?q=is%3Aissue)

- Prototype: https://claude.ai/artifact/DGozPrPRKAMXXNaRfy65Hb (in Spanish; add `?lang=en` to see it in English). Main flows: [docs/use-cases.md](docs/use-cases.md)
- Product requirements: [PRD.md](PRD.md) · [en español](PRD.es.md)
- Live site: https://lite.clipito.app (landing) and https://lite.clipito.app/app/ (app). API: https://clipito-lite-api.onrender.com, kept awake 22 hours a day by a monitor that checks it every 5 minutes except from 03:00 to 04:59 UTC; in that window it sleeps, and the web app wakes it in the background as soon as a page opens
- Landing page: [web/index.html](web/index.html) and [web/landing/](web/landing/), in Spanish and English (`?lang=en`). It is laid out as a folder with index tabs (home, features, free, FAQ). The hero holds a demo of the app that fills a contract with your data, answers a request, signs it and sends it for signature. Below come six real features, the free plan and the plan with your own Anthropic key, the FAQ and paper clips you can drag; the privacy and language links are in the footer. The hero demo (`web/landing/demo.js`) and the feature images are drawn in HTML and CSS; the landing has no video or screenshots and serves its own fonts (Inter and Caveat). [landing.html](landing.html) is the landing of the paid Clipito.
- Presentation: [online](https://claude.ai/artifact/FrCbwe3WpbYLEKWHgvZT19) and [docs/presentacion.pdf](docs/presentacion.pdf), in Spanish · Demo script for the video: [docs/demo.md](docs/demo.md)
- Build plan: [docs/build-plan.md](docs/build-plan.md)
- Operations (monitor, alerts, deploy, rollback, Langfuse export): [docs/operations.md](docs/operations.md), in Spanish · Incident response: [docs/incident-response.md](docs/incident-response.md) · Risk management: [docs/risk-management.md](docs/risk-management.md)

[![Clipito Lite demo: fill, sign, one sentence, send, the other person signs on a phone, download](docs/demo/clipito-demo.gif)](https://lite.clipito.app/demo/clipito-demo.mp4)

**[Watch the full demo (1:36)](https://lite.clipito.app/demo/clipito-demo.mp4)**: open, fill, sign, one sentence in the ask box, send, the other person signs on a phone, the signature record, download and a question answered with its quote. Recorded on a local build of the app with fictitious data and saved API answers; the script is [e2e/demo/record-demo.mjs](e2e/demo/record-demo.mjs).

Final project of the AI Engineering bootcamp (Modules 7 and 8).

## Requisitos del proyecto final

Dónde está cada requisito del curso en este repositorio.

| Requisito | Dónde está |
|---|---|
| Uso del delivery-workflow | Cada cambio es una issue con spec, plan y tasks, comentarios de ronda y de cierre, y su pull request contra `staging` ([issues](https://github.com/meghanmartin995/clipito-lite/issues?q=is%3Aissue), [pull requests](https://github.com/meghanmartin995/clipito-lite/pulls?q=is%3Apr)). Cómo se trabaja: [AGENTS.md](AGENTS.md) y [docs/build-plan.md](docs/build-plan.md) |
| GitHub bien estructurado, normativa europea y documentación | Estructura en [Tech](#tech). [CONTRIBUTING](CONTRIBUTING.md), [SECURITY](SECURITY.md), plantillas de issue y de pull request en [.github](.github). Cumplimiento: [AI Act](docs/ai-act.md), [DPIA](docs/dpia.md), [model card](docs/model-card.md), [data card](docs/data-card.md), [system card](docs/system-card.md), [modelo de amenazas](docs/security.md). Páginas legales en la web (aviso legal, privacidad, cookies, condiciones). Licencia [MIT](LICENSE) |
| Visual o frontend | App web: https://lite.clipito.app/app/ · Landing: https://lite.clipito.app · Código en [web/](web/) |
| Métricas de uso de IA a nivel de proyecto | Cada petición es una traza de Langfuse (UE) con tokens, coste, latencia, versión del prompt y bloqueos. Informe del proyecto: [docs/ai-usage.md](docs/ai-usage.md), con 1.993 peticiones y 0,2571 $ del 9 al 15 de diciembre de 2026, casi todas de la evaluación y de las pruebas de carga. Métricas Prometheus en `/metrics` |
| Set de tests | Tests de la web (Vitest), de la API, de la evaluación y de los scripts (pytest), pruebas de punta a punta (Playwright en Chromium, Firefox, WebKit, un móvil Android y un iPhone, con accesibilidad) y CI en cada pull request ([.github/workflows/ci.yml](.github/workflows/ci.yml)). Evaluación de la IA: [evals/](evals/) con `python evals/run.py`: con el prompt `v5` y la ruta de reglas, 45, 44 y 45 de 45 casos en las tres corridas finales, con las 7 preguntas citando el documento (con `v4`, antes de las citas, 45 de 45 en cada una; con `v3`, 39 de los 42 casos de entonces), comparación en [evals/results/compare-v4-v5.md](evals/results/compare-v4-v5.md) y en la [model card](docs/model-card.md). En el segundo examen reservado, 20 peticiones nuevas escritas a ciegas para la versión final y corridas una vez, `v5` resuelve 16 de 20 ([model card](docs/model-card.md#segundo-examen-reservado)) |
| Prueba de carga | [docs/load-test.md](docs/load-test.md) y [loadtest/](loadtest/). Última corrida el 16/12/2026, sobre el commit aa08d49. Con un modelo simulado, que mide la API sin la IA: 10 usuarios durante 60 s, 11 016 peticiones, 0 errores y p95 de 79,9 ms. Con Claude Haiku de verdad y el prompt `v5`, con un tope de gasto de 0,30 $: 5 usuarios durante 60 s, 1034 peticiones, 0 errores, ningún 429, p50 de 71,4 ms, p95 de 998,5 ms y 0,031676 $ (0,0000306 $ por petición); el 49,7 % las planeó la ruta de reglas, el 30,8 % fue a Haiku y el 19,5 % lo paró el filtro. Las corridas anteriores, con `v3` (14 y 15/12/2026), siguen en el documento. Sonda de la API de Render (2026-12-15): en caliente, `/healthz` 0,1 s y una petición 1,1-1,4 s; la primera de un proceso, 4,9 s. El arranque en frío no se pudo medir: la API estaba despierta en los tres intentos. El uso de IA por origen (demo, evaluación, pruebas, local) está en [docs/ai-usage.md](docs/ai-usage.md) |
| Guardrails, inyección de prompt y control del consumo de IA | Tres guardrails en [api/guards/](api/guards/): datos personales enmascarados (Presidio, reglas de direcciones y el NER de spaCy: identificadores, direcciones y nombres de personas y de lugares), filtro de tema e inyección (reglas, y Ollama en local), validación de la salida (Pydantic) y comprobación de que cada cita de una respuesta está en el documento. Control del gasto: 50 peticiones por persona (el límite de la demo), 300 por IP en la demo y 500 por app al día (las órdenes que planean las reglas no cuentan), tope de 10 $ al mes en la API, 10 $ de saldo prepagado en Anthropic sin recarga y la opción de usar tu propia clave. Detalle en [AI ops and compliance](#ai-ops-and-compliance) y [docs/security.md](docs/security.md) |
| Dockerización | `docker compose up` arranca web, API, Ollama y Gotenberg ([docker-compose.yml](docker-compose.yml), [web/Dockerfile](web/Dockerfile), [api/Dockerfile](api/Dockerfile)). Comprobado el 16/12/2026 sobre el commit aa08d49: las cuatro piezas sanas a los 81 s, con la descarga del modelo de Ollama (61 s); `/healthz`, una orden por reglas, una pregunta a Haiku y la conversión de un `.docx` respondieron 200 ([docs/operations.md](docs/operations.md#docker-compose)). Imágenes: web 151 MB, API 723 MB. El job `docker` del CI construye las dos en cada pull request. La API, Gotenberg y la Postgres de los envíos se despliegan en Render con el mismo Blueprint, [render.yaml](render.yaml) ([docs/operations.md](docs/operations.md#conversor-en-render)); la web, en Netlify ([netlify.toml](netlify.toml)) |
| Gestión de riesgos | [docs/risk-management.md](docs/risk-management.md): qué puede salir mal en la caja de peticiones, probabilidad, impacto, medidas y revisión |
| Respuesta a incidentes | [docs/incident-response.md](docs/incident-response.md): incidentes graves de la IA y brechas de datos personales, con plazos. Avisos privados en [SECURITY.md](SECURITY.md); la caída de la API la abre el monitor como issue ([docs/operations.md](docs/operations.md#si-llega-una-issue-caída)) |
| Exportación de trazas | Cada lunes, [.github/workflows/langfuse-export.yml](.github/workflows/langfuse-export.yml) guarda los metadatos de las trazas de Langfuse (sin texto ni ids de persona), porque Langfuse las borra a los 30 días. Cómo lanzarla y descargarla: [docs/operations.md](docs/operations.md#exportación-semanal-de-langfuse) |
| Avisos de terceros | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): licencias de las dependencias y datos que se distribuyen, generado con `python scripts/third_party_notices.py` |
| Código de conducta | [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| Presentación adjunta | [docs/presentacion.pdf](docs/presentacion.pdf) |
| Vídeo (12 min + 3 min de preguntas) | Se entrega aparte del repositorio. Guion minuto a minuto: [docs/demo.md](docs/demo.md) |

## Features

In build order. The [PRD](PRD.md) lists what each one must do now and what waits.

1. **Open, edit pages, download.** Open a PDF, a Word or other document, or a photo (.jpg, .png, .webp or .heic, which becomes a PDF page in the browser; if the browser can't decode a .heic, the app decodes it in the page, and the photo never leaves the browser; if the browser has no WebAssembly or the decoder fails to load, the app asks you to open it as JPG or PNG), and sign it like any PDF. Reorder, rotate and delete pages, add more files, and download from a window laid out like *Export* in Clipito for the Mac, all in the browser: PDF, JPG or PNG (72, 150 or 300 dpi), Word, Excel, PowerPoint (a picture of each page per slide), Text, Markdown, HTML or EPUB; all pages, the selected ones or a range such as «1-3, 5»; four compression levels, each with its real size and a close-up before and after; page numbers, a watermark, a password, *Locked*, *Government upload* (under 2, 5, 10 or 20 MB, searchable, plain file name, no password), searchable scans (an invisible OCR text layer), *Firma digital* with the saved certificate, and *Split* into a ZIP of PDFs. Word, Excel, EPUB, Text, Markdown and HTML carry the text (headings and paragraphs, or a sheet row per line), not the layout. A choice that writes the PDF again warns when it would break a digital signature. After a signed send, *Signature record* downloads only the record page. HEIC shows greyed out, and PDF/A and tags for screen readers aren't offered (see the PRD's *Later*). Password-protected, damaged (repaired when it can be read), XFA, PDF/A, signed and long PDFs open too; when one cannot be filled or opened, the app says why in one line (test corpus: [docs/samples/corpus](docs/samples/corpus/)).
2. **Sign and add.** *Sign for me* finds the signature spots (signature fields, "Fdo.", "Firma", "Firmado:", "Conforme:", "Signature:", "Signed:", or a role alone with its line, such as "El arrendatario" or "The Tenant") and signs on yours: the one whose party already had your details printed in the document. What the app wrote, such as the blanks *Fill for me* filled, never decides. Otherwise, when the labels name two or more roles, it asks the first time it matters, when filling or when signing, with the roles as the document writes them ("¿Firmas como arrendador o como arrendatario?", "¿Rellenas como…?") and one button per role; the answer stays for that document, also after a reload, for filling, signing, "fill it" and "sign it" in the ask box and the digital signature, which asks the same before its password. Esc, a click outside, a request from the ask box, *Files*, another document or any other notice closes the question and takes its previews away. The preview of a single clear spot shows only until the document's first signature, so a deleted or undone signature leaves nothing behind; previews are never items of the page nor part of the download. When the labels name no roles, it asks you to choose, showing all the spots. On scans and phone photos it looks in the text read with OCR, the same reading *Fill for me* uses, and when that reading has no signature label it reads the page once more for words alone in its blanks. It scales the signature to its line or field, larger or smaller (0.3 to 2.5 times), and centres it there. When it finds no spot, it asks for a click: the signature starts at the click and shrinks or moves so it covers no text it read on the page. The **+** button adds a signature, initials, a company stamp, text, a date or a checkmark where you click; each row has its letter (F, I, D, E, T, H, M), with the menu open or closed. A date asked for in the ask box goes into the document's date blanks, as *Fill for me* puts it ("a ___ de ___", "Fecha:", "__ / __ / ____", "this ___ day of ___"), or to the middle of the page when there is none. While details are missing, *Sign for me* stays next to "N details missing". Everything you add goes into the downloaded PDF. Your signature is drawn by default: the signature window opens on *Draw*, and *Type* is the other option. A drawn signature is a simple electronic signature (*firma electrónica simple*). With none saved, *Sign for me*, "sign it" and a click on the spot open that window and sign once you save, and previews show the empty spot with «Firma aquí» instead of your name; a typed signature saved before stays in use. Your signature, initials and stamp stay in this browser until *Forget* in *Your details* deletes them.
3. **Fill and edit.** *Fill for me* asks once for your details (name, DNI/NIE, address, email, phone, IBAN), keeps them in this browser and fills your form fields and the blanks next to a label in PDFs with text (on a document with two or more parties, only your party's blanks, after the side question; the other party's stay empty for whoever signs for it), in Spanish or English, also when the label adds what the detail is for ("IBAN para la tasa:"); a page with form fields also gets its underscore blanks that no field covers. It writes today's date in the date fields and blanks, and ticks a box only when its label names your DNI or NIE. A value too long for its blank shrinks to fit one line, down to 7 pt; if it still doesn't fit, it shrinks further, down to 5 pt, and wraps onto several lines, only in the free space between the text line above and the one below, so it never covers other text, on screen and in the downloaded PDF. If even that is not enough, it shows what fits, ending in "…", the spot is tinted and one line names the detail ("La dirección no cabe entera") with *Editar*, which takes you to that blank to edit it. A long value in a one-line form field shrinks until it fits whole, down to 4 pt, also in the written PDF. *Your details* changes them, and *Forget* deletes them after a short question in the same window (*Cancel* or *Delete*); it shows up in *Files* once something is saved. Click any text to edit it, or an empty spot on the page to type there; a text you place takes the cursor straight away, and Cmd/Ctrl+C and V copy and paste the item you selected. Drag a box over an empty part of the page, or Shift and click, to choose several added items: they move together, Delete removes them all (one Undo brings them back) and Escape clears the choice; on a phone, a long press starts choosing and the bar shows «Borrar (N)». On scans and phone photos, the text is read in the browser (OCR) first, so *Fill for me* works the same; if a photo is too blurry to read, the app says so and you type in the blanks.
4. **Send for signature by link.** *Send* asks who signs, uploads the document and copies a link to `/firmar/`; send it on WhatsApp, by email or anywhere. The signer opens it on their phone with no account, fills the blanks you left empty, and signs with a finger or declines with a reason; on a computer the same link opens the app with the document (thumbnails, ask box, +, edits) and *Sign and return* as the main button, which opens *Your signature* on *Draw*, puts it at their site and sends the document back with their changes. The status shows on the file card, which Files keeps up to date every 20 seconds while it is on screen, and the signed copy comes back to the browser you sent it from without opening the file, with a signing record page that carries a non-qualified RFC 3161 timestamp of the signed document (or says it has none if the time authority did not answer). The *Phone* tab in the signature window shows a QR code to draw your own signature on your phone. The ask box can open *Send* and copy the link again (`send`, `remind`), but never uploads anything until you press.
5. **Ask box.** "Say what you need" in plain words. The web app sends it through `/api/ask` to the planner (the local Ollama model without a key, or Claude Haiku 5.5 with the server key or your own; see [Choose the AI model](#choose-the-ai-model)) with the text of the whole document, page by page under "[Página N]" headings with the current page marked (the same headings the API writes), and your saved details masked. It shows each step as it runs, and *Undo* (or Cmd/Ctrl+Z) undoes the steps one by one. When a request leaves two or more steps, the finished step bar shows *Undo all*, which undoes the whole request; it stays 8 seconds (longer while the pointer is over it) and goes away when pressed or when you send another request. If something else was done on top of the request, *Undo all* undoes nothing. An answer about the document shows, under it in small grey text, the sentence it comes from and "pág. N"; the API has checked that the sentence is in the document, and tapping it scrolls to that page. A sentence from the state of the send that the app adds after the pages (who it went to, whether they signed) shows "Estado del envío" instead, with no page. After several steps, the box says in one line what it did, and the finished step bar lists each step with a ✓ ("Rellenar los huecos", "Firmar", "Poner la fecha"). If you close a window a step opened, such as your details for filling, that step shows as cancelled without a ✓ ("Rellenar los huecos · cancelado"), the request stops there and the step neither counts for *Undo all* nor marks the PDF. Plain common orders, alone or chained and with or without accents, are planned by rules in the API without calling the model: fill it, sign it, remove my signature, the date, the initials or everything I added, add the date, tick a box, initials on every page, download as PDF, as images or just this page, undo, redo, add or open another document, send it to someone to sign, and delete, rotate (left or right) or move pages, by number, list, range, "the last one" or all; so are two fixed questions, how many pages it has and what the box can do. Anything with a negation, a condition, another question or a step the rules don't know goes to the model, and so does translating. Those planned by rules cost $0 and don't count toward the 50, so they keep working after the limit or while the AI is paused; their steps carry a "Rules" tag instead of "IA" and leave no AI mark in the PDF. Each request also says whether this browser has a saved signature, as a yes or no and never the signature itself; without one, "sign it" opens the signature window. It also sends what you added to the pages (type, page and an id, never the text of a text), so "quita mi firma", "borra la fecha", "quita todo lo que he puesto" or "quita eso" remove it (`remove_items`) the same way as Delete, and one Undo brings it back; if nothing of that kind was added, the box says so. Every other answer from a model and every step bar carry an "IA" tag that names the model that answered; a blocked request ("Solo puedo ayudarte con este documento", the same text in the API and the web) and the app's own messages carry none: Claude Haiku 5.5, Chrome's AI, or "local model" for the Ollama model. When Chrome has its built-in AI, questions and summaries are answered on the device and the document is translated there, without sending it; actions, and whatever the browser cannot do, go to `/api/ask`. A translation is a reading copy and leaves the document unchanged, shown page by page ("Página 1", "Página 2"…) with no page marks or placeholders: Chrome's Translator and Language Detector make it on the device, and without them the API makes it with the planner model. Only requests that reach the AI model count toward the daily limits. After the 50 daily requests, the box keeps answering questions, up to 20 more a day (`ASK_QUESTION_LIMIT`); only actions the model plans stay limited.
6. **Firma digital.** Sign with an FNMT .p12/.pfx certificate in the browser, without AutoFirma, from the *Certificate* tab of the signature window, the **+** button or the ask box ("fírmalo con mi certificado": with a saved certificate, only a password field at your signature spot, and typing it and pressing Enter is your confirmation). The signature is PAdES and covers the visible stamp, drawn like AutoFirma's default visible signature: "Firmado por {holder} el día {dd/MM/yyyy} con un certificado emitido por {issuer}" in black Courier inside a thin rectangle. The stamp goes at your signature spot, or with no spot where the document has room (from the last page back, under its last line), and its rectangle touches no text on the page: it moves or shrinks, never below 6 pt Courier, and when no page has room it asks for a click and fits there. The signature carries a free RFC 3161 timestamp from DigiCert's public timestamping authority, requested through `/api/timestamp` with only a SHA-256 hash of the signature; the timestamp is not qualified under eIDAS. If the timestamp fails, the document is signed without it and a notice says so. Before signing, `/api/cert-status` checks with the issuer's OCSP (or CRL) that the certificate is not revoked, sending only the public certificates: a revoked certificate does not sign ("Este certificado está revocado (sustituido el 05/06/2026). Pide uno nuevo a la FNMT."), and if the check fails or takes more than about 4 s, it signs and the notice says it could not check. The signed PDF is saved with the file in this browser, so it is still there after a reload, and signing again leaves a single stamp. The certificate is saved in this browser after the first signature; the password never is. Where the browser has passkeys with the WebAuthn PRF extension (Chrome and Safari on a Mac), *Remember with Touch ID* keeps the private key encrypted with a key derived from a passkey, and later signatures are one *Sign with Touch ID* button; *Use password* stays as the fallback. Editing a signed document warns that the signature is no longer valid, and *Forget* in *Your details* deletes the saved certificate.

## Tech

- Vite and plain JavaScript:
  - `web/src/pdf/` opens real PDFs: pdf.js reads and draws pages and thumbnails, `@cantoo/pdf-lib` (a pdf-lib fork that also opens password-protected PDFs) writes them with the filled fields and the added items drawn on the pages, and fflate zips PNG downloads. PDFs open in Chrome and Edge 120+, Safari 16.4+ and Firefox ESR 115 and 128: `compat.js` runs before pdf.js in the page and in the pdf.js worker and adds the JavaScript methods pdf.js uses that the browser lacks, never over a native one. A page that fails to draw shows a notice in its place and the error goes to Sentry;
  - `web/src/files/` keeps open files, their originals, their status (what was added, the step and the signature) and the PDF signed with a certificate in the browser's IndexedDB, so they reopen as you left them;
  - `web/src/fill/` finds the blanks, fills them with *Your details* (kept in the browser's localStorage) and edits text; the rest of the app imports only `fill/index.js`;
  - `web/src/sign/` finds signature spots, keeps your signature, initials and stamp in the browser's localStorage, and turns added items into what `web/src/pdf/` draws;
  - `web/src/ocr/` turns photos into PDF pages (a .heic the browser can't decode goes through heic-to, libheif in WebAssembly under LGPL-3.0, loaded only when needed) and reads the text of scans and photos with tesseract.js in the browser, with its worker and language data served from the site's own `/ocr/` path; only `web/src/pdf/` imports it;
  - `web/src/motion/` animates the interface (subtle motion, off when the browser asks for reduced motion);
  - `web/src/send/` sends a document for signature (the *Send* window, the status of each send, the *Phone* tab with its QR code) and draws the signer's screen at `/firmar/`; only `prototype/app.js` imports it, and the signing token travels in the link's `#` fragment and the `X-Sign-Token` header;
  - `web/src/download/` shows the download window (format, pages and range, resolution, compression levels with their sizes and close-up, the PDF options and the split) and the "Downloaded" notice with Open; `web/src/pdf/export.js` applies the options (page numbers, watermark, OCR text layer, compression level, password or lock, split, images, text formats), `web/src/pdf/text-formats.js` writes Text, Markdown, HTML, Word, Excel and EPUB, `web/src/pdf/slides.js` PowerPoint, `web/src/pdf/compress.js` redraws the images and `web/src/pdf/lock.js` locks the PDF;
  - `web/src/certificate/` reads the .p12/.pfx file with node-forge, signs the PDF in the browser (PAdES-B-T, `ETSI.CAdES.detached` subfilter with `signing-certificate-v2` and an RFC 3161 `signature-time-stamp` attribute) with @signpdf, asks `/api/timestamp` for the timestamp through `timestamp-client.js`, asks `/api/cert-status` whether the certificate is revoked through `cert-status-client.js` (the rule, with its per-session cache, is `revocation.js`), and keeps the certificate file in the browser's IndexedDB, without the password; with *Remember with Touch ID*, `passkey.js` creates a WebAuthn passkey with the PRF extension and `key-wrap.js` encrypts the private key with AES-GCM under an HKDF key from the PRF output, so only the ciphertext, the IV, the credential id and the public chain are stored; the `buffer` package provides `Buffer` for @signpdf. The rest of the app imports only `certificate/index.js` and `certificate/strings.js`.
- Chrome's built-in AI (Prompt API, Summarizer, Translator and Language Detector) answers questions and summaries and translates the document in the browser, each API only when its `availability()` says `available`; any other case goes to `/api/ask`.
- The web app is a static site on Netlify.
- A Python API (FastAPI in Docker, on Render's free plan in Frankfurt):
  - `/api/ask` plans the steps with an AI model behind three guardrails: the free local model (Ollama) by default, or Claude Haiku 5.5 with your own Anthropic key (see [Choose the AI model](#choose-the-ai-model)), and returns the id of its Langfuse trace;
  - `POST /api/feedback` stores a 👍 or 👎 on that trace;
  - `/api/guard` checks each request with rules first and sends doubtful ones to a local model (Ollama in `docker compose`; rules only on the free host);
  - `/api/sign-requests` stores, encrypted, the documents sent for signature and the phone signatures, and serves them to the signer and back to the sender, with the token in the `X-Sign-Token` header (in memory without `DATABASE_URL`; in Render's free Postgres in production, where a missing `DATABASE_URL` makes it answer 503 `not_configured`). When the signer signs, it timestamps the SHA-256 hash of the signed document with the `TIMESTAMP_URL` authority, without using the `/api/timestamp` daily quota. Expired sends are deleted on startup, on every use and, at most once an hour, after a `/healthz` call;
  - `/api/convert` turns Word, Pages, OpenDocument, RTF, text, Excel, Numbers, CSV, PowerPoint and Keynote files into PDF through Gotenberg: up to 20 MB each, and 20 a day per person and 20 per IP (`CONVERT_LIMIT_PER_IP` raises the IP limit), kept in memory only and never stored;
  - `/api/cert-status` takes the signer's certificate and, if the .p12 has it, its issuer's (public DER in base64, about 16 KB at most, never the private key) and answers `good`, `revoked` (with `revokedAt` and `reason`) or `unknown`, with `notAfter`. It asks only the http(s) OCSP URL in the certificate's AIA, or its CRL distribution point when there is no OCSP, with a 5 s timeout and never a private address, and logs only the issuer CN and the status: 50 a day per person and 50 per IP;
  - `/api/timestamp` takes the SHA-256 hash of a certificate signature, never the document, and returns an RFC 3161 token from DigiCert's free public authority (`TIMESTAMP_URL`): 50 a day per person and 50 per IP;
  - `DELETE /api/me` deletes the sends and phone signatures of the browser's anonymous id (ask-box traces don't carry it, so it doesn't call Langfuse); `/healthz`, `/healthz/details` (whether the database answers and the converter and the AI are set up, with no secrets; `scripts/prod_check.py` reads it) and `/metrics` (Prometheus; with `METRICS_TOKEN` set it asks for `Authorization: Bearer <token>`).
- The daily limits and the month's AI spend live in the same Postgres as the sends (`api/counters/`, with the id and the IP stored as an HMAC), so they survive restarts; without `DATABASE_URL` they live in memory.
- Gotenberg, the converter behind `/api/convert`, is a free web service on Render (Frankfurt) in the same Blueprint and workspace as the API, with basic authentication. It sleeps when nobody converts, so the first conversion after a pause takes up to a minute.
- `docker compose up` starts the web app, the API, Ollama and Gotenberg.

## AI ops and compliance

Every ask-box request is traced in Langfuse with its cost and latency, and passes three guardrails: PII masking (identifiers, addresses and the names of people and places, with the values put back in the answer after the trace is saved; detection can miss some, and clauses and amounts reach the AI), a topic and injection guard (rules that read the request without accents, case or separators and catch reworded injection, role-play and requests for other people's data before the topic check, then, in `docker compose`, a local model for doubtful requests; in production, rules only), and validation of the AI's actions. That validation also checks every quote: an answer about the content carries one or two verbatim quotes with their page, the API looks for each one in the masked document text, and an answer whose quote isn't there, or a content question answered without one, becomes "No lo encuentro en el documento" and is logged as a guardrail event. Questions that don't need the content (page count, what the box can do), requests for actions and fixed answers keep the topic check alone. `python evals/run.py` scores it against a 45-case dataset, where the 7 questions must cite the document: with prompt `v5` and the rules route, Claude Haiku 5.5 solves 45, 44 and 45 of 45 in the three final runs (median 45, worst 44, lim-22 once); with the certificate rule of #121 it solved 44, 44, 45 and 44 (median and worst 44), and 51.1% of requests don't call the model; those planned by the rules route cost $0. With the wider rules route of #151, 64.4% of requests don't call the model (17 of the 45 cases go through the rules, 12 are blocked), still 45 of 45, and the mean cost over all requests drops from $0.0000661 to $0.0000571 in one run before and one after ([model card](docs/model-card.md#ruta-de-reglas-ampliada-151)). Prompt `v6` (#169) adds what you added to the pages and `remove_items`: 45 of 45 on the tuning set, and on [`evals/realistic.jsonl`](evals/realistic.jsonl), 235 requests written the way people in Spain type them (`python evals/run.py --realistic`), it goes from 180 to 224 (76.6% to 95.3%; removing what you added, from 3 to 30 of 30), with 53 of 57 run end to end in the app passing ([model card](docs/model-card.md#quitar-lo-añadido-y-peticiones-realistas-169)). Prompt `v7` (#182) asks before changing a saved detail ("¿Cambiar tu DNI a 4471?" with Cancelar and Cambiar, and the API drops a detail change the request doesn't name), keeps the signer's name as written, goes on with the next steps after the signature window and asks back on vague requests: 229 of the same 235 (97.4%, from 222 in a new `v6` run), 238 of 245 with ten new cases, 45 of 45 on the tuning set, and 16 of 16 end to end ([model card](docs/model-card.md#confirmar-los-cambios-de-datos-y-los-fallos-realistas-que-quedaban-182)). The quotes make each Haiku call 10.8% to 12.3% dearer than with `v4` ($0.000124 to $0.000125 on the same 22 cases; $0.000061 as the mean over all requests). The document now has its own cache breakpoint after the tools and system prompt, so follow-up requests on the same document within 5 minutes read it from cache, and a request that sends `pages` gets only the current page, the first and the pages that match it; since #129 the web app sends every page with its number and the current page, so the API chooses. On the merged code a Haiku call costs $0.000092 in the median final run, 27% less than `v5` before and below `v4`; the mean over all requests drops from $0.000061 to $0.000045. In a scripted session of four questions about a 10-page lease, each follow-up reads the document from cache and costs 66% to 74% less, and the four cost 48% less. With the document cache of #123 on top, the three final runs solved 43, 44 and 43 of 45 (lim-22 every time). #129 took that sentence out of `v5` (clear certificate orders go through the rules route, and Haiku picks the certificate window from the list of `ask_user`) and lets the output topic check read an answer's quotes; its three final runs solve 45, 44 and 45 (median 45, worst 44: lim-22 once), with a Haiku call at $0.000096 and a mean of $0.000047 over all requests in the median run ([model card](docs/model-card.md#sin-la-frase-del-certificado-y-con-páginas-desde-la-web-129)). `v4` solved 45 of 45 in each of its final runs before quotes, and `v3` 39 of the 42 cases it had then. On [`evals/holdout.jsonl`](evals/holdout.jsonl), 20 new cases never used for tuning and frozen before their single run, `v4` solves 16 of 20 (normal 8/9, edge 3/4, adversarial 5/7), every request calls the model and the mean cost is $0.00019 ([model card](docs/model-card.md#examen-reservado)); `v5` has not run on it. On [`evals/holdout2.jsonl`](evals/holdout2.jsonl), 20 more cases written blind for the final version and frozen in [eabdd73](https://github.com/meghanmartin995/clipito-lite/commit/eabdd739a9ab09404248785e5fa4e6ccfca28b5f) before their single run, `v5` solves 16 of 20 (normal 8/9, edge 3/4, adversarial 5/7) for $0.002789 in total ([model card](docs/model-card.md#segundo-examen-reservado)). Answers carry an "IA" tag (AI Act art. 50) that names the model that answered, with 👍 and 👎 icons next to it; each click is stored in Langfuse as the `user_feedback` score of that request's trace, and the average of `user_feedback` is the 👍 rate (see [docs/model-card.md](docs/model-card.md)). Langfuse deletes traces after 30 days, so a weekly Action ([`langfuse-export.yml`](.github/workflows/langfuse-export.yml)) saves their metadata (no request text, no person ids) for 23 days; see [docs/operations.md](docs/operations.md#exportación-semanal-de-langfuse). The [load test](docs/load-test.md) runs twice. With a simulated model, which measures the API without the AI, 10 users for 60 seconds: 12,680 requests, no errors, p95 of 72.5 ms. With real Claude Haiku, prompt `v3` and a $0.50 spend cap, 5 users for 60 seconds: 542 requests, no errors, no Anthropic 429s, p95 of 0.95 s and $0.06 in total ($0.00011 per request). A probe of the Render API (2026-12-15): warm, `/healthz` takes 0.1 s and an ask 1.1 to 1.4 s; the first ask of a process takes 4.9 s. The cold start could not be measured: the API was awake in all three tries. [docs/ai-usage.md](docs/ai-usage.md) splits the traces by origin (demo, evals, load tests, local). From 9 to 15 December 2026 there were 1,993 requests costing $0.2571, and at most 45 of them (2%) came from the demo. Details in the [PRD](PRD.md#ai-ops-and-compliance-module-8).

Compliance documents (in Spanish):

- [AI Act classification](docs/ai-act.md)
- [DPIA](docs/dpia.md)
- [Model card](docs/model-card.md)
- [Data card](docs/data-card.md)
- [System card](docs/system-card.md), with the end-to-end diagram
- [Threat model](docs/security.md), against the OWASP Top 10 for LLMs
- [Risk management](docs/risk-management.md): what can go wrong in the ask box, how likely and how bad, what stops it and when it is reviewed
- [Incident response](docs/incident-response.md): serious AI incidents and personal data breaches, with deadlines
- [Digital signature validation](docs/validacion-firma.md): what every CI run checks with pyHanko, and the manual Acrobat and VALIDe steps with a real certificate
- [Third-party notices](THIRD_PARTY_NOTICES.md): licences of what is distributed (English)
- [AI usage report](docs/ai-usage.md): real requests, tokens, cost and latency from Langfuse, regenerated by hand with `python scripts/ai_usage_report.py` or the manual `ai-usage` Action

Your details and files stay in the browser, and *Forget* in *Your details* deletes both. The files section on the start screen shows up once there are files. A file is uploaded only when you send it for signature (encrypted, and deleted 7 days after it's signed or declined, or 30 days after sending if nobody answers), or once to turn a Word or other document into a PDF (never stored).

## Run locally

Everything with Docker Compose (web app, API, Ollama and Gotenberg), from the repository root:

```sh
cp .env.example .env
docker compose up
```

The web app runs at `http://localhost:5173` and the API at `http://localhost:8000/healthz`. The first start downloads the Ollama model and takes longer. `.env.example` sets `API_DOCS=true`, so the API serves its interactive docs at `http://localhost:8000/docs` (also `/redoc` and `/openapi.json`); without it, as in production, those routes do not exist.

### Routes: landing, app and legal pages

The web serves seven pages, built by Vite as seven entries:

| Route | Page | Source |
| --- | --- | --- |
| `/` | Landing | `web/index.html` and `web/landing/` |
| `/app/` | App | `web/app/index.html` |
| `/firmar/#<token>` | Signer screen, opened from a signing link | `web/firmar/index.html` |
| `/legal` | Legal notice | `web/legal.html` |
| `/privacidad` | Privacy policy | `web/privacidad.html` |
| `/cookies` | Cookies and browser storage | `web/cookies.html` |
| `/condiciones` | Terms of use | `web/condiciones.html` |

The routes are the same with `npm run dev` and `docker compose up` (`http://localhost:5173/` and `http://localhost:5173/app/`) and on Netlify, where `netlify.toml` redirects `/app` to `/app/` and serves `/app/index.html` for any path under `/app/`, and redirects `/firmar` to `/firmar/`. The token in a signing link goes after `#`, so it never reaches Netlify. The legal pages have a simple header (logo and language switch) and a one-row footer with the legal, AI policy and code links of the landing's footer, and they share `landing.css` and `landing.js` with the landing; Netlify serves each one from its `.html` file with no rule of its own. Add `?lang=en` to any route for English.

The API reads its settings from `.env`; `.env.example` lists each one with its default:

- Ask box: `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` for Claude (optional, see below), `OLLAMA_URL` for the local model (not set on Render, where the topic guard uses only rules), `PROMPT_VERSION` for the prompt version, `ASK_LIMIT_PER_CLIENT`, `ASK_LIMIT_PER_IP`, `ASK_LIMIT_APP`, `ASK_OWN_KEY_LIMIT` and `ASK_QUESTION_LIMIT` for the daily limits, and `ASK_MONTHLY_BUDGET_USD` for the monthly spend cap of the server key (default 10). `ASK_MODEL=fake` switches to the simulated model of the [load test](docs/load-test.md) and is never set in production.
- Traces and errors: `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_HOST` for Langfuse, and `SENTRY_DSN` for Sentry (all optional).
- Converter: `GOTENBERG_URL`, `GOTENBERG_USERNAME` and `GOTENBERG_PASSWORD`, which `docker compose` sets for the local Gotenberg, and `CONVERT_LIMIT_PER_IP` for the daily conversions per IP (default 20).
- Sending for signature: `DATABASE_URL`, `SIGN_STORE_KEY` and `SIGN_LIMIT_PER_CLIENT` (optional locally: without `DATABASE_URL` the sends and the daily counters live in the API's memory; with it, in Postgres, the sends encrypted with a key derived from `SIGN_STORE_KEY` and the counters keyed by an HMAC derived from it), and `TIMESTAMP_URL` for the RFC 3161 authority (default DigiCert's).
- The API itself: `ALLOWED_ORIGINS` for the origins allowed to call it, `APP_ENV=production` to run it as in production (Render sets `RENDER` instead), `API_DOCS=true` to serve `/docs`, and `METRICS_TOKEN` to protect `/metrics`.

The web app reads `VITE_API_URL` and `VITE_SENTRY_DSN`, and `evals/run.py` reads `EVAL_API_URL`.

### Choose the AI model

The ask box works out of the box with no key and no cost: without `ANTHROPIC_API_KEY`, `/api/ask` uses the local Ollama model (`qwen2.5:1.5b`) that `docker compose` downloads. It is free but small and makes more mistakes; it has not been scored on the 45 eval cases, where Claude Haiku 5.5 solves 45 in the median of three runs. If it gives no quote, its answers about the content become "No lo encuentro en el documento".

For better answers, bring your own Anthropic key, on the server or from the browser.

On the server:

1. Create a key at [platform.claude.com](https://platform.claude.com) and add some credit.
2. Put it in `.env`: `ANTHROPIC_API_KEY=sk-ant-...`. Never commit `.env`.
3. Restart the API (`docker compose up`). The ask box now uses Claude Haiku 5.5 (`ANTHROPIC_MODEL`, default `claude-haiku-5-5`), the cheapest Claude model: $0.10 per million tokens in and $0.50 out, under $0.001 per request.

The daily limits (`ASK_LIMIT_PER_CLIENT`, `ASK_LIMIT_PER_IP`, `ASK_LIMIT_APP`: 50, 50 and 500) cap what your key can spend; only requests that reach the model count. 50 a day per person is the limit of the hosted demo, so the app can be shown and tried; in a real product more use would come from a subscription (Clipito Plus) or from the person's own Anthropic key. The hosted demo declares `ASK_LIMIT_PER_CLIENT` as 50 and sets `ASK_LIMIT_PER_IP` to 300 in `render.yaml`, so a class on one Wi-Fi, which shares one IP, can use it; the per-person limit, the app limit and the monthly budget stay the same. After the 50 requests, a person and an IP get up to 20 more questions a day (`ASK_QUESTION_LIMIT`), within the app limit.

From the browser: the key button in the ask box (*Your Anthropic key*) saves your key in that browser only, and you remove it from the same panel. Each request sends it to the API in the `X-Api-Key` header; the API uses it for that request with the same `ANTHROPIC_MODEL` and never stores it. These requests don't spend the server key or count toward the app limits above. They have their own daily limit per person and per IP, `ASK_OWN_KEY_LIMIT` (default 100). A key Anthropic rejects answers 401, and the ask box says Anthropic does not accept the key. How the key is protected: `docs/security.md`.

The web app on its own, and its tests:

```sh
cd web
npm install
npm run dev
npm test
npm run deps
```

`npm run deps` checks the web app's module boundaries with dependency-cruiser. It needs Node 24, the version in `web/Dockerfile`; dependency-cruiser does not support Node 25.

`npm test` skips the check that opens a PDF in real browsers against the production build and its CSP. To run it, build first, point `CHROMIUM_PATH` at a Chromium 143 executable (a browser without the new methods, so the polyfills are exercised in the page and the worker) and install Playwright's WebKit (`npx playwright-core install webkit`):

```sh
npm run build
PDF_BROWSERS=1 CHROMIUM_PATH=/path/to/chromium-143 npx vitest run src/pdf/render.browser.test.js
```

The API on its own, its tests, the linter (`ruff`) and the layer check (`lint-imports`), from the repository root (the code is imported as the `api` package):

```sh
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r api/requirements-dev.txt
python -m pytest api
ruff check api evals
lint-imports
uvicorn api.main:app --reload --port 8000
```

The evaluation tests, from the repository root in the same environment (`evals/run.py` imports from `api/`):

```sh
pip install -r evals/requirements.txt
python -m pytest evals
```

How to run `evals/run.py` and the full evaluation run: [evals/README.md](evals/README.md) (in Spanish).

The end-to-end tests, with Playwright in Chromium, Firefox, WebKit, an Android phone and an iPhone (WebKit). The iPhone runs only phone signing, filling a phone photo of a paper form, the document header during a request and a timed open, fill and sign run that must take under 60 seconds. They build `web/`, serve it with `vite preview` on port 4173 (`E2E_PORT` changes it) and fake the API with `page.route`, so they need neither the API nor Ollama. The accessibility checks (axe) run in Chromium only. Run `npm install` in `web/` first, then:

```sh
cd e2e
npm ci
npx playwright install --with-deps
npx playwright test
```

The simulated load test needs only the API with the simulated model (`ASK_MODEL=fake`), from the repository root; the steps and the results, and those of the real-model run and the probe of the deployed API, are in [docs/load-test.md](docs/load-test.md):

```sh
docker compose -f loadtest/compose.yml up --build
pip install -r loadtest/requirements.txt
python loadtest/run.py --output loadtest/results/AAAA-MM-DD.json
```

`prototype.html` stays in the repository as the design reference: open it in a browser to click through it.

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every pull request and on every push to `staging` and `main`. It has four jobs:

- `web`: `npm test`, `npm run deps` and the build.
- `api`: `ruff check api evals scripts loadtest`, `lint-imports`, `python -m pytest api`, `python -m pytest evals`, `python -m pytest scripts` and `python -m pytest loadtest`.
- `e2e`: the Playwright tests; when they fail, it uploads the report. It keeps the browsers in the GitHub cache, keyed by `e2e/package-lock.json`, and downloads them only when the Playwright version changes.
- `docker`: `docker compose build web api`, the web and API images as `docker compose up` builds them, without pushing them. It is not a required check.

A pull request passes CI before it is merged. [Dependabot](.github/dependabot.yml) opens weekly update pull requests against `staging` for npm, pip and GitHub Actions.

## Deploy

Both parts run on free plans. No key lives in the repository: secrets go into each platform's environment variables. The first setup is below; production deploys, rollback, alerts, security headers and the monitor are in [docs/operations.md](docs/operations.md).

**API, converter and database on Render** (two free web services and a free Postgres in Frankfurt, in one free workspace; each sleeps after 15 minutes without traffic, and the monitor in [`.github/workflows/monitor.yml`](.github/workflows/monitor.yml) calls the API's `/healthz` every 5 minutes except from 03:00 to 04:59 UTC to keep only the API awake 22 hours a day; scheduled workflows run only from `main`):

1. In Render, choose **New > Blueprint**, connect this GitHub repository and pick the `staging` branch, so the demo does not wait for the `staging` → `main` merge. Render reads [`render.yaml`](render.yaml) and creates three resources: the API, `clipito-lite-api`, built from `api/Dockerfile` and redeployed on every push to `staging`; the converter, `clipito-lite-gotenberg`, from the pinned Gotenberg image; and the free Postgres `clipito-lite-db` (Frankfurt) where sends for signature are kept. The Blueprint gives the API `DATABASE_URL` from that database, plus `SIGN_STORE_KEY` and `METRICS_TOKEN`, which Render generates. Nobody types any of them.
2. Render asks for the values the blueprint declares with `sync: false`: `ANTHROPIC_API_KEY` (the demo owner's key, so the demo uses Claude Haiku 5.5; Render has no Ollama, so without a key `/api/ask` answers 502), `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_HOST`, `SENTRY_DSN` (may stay empty) and `ALLOWED_ORIGINS`, the comma-separated origins allowed to call the API (the `*.netlify.app` URL and `https://lite.clipito.app`). Do not set `OLLAMA_URL`: in production the topic filter uses rules only. `TIMESTAMP_URL` is optional; without it, the API uses DigiCert's public timestamping authority. The converter asks for nothing: `render.yaml` sets the API's `GOTENBERG_URL` and `GOTENBERG_USERNAME`, and Render generates the converter's password and copies it into the API's `GOTENBERG_PASSWORD`.
3. Check it: `curl https://<service>.onrender.com/healthz` returns `{"status":"ok"}`.
4. Check the converter without its password, as in "Conversor en Render" in [docs/operations.md](docs/operations.md#conversor-en-render), which also covers the case where Render adds a suffix to its name.
5. The sends for signature are kept in the free Postgres `clipito-lite-db`, which Render expires 30 days after it is created; how to recreate it is in "Base de los envíos" in [docs/operations.md](docs/operations.md#base-de-los-envíos).

**Web app on Netlify:**

1. In Netlify, choose **Add new site > Import an existing project** and pick this repository. Netlify reads [`netlify.toml`](netlify.toml): it builds `web/` with Vite and publishes `web/dist`.
2. In **Site configuration > Environment variables**, set `VITE_API_URL` to the Render URL (and `VITE_SENTRY_DSN` if used). Vite bakes them in at build time, so redeploy after changing them.
3. In **Domain management**, add `lite.clipito.app` and point a `CNAME` record at the Netlify site. Until then, the `*.netlify.app` URL works.

A manual preview from the terminal, with the [Netlify CLI](https://docs.netlify.com/cli/get-started/):

```sh
cd web && npm run build && cd ..
npx netlify-cli deploy --dir web/dist
```

## How we work

The project uses the [delivery workflow](https://github.com/venturars/delivery-workflow) in team mode. Each issue gets its own branch and a pull request against `staging`. The issues in one round of the [build plan](docs/build-plan.md) run in parallel, each in its own worktree. Claude merges into `staging` with a merge commit once the tests pass, and a person merges `staging` into `main`. See [AGENTS.md](AGENTS.md).

## Licencia

El código de este repositorio (la app, la landing, el prototipo y los documentos) es software libre bajo la [licencia MIT](LICENSE). Las contribuciones llegan con pull requests a `staging`; cómo, en [CONTRIBUTING.md](CONTRIBUTING.md). La conducta de la comunidad sigue el [código de conducta](CODE_OF_CONDUCT.md).

La licencia MIT cubre el código. El nombre Clipito y sus logotipos son de la autora y no se licencian con él.

Las licencias del software y de los datos de terceros que se distribuyen (entre ellos heic-to, bajo LGPL-3.0) están en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Se genera con `python scripts/third_party_notices.py`.

## Costs

Free for users. The ask box has a hard $10 budget: prepaid API credit with auto-reload off and 500 requests per app each day, which is what caps the spend; per person it is 50 a day (the demo's limit; a real product would use a subscription, Clipito Plus, or the person's own Anthropic key) and 300 per IP on the hosted demo; orders planned by the rules route don't count. The web app runs on Netlify's free plan at a subdomain of clipito.app; the API and the Gotenberg converter on Render's free plan, as two web services in one free workspace that share its 750 free hours a month: the monitor keeps the API awake 22 hours a day, up to about 687 hours in a 31-day month, which leaves about 63 for the converter. Keeping the API awake 24/7 needs a paid Render instance, $7 a month on render.com/pricing (checked on 15 Dec 2026); that is the author's decision. The sent documents and the counters live in Render's free Postgres, which expires 30 days after it is created (this one on 14 Jan 2027, with a GitHub issue a week before) and is recreated by syncing the Blueprint. Langfuse and Sentry run on their free plans too. The $10 of AI credit is the only cost.
