# TaxSense

**India lets you pay income tax under two sets of rules. TaxSense works out both from your Form 16, so you can see which one costs less.**

[Try it live](https://taxsenseindia.vercel.app) · [Guide for taxpayers](docs/GUIDE.md) · [How it works](#line-1-salary) · [Run it yourself](#print-your-own)

<p align="center">
  <img src="docs/readme/receipt.svg" width="640" alt="A receipt for one example salary of ₹15,00,000, worked out twice. The old regime allows ₹1,50,000 under 80C and ₹25,000 under 80D, and the tax is ₹2,02,800. The new regime allows neither, and the tax is ₹97,500. Same person, ₹1,05,300 apart.">
</p>

Nobody typed those totals into the picture. [A script](scripts/readme-art.ts) runs the app's own tax engine and draws the receipt, and [a test](src/readmeArt.test.ts) fails if the picture and the engine ever disagree.

The rest of this page follows the receipt down, one line at a time.

## Line 1: Salary

The salary comes from a Form 16, the certificate an Indian employer gives each employee every year. The obvious approach is to send the PDF to an AI model. TaxSense tries not to.

1. **A digital PDF is read in the browser.** [pdf.js pulls out the text](src/utils/form16/pdfText.ts) and [fixed rules find the figures](src/utils/form16/parseForm16Text.ts). The file never leaves the device.
2. **A photo, a scan or an unusual layout needs Google Gemini.** The app asks first. If the answer is no, nothing is sent.
3. **The user checks every figure** before it is used.

<p align="center">
  <img src="docs/readme/walkthrough.webp" width="800" alt="Screens from the app: a sample Form 16 is uploaded, its salary and deductions are read, both regimes are compared, and adding ₹50,000 of NPS lowers the old regime's tax to ₹1,87,200.">
</p>

<p align="center"><i>Real screens, made-up person. The last step adds ₹50,000 of NPS: the old regime's tax falls to ₹1,87,200 and the new one does not move.</i></p>

## Lines 2 to 4: What comes off

This is where the two regimes part. The old one has many deductions, each with its own limit. The new one has lower rates and allows almost none of them.

The slab arithmetic is easy. The edges are not:

| Someone with | A simple calculator says | TaxSense says | Why |
|---|--:|--:|---|
| ₹12,75,000 salary | ₹0 | ₹0 | The 87A rebate cancels the tax |
| ₹12,85,000 salary | ₹63,960 | **₹10,400** | Marginal relief: earning ₹10,000 more cannot cost ₹63,960 |
| ₹10,00,000 salary and ₹2,00,000 of short-term share gains | ₹13,000 | **₹41,600** | The rebate does not cover tax on share gains |
| ₹60,75,000 salary | ₹14,35,200 | **₹15,78,720** | Surcharge starts above ₹50 lakh |

*New regime, AY 2026-27, cess included. The middle column is what this project's own engine said before those rules were added.*

The engine is [one file with no network calls](src/utils/taxCalculator.ts). Its sources, and the points still waiting for a check against the law itself, are written down in the [tax rules notes](docs/tax-rules/AY2026-27-research.md).

## The total

On this receipt, the new regime wins by ₹1,05,300. So when does the old one win?

<p align="center">
  <img src="docs/readme/tipping-point.svg" width="640" alt="Line chart for a ₹15,00,000 salary. The new regime's tax stays at ₹97,500. The old regime's tax falls as deductions grow and drops below the new one at about ₹5,44,000 of deductions.">
</p>

At this salary, it takes about **₹5,44,000** of deductions. This receipt has ₹1,75,000. The answer moves with every salary, which is why the app works it out instead of giving a rule of thumb.

## The back of the receipt: where the data went

```mermaid
flowchart LR
    F["Form 16 or typed figures"] --> B["Browser<br/>reads the PDF, works out the tax"]
    B -. "photo or scan, only after a yes" .-> A["API on Vercel<br/>session, origin and rate checks"]
    B -. "copilot question" .-> A
    B -. "only when signed in" .-> A
    A --> G["Google Gemini"]
    A --> D[("Neon Postgres<br/>row-level security")]
```

For a guest with a digital Form 16, tax figures stop at the browser. They cross a dotted line only when the user sends a photo, asks the copilot something or signs in.

| Decision | Reason |
|---|---|
| **Guests get no database row.** Figures stay in the tab and clear after 30 idle minutes. | A tax comparison should not need an account. |
| **The app cannot bypass row-level security.** It [refuses to run queries](services/db/neonClient.ts) if its database login could. | A forgotten `WHERE user_id` returns nothing instead of someone else's salary. [What this does not protect against](db/migrations/004_rls.sql) is written at the top of the migration. |
| **PAN numbers are removed** from copilot messages before they reach Gemini, and [masked before saving](services/maskPan.ts). | Nothing in the app calculates with a PAN. |
| **Rate limits on sign-in and AI fail closed.** | If Redis is down, those requests get an error, not a free pass. |
| **Raw files and Form 16 text are never saved.** | What is not stored cannot leak. |

## Checking the sums

| Command | What it checks |
|---|---|
| `npm test` | More than 450 unit tests, over 80 of them on the tax engine |
| `npx playwright test` | Whole journeys in Chrome, Safari's engine, and iPhone and Android sizes, including accessibility (first run `npx playwright install chromium webkit`) |
| `npm run eval:form16 -- --rules` | How accurately the browser reads made-up Form 16s |
| `npm run verify` | Type check, production build and style check |
| `npm run smoke -- <address>` | A deployed site, after a release |

Unit and browser tests run on every pull request. Database tests, including attempts to read another user's rows, run against a separate Neon branch and are not in CI.

## Not on this receipt

> [!IMPORTANT]
> TaxSense is a calculator, not a filing service. It submits nothing and is not affiliated with the Income Tax Department. Its figures are estimates for resident individuals for AY 2026-27 (FY 2025-26). Check them against your own documents before you file.

## Print your own

You need Node.js 22 or newer.

```bash
git clone https://github.com/reshmanth-sai/TaxSense.git
cd TaxSense
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:3000
```

The regime calculator works in the browser alone. The rest needs keys:

| To use | Set |
|---|---|
| Guest sessions | `SESSION_SECRET` and the two Upstash values |
| Photo reading and the copilot | the above, and `GEMINI_API_KEY` |
| Sign-in and saving | the above, a Google client ID and a Postgres database |

[`.env.example`](.env.example) explains every setting.

> [!WARNING]
> `npm run db:migrate` changes whichever database `DATABASE_URL` points to, and does not ask first.

<details>
<summary><b>What it is built with, and where things are</b></summary>

<br>

React 19, TypeScript, Vite 6, Tailwind CSS 4, Zustand, Motion and GSAP. API functions on Vercel, with an Express server for local use. Neon Postgres, Upstash Redis, Google Gemini, pdf.js, jsPDF.

| Folder | Contents |
|---|---|
| `src/` | The app: screens, tax engine, Form 16 and broker file readers |
| `api/` | API endpoints: sign-in, workspace, AI, health |
| `services/` | Server code the endpoints share: sessions, rate limits, AI prompts, logging |
| `db/` | Database migrations |
| `e2e/`, `tests/`, `evals/` | Browser tests, database tests, AI accuracy checks |
| `docs/` | Taxpayer guide, tax rules, [operations runbook](docs/engineering/OPERATIONS_RUNBOOK.md) |

To redraw the pictures on this page after a tax rule changes: `npx tsx scripts/readme-art.ts`

</details>

## License

No license has been granted. The code is public to read, but all rights are reserved.
