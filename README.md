# Clipito Lite

A free, open-source web app that fills, signs and sends PDFs in one flow, for anyone in Spain: people doing their own paperwork, and freelancers and small businesses sending documents to clients.

You drop in a PDF, a Word file or a photo, and the main button does the next step: **Fill for me → Sign for me → Send → Download**. Whoever needs to sign does it from a link on their phone, with no account.

- Prototype: https://claude.ai/artifact/DGozPrPRKAMXXNaRfy65Hb (in Spanish; add `?lang=en` to see it in English). Main flows: [docs/use-cases.md](docs/use-cases.md)
- Product requirements: [PRD.md](PRD.md) · [en español](PRD.es.md)
- Live app (coming): https://lite.clipito.app
- Landing page: [landing.html](landing.html)
- Build plan: [docs/build-plan.md](docs/build-plan.md)

Final project of the AI Engineering bootcamp (Modules 7 and 8).

## Features

In build order. The [PRD](PRD.md) lists what each one must do now and what waits.

1. **Open, edit pages, download.** Open a PDF, a Word or other document, or a photo, and sign it like any PDF. Reorder, rotate and delete pages, add more files, and download as PDF or images.
2. **Sign and add.** *Sign for me* finds the signature spots. The **+** button adds a signature, initials, a company stamp, text, a date or a checkmark.
3. **Fill and edit.** *Fill for me* asks once for your details (name, DNI/NIE, address, email, phone, IBAN), keeps them in this browser and fills the blanks, even on a scan or a phone photo. Click any text to edit it.
4. **Send for signature by link.** Copy the link and send it on WhatsApp, by email or anywhere. The signer signs with a finger on their phone, with no account. *Sign with your phone* uses the same link.
5. **Ask box.** "Say what you need" in plain words, handled by Claude Haiku 5.5, with undo on every action. Questions and translations run on the device in Chrome, for free.
6. **Firma digital.** Sign with an FNMT .p12/.pfx certificate in the browser, without AutoFirma.

## Tech

- Vite and plain JavaScript, with pdf.js and pdf-lib.
- node-forge and @signpdf for certificate signing in the browser.
- Tesseract.js reads scans and photos in the browser, so they can be filled.
- Chrome's built-in AI (Summarizer, Prompt, Translator) answers questions and translates on the device when available; Haiku covers the rest.
- The web app is a static site on Netlify.
- A Python API (FastAPI in Docker, on Render's free plan in Frankfurt):
  - `/api/ask` calls Claude Haiku 5.5, behind three guardrails;
  - `/api/guard` checks each request with rules first and sends doubtful ones to a local model (Ollama in `docker compose`; rules only on the free host);
  - `/api/sign-requests` stores files sent for signature;
  - `/api/convert` turns Word and other documents into PDF through Gotenberg, storing nothing;
  - `DELETE /api/me`, `/healthz` and `/metrics`.
- `docker compose up` starts the web app, the API, Ollama and Gotenberg.

## AI ops and compliance

Every ask-box request is traced in Langfuse with its cost and latency, and passes three guardrails: PII masking, a topic and injection guard (rules, then a local model for doubtful requests), and validation of the AI's actions. `python evals/run.py` scores it against a 30-case dataset. Answers carry an "IA" tag (AI Act art. 50). Details in the [PRD](PRD.md#ai-ops-and-compliance-module-8).

Compliance documents (in Spanish):

- [AI Act classification](docs/ai-act.md)
- [DPIA](docs/dpia.md)
- [Model card](docs/model-card.md)
- [Data card](docs/data-card.md)
- [System card](docs/system-card.md), with the end-to-end diagram
- [Threat model](docs/security.md), against the OWASP Top 10 for LLMs

Your details and files stay in the browser. A file is uploaded only when you send it for signature (deleted 30 days after signing), or once to turn a Word or other document into a PDF (never stored).

## Run locally

Setup commands are added with the first feature. For now, open `prototype.html` in a browser to click through the design.

## How we work

The project uses the [delivery workflow](https://github.com/venturars/delivery-workflow) in simple mode: one task at a time on `staging`, and a pull request from `staging` to `main` for each one. See [AGENTS.md](AGENTS.md).

## Open source

Everything in this repository is open source under the [MIT License](LICENSE): the app, the landing page, the prototype and the documents. Contributions are welcome through pull requests to `staging`.

## Costs

Free for users. The ask box has a hard $10 budget: prepaid API credit with auto-reload off, 10 requests per person and 500 per app each day. The web app runs on Netlify's free plan at a subdomain of clipito.app; the API on Render's free plan. Langfuse, Sentry and Supabase run on their free plans too. The $10 of AI credit is the only cost.
