# TaxSense

Compares the old and new Indian income tax regimes for **AY 2026-27 (FY 2025-26)** from a Form 16 or typed figures, points out deductions you may have missed, and prepares a summary to use when you file.

**Live site:** https://taxsenseindia.vercel.app

TaxSense is a calculator, not a filing service. It is not affiliated with the Income Tax Department and submits nothing for you. Its figures are estimates: check them against your own documents before you file.

## What it does

- **Regime comparison:** tax under both regimes side by side, including the standard deduction, the Section 87A rebate, surcharge and cess.
- **Form 16 reading:** a digital PDF is read in the browser. Photos, scans and layouts the browser cannot read go to Google Gemini, only if the user agrees.
- **Deductions:** 80C, 80D, HRA, NPS, home-loan interest and others, with limits applied.
- **Capital gains:** short-term and long-term gains from a Zerodha CSV, parsed in the browser.
- **AI copilot:** answers questions about the user's own figures, using Google Gemini.
- **Family profiles, PDF summary, and saved returns.**

## Privacy and security

- **Guests** need no account. Their figures stay in the browser tab's session storage and clear after 30 idle minutes or when the tab closes.
- **Signed-in users** (Google, optional) have their workspace saved in Postgres on Neon. Raw files and Form 16 text are never saved. They can delete their saved data or their whole account in Settings.
- **Sent to Google Gemini:** documents the user agrees to send, and copilot messages with the figures on screen, names and a short Form 16 extract. PAN numbers are removed from the copilot's messages and extract.
- Database rows are separated per user with row-level security, and the app's database login cannot bypass it.
- Sign-in, AI and saving are rate-limited. Logs and error reports leave out personal details.

The full policy is at [/privacy](https://taxsenseindia.vercel.app/privacy).

## Built with

React 19, TypeScript, Vite 6, Tailwind CSS 4, Zustand, Motion and GSAP. API functions on Vercel (`api/`), with an Express server (`server.ts`) for local use. Neon Postgres, Upstash Redis, Google Gemini, pdf.js, jsPDF.

| Folder | Contents |
|---|---|
| `src/` | The app: screens, tax calculation (`src/lib`, `src/utils`), Form 16 and broker file readers |
| `api/` | API endpoints: sign-in, workspace, AI, health |
| `services/` | Server code shared by the endpoints: sessions, rate limits, AI prompts, logging |
| `db/` | Database migrations |
| `e2e/`, `tests/`, `evals/` | Browser tests, database tests, AI accuracy checks |
| `docs/` | Operations runbook and engineering notes |

## Run it locally

Needs Node.js 22 or newer.

```bash
git clone https://github.com/reshmanth-sai/TaxSense.git
cd TaxSense
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:3000
```

`.env.example` explains every setting. The regime calculator works in the browser alone. Guest sessions need `SESSION_SECRET` and the two Upstash values, the AI features also need `GEMINI_API_KEY`, and sign-in also needs the Google client ID and a Postgres database.

> `npm run db:migrate` changes whichever database `DATABASE_URL` points to and does not ask first. Never point it at a live database by accident.

## Checks

| Command | What it does |
|---|---|
| `npm run lint` | Type check |
| `npm test` | Unit tests |
| `npx playwright test` | Browser tests in Chrome, Safari's engine, iPhone and Android sizes (first run `npx playwright install chromium webkit`) |
| `npm run verify` | Type check, production build and style check |
| `npm run smoke -- <address>` | Quick check of a deployed site after a release |

Backups, rollback, incidents and AI accuracy checks are in the [operations runbook](docs/engineering/OPERATIONS_RUNBOOK.md).

## License

No license has been granted. The code is public to read, but all rights are reserved.
