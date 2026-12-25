# TaxSense

**India has two sets of income tax rules, and you choose one. TaxSense reads your Form 16, works out both, and shows which costs you less.**

[Try it live](https://taxsenseindia.vercel.app) · [Guide for taxpayers](docs/GUIDE.md) · [Try to trick it](#try-to-trick-it) · [Run it yourself](#run-it-yourself)

<picture>
<source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/readme/board-dark-still.svg">
<source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/board-light-still.svg">
<source media="(prefers-color-scheme: dark)" srcset="docs/readme/board-dark.svg">
<img src="docs/readme/board-light.svg" width="100%" alt="A snakes and ladders board where every square is a salary between ₹12.71 lakh and ₹13.50 lakh. The squares from 12.76 to 13.48 are red: they keep less than 12.75 does. A snake runs from 13.45 down to 12.72.">
</picture>

**Get a raise from ₹12,75,000 to ₹13,45,500, and you take home ₹2,820 less.** Every red square keeps less than 12.75 does. You only catch up at 13.49.

This is a side effect of the new tax regime's own rules. Up to ₹12,75,000 of salary, a rebate cancels the whole tax. Just above that, a relief rule caps the tax at the extra amount you earned. Then a 4% cess is added on top, so each extra ₹100 costs ₹104.

A calculator that only multiplies slabs misses this. TaxSense has to get it right.

## The snakes

<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/readme/snakes-dark.svg">
<img src="docs/readme/snakes-light.svg" width="100%" alt="Four snakes in the new regime. From ₹12,75,000 to ₹13,45,500 you keep ₹2,820 less. From ₹50,75,000 to ₹52,36,000, ₹6,440 less. From ₹1,00,75,000 to ₹1,02,71,500, ₹7,860 less. From ₹2,00,75,000 to ₹2,09,67,500, ₹35,700 less.">
</picture>

Nobody typed these in. [A script](scripts/tax.ts) tries every salary up to ₹6 crore, ₹500 at a time, and reports where take-home pay falls. The last three come from the surcharge, an extra tax that starts at ₹50 lakh, ₹1 crore and ₹2 crore of taxable income.

These edges are where this project's own early engine was wrong:

| Someone with | It used to say | It says now | Why |
|---|--:|--:|---|
| ₹12,85,000 salary | ₹63,960 | **₹10,400** | Earning ₹10,000 more cannot cost ₹63,960 |
| ₹10,00,000 salary and ₹2,00,000 of short-term share gains | ₹13,000 | **₹41,600** | The rebate does not cover tax on share gains |
| ₹60,75,000 salary | ₹14,35,200 | **₹15,78,720** | Surcharge was missing |

*New regime, AY 2026-27, cess included. The snakes assume salary is the only income.*

## The ladders

<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/readme/ladders-dark.svg">
<img src="docs/readme/ladders-light.svg" width="100%" alt="Four ladders showing the deductions the old regime needs before it costs less: ₹5,19,000 at a 14 lakh salary, ₹5,44,000 at 15 lakh, ₹7,09,000 at 20 lakh and ₹8,01,000 at 25 lakh.">
</picture>

The old regime has higher rates, but lets you subtract things like PF, health insurance, rent and home-loan interest. The new one allows almost none of them.

Someone on ₹15,00,000 with ₹1,75,000 of deductions pays **₹2,02,800** under the old regime and **₹97,500** under the new one. The old regime only wins once their deductions pass about ₹5,44,000.

## Try to trick it

No keys and no account, and it works offline once installed. Give it a salary and see if you can catch it out:

```bash
git clone https://github.com/reshmanth-sai/TaxSense.git
cd TaxSense
npm install
npm run tax -- 1345500 --80c 150000 --80d 25000
```

```text
Salary ₹13,45,500, AY 2026-27, age under 60

Old regime   tax      ₹1,54,596   you keep     ₹11,90,904
New regime   tax        ₹73,320   you keep     ₹12,72,180

The new regime costs ₹81,276 less.
Snake! Under the new regime, a salary of ₹12,75,000 keeps ₹2,820 more than this one.

An estimate, not tax advice.
```

`--nps` adds your own pension payment. Found a wrong answer? [Open an issue](https://github.com/reshmanth-sai/TaxSense/issues) with the command you ran.

## From a PDF to two answers

<p align="center">
  <img src="docs/readme/walkthrough.webp" width="800" alt="Screens from the app: a sample Form 16 is uploaded, its salary and deductions are read, both regimes are compared, and adding ₹50,000 of NPS lowers the old regime's tax to ₹1,87,200.">
</p>

<p align="center"><i>Real screens, made-up person.</i></p>

A Form 16 is the certificate an Indian employer gives each employee every year. The obvious approach is to send the PDF to an AI model. TaxSense tries not to.

1. **A digital PDF is read in the browser.** [pdf.js pulls out the text](src/utils/form16/pdfText.ts) and [fixed rules find the figures](src/utils/form16/parseForm16Text.ts). The file never leaves the device.
2. **A photo, a scan or an unusual layout needs Google Gemini.** The app asks first. If the answer is no, nothing is sent.
3. **The user checks every figure** before it is used.

## Where the data goes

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

## Where it can be wrong

> [!IMPORTANT]
> TaxSense is a calculator, not a filing service. It submits nothing and is not affiliated with the Income Tax Department. Its figures are estimates for resident individuals for AY 2026-27 (FY 2025-26). Check them against your own documents before you file.

- **No tax professional has signed off the rules yet.** They come from the tax department's published filing rules and guides. Some pages of the law itself could not be opened.
- **Long-term share gains near ₹12 lakh of income.** Official sources disagree on whether these gains count towards the rebate limit. TaxSense counts them, so it may show too much tax.
- **A rental loss set against share gains.** The order used in the old regime is not confirmed.
- **Very high incomes with large share gains.** How surcharge relief is shared between the two is this project's reading.
- **Unusual Form 16 layouts** can be misread. That is why every figure is shown for checking.

The sources and every open question are in the [tax rules notes](docs/tax-rules/AY2026-27-research.md).

## Checking the sums

| Command | What it checks |
|---|---|
| `npm test` | More than 450 unit tests, over 80 of them on the tax engine |
| `npx playwright test` | Whole journeys in Chrome, Safari's engine, and iPhone and Android sizes, including accessibility (first run `npx playwright install chromium webkit`) |
| `npm run eval:form16 -- --rules` | How accurately the browser reads made-up Form 16s |
| `npm run verify` | Type check, production build and style check |
| `npm run smoke -- <address>` | A deployed site, after a release |

Unit and browser tests run on every pull request. Database tests, including attempts to read another user's rows, run against a separate Neon branch and are not in CI.

[One of those tests](src/readmeArt.test.ts) guards this page. It redraws the three boards and works out today's tax figures again, and fails if they disagree with the engine.

## Run it yourself

You need Node.js 22 or newer.

```bash
git clone https://github.com/reshmanth-sai/TaxSense.git
cd TaxSense
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:3000
```

`npm run tax` and the regime calculator need no keys. The rest does:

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

To redraw the pictures on this page after a tax rule changes: `npx tsx scripts/readme-art.ts --social`

</details>

## License

No license has been granted. The code is public to read, but all rights are reserved.

The lettering in the pictures is [Yatra One](https://fonts.google.com/specimen/Yatra+One), under the SIL Open Font License.
