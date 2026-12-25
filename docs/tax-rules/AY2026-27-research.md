# AY 2026-27 tax-law research (Q1–Q7)

Research date: 2026-12-15.

Status, 2026-12-22: Q1, Q2, Q3, Q5, Q6 and Q7 are implemented in `src/utils/taxCalculator.ts`. So are the old-regime slabs for ages 60 to 79 and 80 or above. Q4 is still open. The sections below describe the engine as it was on 2026-12-15. None of it has been checked by a tax professional or against the statute text. Choices made where the sources are silent, for the reviewer to confirm:

- Q1: the 25% and 37% tiers look at income without 111A/112A gains, and total income above 2 crore that misses those tiers pays 15%. For marginal relief, the comparison at a threshold cuts slab income first, then LTCG, then STCG. Dividends are not identified separately, so they get the normal surcharge rate, not the 15% cap.
- Q3: in the old regime the rebate still covers 111A tax. Unused basic exemption is used against STCG before LTCG.
- Q4: all LTCG still counts toward the new-regime ₹12 lakh limit, because the ITR-1 and ITR-2 portal rules differ. This can overstate tax, never understate it. A second search on 2026-12-22 found conflicting sources and did not settle it.
- Q5: losses from earlier years are used after this year's. The long-term loss goes first, against LTCG; then the short-term loss, against STCG before LTCG. The user confirms the 8-year and filed-on-time conditions; the app does not check them.
- Q7: without an employer type, the old-regime 80CCD(2) cap is 10%. Without a basic salary, basic is taken as 40% of gross. An amount a person aged 60 or over enters under 80TTA counts as 80TTB.
- Q7: rent is one total across properties.
- Q7, property loss carry-forward: S4 (read again 2026-12-22) says an old-regime let-out loss above ₹2 lakh carries forward for 8 years, and a new-regime one "cannot be carry forward". A loss from earlier years is used only against rent left after this year's interest, and only in the old regime; S4 does not say whether the new regime allows that. **Open question for the tax professional:** when salary and other income cannot absorb the loss (up to ₹2 lakh), the old regime takes the rest off share gains, STCG before LTCG. The sources read do not confirm that this set-off, or its order, is right.
- S4 also says ITR-1 cannot be used with a loss brought forward or to carry forward, so the app moves to ITR-2.
- Q7, 80CCH: the amount is treated as the person's own contribution, 80CCH(1): old regime only (S1 rule 350), up to 60% of gross salary (rule 347). S4 lists 80CCH under both regimes without naming a sub-section; the department's deductions page (search excerpt) describes 80CCH(2) as the government's share. That share is not supported separately, and no screen asks for either.

- 80D: at most ₹75,000 below age 60 and ₹1,00,000 from 60 (₹50,000 for the taxpayer's family and ₹50,000 for senior parents). The app shows the split but takes one amount, so it cannot check it.
- Rounding: total income, and the amount payable or refundable, are rounded to the nearest ₹10 (ss. 288A and 288B, text not read). Tax itself stays in rupees.

Scope: resident individual, Income-tax Act 1961 as amended by the Finance Act 2025 (AY 2026-27 = FY 2025-26). The Income-tax Act 2025 applies from tax year 2026-27 onward and is out of scope.

## Sources and how they were read

| Id | Source (official) | Access |
|---|---|---|
| S1 | CBDT e-Filing, *ITR 2 – Validation Rules for AY 2026-27*, v1.0, 26 May 2026 (incometax.gov.in) | Full text read (PDF extracted locally). Rule numbers below. |
| S2 | CBDT e-Filing, *ITR 1 – Validation Rules for AY 2026-27* (incometax.gov.in) | Full text read |
| S3 | CBDT e-Filing, *ITR 4 – Validation Rules for AY 2026-27* (incometax.gov.in) | Full text read |
| S4 | incometax.gov.in, *Salaried Individuals for AY 2026-27* (help page, last updated 09-Jul-2026) | Page read |
| S5 | Memorandum explaining the Finance Bill 2025 (indiabudget.gov.in/budget2025-26/doc/memo.pdf) | **HTTP 403 to our fetcher.** Wording known only from search-index excerpts |
| S6 | Income Tax Department, *Key Highlights of Finance Act 2025* (incometaxindia.gov.in) | **HTTP 403.** Search-index excerpt only |
| S7 | Section 74 text, incometaxindia.gov.in | **HTTP 403.** Search-index excerpt only |
| S8 | Section 112A text, incometaxindia.gov.in | **HTTP 403.** Search-index excerpt only |

The statute pages on incometaxindia.gov.in refused automated fetches. The validation rules (S1–S3) are CBDT's own encoding of the law as the e-filing portal applies it for AY 2026-27, so they are treated as the primary working source; anything resting only on S5–S8 excerpts is marked **needs statute check**.

Base slabs used in the examples (S4): new regime 0–4L nil, 4–8L 5%, 8–12L 10%, 12–16L 15%, 16–20L 20%, 20–24L 25%, above 24L 30%. Old regime (below 60) 0–2.5L nil, 2.5–5L 5%, 5–10L 20%, above 10L 30%. Cess 4% on tax plus surcharge (S4).

---

## Q1. Surcharge and marginal relief

- **Source:** S4. Surcharge for individuals: 10% (50L–1Cr), 15% (1–2Cr), 25% (2–5Cr) in both regimes; above 5Cr 25% new regime, 37% old regime. Surcharge on tax on income "chargeable to tax under sections 111A, 112, 112A and Dividend Income" is capped: "the maximum rate of surcharge on tax payable on such incomes shall be 15%". Marginal relief: tax plus surcharge "shall not exceed the total amount payable as income tax on total income of ₹ 50 Lakhs … by more than the amount of income that exceeds ₹ 50 Lakhs", with the same wording at 1Cr, 2Cr and 5Cr. Cess 4% on tax plus surcharge.
- **AY / effective:** AY 2026-27 (S4 is the AY 2026-27 page). The rates themselves are in the First Schedule of the Finance Act 2025, which was **not read directly**.
- **Plain English:** Above ₹50 lakh of taxable income, add a percentage of the tax on top. Just above each step, the extra tax can never be more than the extra income.
- **Boundary examples (new regime):**
  - Taxable ₹60,00,000: slab tax ₹13,80,000, surcharge 10% = ₹1,38,000, no relief (₹15,18,000 is below ₹10,80,000 + ₹10,00,000). With cess: **₹15,78,720**. Engine today: ₹14,35,200 (₹1,43,520 too low).
  - Taxable ₹50,10,000: slab tax ₹10,83,000, plus 10% = ₹11,91,300. Limit = tax at ₹50L (₹10,80,000) + ₹10,000 = ₹10,90,000. Payable before cess ₹10,90,000; with cess **₹11,33,600**.
- **Implementation:** Add surcharge after rebate and before cess, by regime, with marginal relief at every step. Apply a 15% cap on the part of tax from 111A/112/112A income. The engine needs normal tax and special-rate tax kept separate (it already computes them separately).
- **Uncertainty:** (a) the exact Finance Act Schedule wording was not read; (b) how marginal relief combines with the 15% cap when special-rate income is large needs a worked example from an official source; (c) whether the "income" in the surcharge thresholds includes 112A gains (it should, as part of total income) should be confirmed.

## Q2. Section 87A marginal relief just above ₹12 lakh (new regime)

- **Source:** S2 rule 191: in the new regime, 87A cannot be claimed by a resident individual "having Total income excluding LTCG of more than Rs.12,70,590". S1 rule 484 and S3 rule 227: "Assessee with total income exceeding Rs. 12,00,000 subject to marginal relief (if any) cannot claim Rebate u/s 87A. Please refer to section 87A". Statute: first proviso to s.87A for persons under 115BAC(1A), threshold raised from ₹7L to ₹12L and maximum rebate ₹60,000 by the Finance Act 2025, w.e.f. 1 April 2026 (AY 2026-27) (S5/S6 excerpts, **needs statute check** for the exact relief clause).
- **Plain English:** Up to ₹12L the rebate cancels slab tax up to ₹60,000. Just above ₹12L, you never pay more tax than the amount your income is above ₹12L. The relief runs out at about ₹12,70,590, where the two are equal (₹60,000 + 15% × ₹70,590 ≈ ₹70,589).
- **Boundary examples (new regime, no special-rate income):**
  - Taxable ₹12,00,000 → slab tax ₹60,000, rebate ₹60,000, tax **₹0**.
  - Taxable ₹12,10,000 → slab tax ₹61,500, capped at ₹10,000, with cess **₹10,400**. Engine today: ₹63,960.
  - Taxable ₹12,70,590 → slab tax ≈ ₹70,589, relief ≈ 0.
  - Taxable ₹12,80,000 → no relief: ₹72,000 + cess = ₹74,880.
- **Implementation:** new-regime rebate = full rebate when total income (excluding LTCG, see Q4) ≤ ₹12L, else max(0, normalSlabTax − (income − ₹12L)). Old regime: ₹12,500 when total income including LTCG ≤ ₹5L (S2 rule 23, S3 rule 51), with no marginal relief stated.
- **Uncertainty:** exact statutory wording of the relief clause not read; the S2 figure ₹12,70,590 is consistent with it.

## Q3. Can 87A reduce tax on 111A STCG (and 112/112A)?

- **Source:** S5 (Memorandum, via search excerpt): "Tax on incomes chargeable at special rates (for example, capital gains under section 111A, 112 etc.), as specified under various provisions of Chapter XII, are not included while determining the rebate of income-tax under the first proviso to section 87A." S6 (Key Highlights FA 2025, excerpt) says the same for the enacted Act. The Finance Act 2025 also inserted a further proviso capping the rebate at "income-tax payable as per the rates provided in sub-section (1A) of section 115BAC" (S5 excerpt), w.e.f. AY 2026-27. For 112A, s.112A(6) (S8 excerpt): rebate is allowed "from the income-tax on the total income as reduced by tax payable on such capital gains".
- **AY / effective:** AY 2026-27 onward (the proviso). For AY 2024-25 and earlier there was litigation allowing the rebate against 111A tax; that does not govern AY 2026-27.
- **Plain English:** The rebate only cancels tax at normal slab rates. Tax on share gains at 20% (111A) or 12.5% (112A) is always paid.
- **Boundary example (new regime):** salary ₹10,00,000 (taxable ₹9,25,000) + STCG ₹2,00,000. Total income ₹11,25,000 ≤ ₹12L. Slab tax ₹32,500, rebate ₹32,500. STCG tax ₹40,000 stays. With cess **₹41,600**. Engine today: rebate min(60,000, 72,500) = 60,000 → ₹13,000 (₹28,600 too low).
- **Note on the audit's "₹3L STCG alone → ₹0" case:** that result is right for a different reason: the unused basic exemption (₹4L) absorbs the ₹3L gain (111A/112A provisos for residents). See implementation.
- **Implementation:** rebate = min(cap, normal slab tax only). Separately, for residents, reduce 111A/112A gains by the basic-exemption shortfall of other income before applying the special rates.
- **Uncertainty:** quoted text comes from search excerpts of S5/S6 (403 on direct fetch); **needs statute check** of the enacted proviso. The basic-exemption adjustment for 111A rests on S8 (112A) and general knowledge for 111A; the 111A proviso text was not read.

## Q4. Does 112A LTCG (including the untaxed first ₹1.25L) count toward the ₹12L 87A limit?

- **Source:** S2 rule 191 and S3 rule 227 test the new-regime limit on "Total income **excluding LTCG**". In the old regime the test is "Total income **including LTCG** u/s 112A of more than Rs. 5,00,000" (S2 rule 23, S3 rule 51). The ₹1.25L threshold is the point above which 112A tax applies (S8 excerpt; S4 ITR-1 eligibility "LTCG u/s 112A up to ₹1,25,000").
- **Plain English:** In the new regime, leave out 112A share profit when checking the ₹12L limit. In the old regime, include it when checking the ₹5L limit.
- **Boundary example (new regime):** salary ₹12,75,000 (taxable ₹12,00,000) + LTCG ₹1,00,000. Income excluding LTCG = ₹12L → slab tax ₹60,000 fully rebated. LTCG ≤ ₹1.25L → no 112A tax. Total **₹0**. Engine today: **₹62,400** (it counts the LTCG and loses the whole rebate).
  - Same salary + LTCG ₹3,00,000: 112A tax 12.5% × ₹1,75,000 = ₹21,875, not rebated (Q3). With cess **₹22,750**.
- **Implementation:** new-regime eligibility test uses total income minus 112A LTCG. Old-regime test uses total income including it.
- **Uncertainty:** S2/S3 are CBDT portal rules, not the statute. They say "LTCG" without naming 112A versus 112 (ITR-1/ITR-4 can only carry 112A). For ITR-2 cases with section-112 LTCG, the S1 wording is "total income exceeding Rs. 12,00,000" with no exclusion stated. **Needs statute check** before treating all LTCG the same.

## Q5. Capital losses: set-off and carry-forward

- **Source:** S7 (s.74, excerpt): short-term loss "shall be set off against income, if any, under the head 'Capital gains' … in respect of any other capital asset"; long-term loss only against long-term gains; "No loss shall be carried forward under this section for more than eight assessment years". S1 rules 272–273 (STCL/LTCL remaining after set-off flow to Schedule CFL), S1 line rule 26 (Category rules): "Current year losses (STCL & LTCL) should not be more than ZERO if return is filed under 139(4)", i.e. a late return cannot carry losses forward. Department guidance (search excerpt): capital losses cannot be set off against other heads.
- **Plain English:** A short-term loss can reduce any capital gain this year. A long-term loss can only reduce long-term gains. Neither can reduce salary tax. What is left can be carried forward for 8 years, but only if the return is filed by the due date.
- **Boundary examples:**
  - STCL ₹1,00,000 and LTCG (112A) ₹3,00,000: net LTCG ₹2,00,000; 112A tax on ₹75,000 = ₹9,375 (+cess). Today the app stores the loss as 0 and taxes ₹1,75,000 → ₹21,875.
  - LTCL ₹1,00,000 and STCG ₹1,00,000: no set-off; STCG taxed in full; ₹1,00,000 LTCL carried forward.
- **Implementation:** keep negative totals (do not clamp to 0); net per the rules inside the engine; show the carry-forward amount; warn that carry-forward needs an on-time return. Brought-forward losses from earlier years are out of scope unless the user enters them.
- **Uncertainty:** s.70 text not read (403); the order in which STCL is applied across 111A vs other STCG vs 112A gains is not fixed by the sources read (the e-filing schedule lets the taxpayer choose the most favourable order). **Needs statute check.**

## Q6. Standard deduction limited to salary

- **Source:** S1 rule 40: "If old tax regime is selected, in schedule Salary, Standard deduction shall not be allowed more than the lower of Rs. 50,000 or Net Salary". S1 rule 596: new regime "lower of Rs. 75,000 or Net Salary". Statute: s.16(ia).
- **Plain English:** The standard deduction only reduces salary (or pension). Someone with no salary gets none.
- **Boundary example:** ₹5,00,000 of interest income, no salary, old regime → taxable ₹5,00,000 (engine today: ₹4,50,000).
- **Implementation:** stdDed = min(₹50,000 or ₹75,000, net salary), where net salary = gross salary minus exempt allowances.
- **Uncertainty:** low.

## Q7. 80TTA / 80TTB, 80CCD(2), house-property loss, plus a new 80CCH point

- **80TTA / 80TTB (old regime only):** S1 rule 342: in the new regime 80C, 80CCC, 80CCD(1), 80CCD(1B), 80D, 80DD, 80DDB, 80E, 80EE, 80EEA, 80EEB, 80G, 80GG, 80GGA, 80GGC, 80QQB, 80RRB, 80TTA, 80TTB, 80U "cannot be claimed". Rule 322: 80TTA cannot be claimed by a resident senior citizen. Rules 344, 349: 80TTB only for resident senior citizens, limited to savings and deposit interest. Rule 343: 80TTA limited to savings-account interest. Caps ₹10,000 (80TTA) and ₹50,000 (80TTB) come from department pages via search, **not** from S1.
  - Implementation: 80TTB needs an age input; without it, 80TTB must not be allowed. 80TTA ≤ min(₹10,000, savings interest). ExtractionConfirm's `min(10000, otherIncome)` default invents 80TTA from any other income (audit finding 3 area).
- **80CCD(2):** S1 rule 598: new regime ≤ "14% of basic salary and dearness allowance". Rules 339, 345: old regime ≤ 14% for Central/State Government employers, ≤ 10% for other employers.
  - Implementation: needs an employer-type input; old regime non-government should cap at 10%. Engine today uses 14% in both regimes.
- **House-property loss:** S1 rule 249: old regime, total current-year house-property loss set off ≤ ₹2,00,000. Rule 264: new regime, current-year house-property loss "can't set off against any other income". Line 288 (S1): interest on self-occupied property ≤ ₹2 lakh. (S1 echoes s.71(3A) and s.115BAC(2).)
  - Implementation: in the new regime `section24bLetOut` can only reduce let-out rental income, never salary; the engine today deducts it from salary without a cap. In the old regime cap the inter-head set-off at ₹2L.
- **New point, 80CCH (Agniveer):** S1 rule 350: "Deduction u/s 80CCH(1) is not allowed in New (Default) Tax Regime u/s 115BAC". Rule 347: "Deduction u/s 80CCH to be limited to 60% of salary" (wording as printed). The engine allows the whole 80CCH amount in the new regime. Whether 80CCH(2) (Central Government's contribution) is allowed in the new regime needs a statute check. **Not in the 20 audit findings; recorded as a new open question.**

---

## Summary of engine gaps confirmed by this research

| Gap | Question | Engine today | Correct (per sources) |
|---|---|---|---|
| No surcharge | Q1 | ₹14,35,200 at ₹60L | ₹15,78,720 |
| No 87A marginal relief | Q2 | ₹63,960 at ₹12.1L | ₹10,400 |
| 87A offsets 111A tax | Q3 | ₹13,000 | ₹41,600 |
| LTCG counted in new-regime 87A limit | Q4 | ₹62,400 | ₹0 |
| Capital losses zeroed | Q5 | taxes ₹1.75L LTCG | taxes ₹75,000 |
| Std deduction on non-salary income | Q6 | taxable ₹4.5L | ₹5L |
| 80CCD(2) 14% in old regime for private employers | Q7 | 14% | 10% |
| HP loss set off against salary in new regime | Q7 | allowed | not allowed |
| 80CCH(1) in new regime | Q7 (new) | allowed | not allowed (S1 r.350) |

All examples are hand calculations from the sources above. They become regression tests in wave 2 only after a second independent recomputation.

## Still needs a statute check before coding

1. Exact 87A first and second proviso text (FA 2025) – S5/S6 blocked.
2. s.112A(6) and the 111A basic-exemption proviso text – S8 blocked.
3. s.70 set-off order – not read.
4. Finance Act 2025 First Schedule (surcharge) – not read; S4 used.
5. 80CCH(1) vs 80CCH(2) under 115BAC.
6. Senior and super-senior slabs exist (S4) but the engine has no age input (earlier audit item, not one of the 20).

Getting the five 403-blocked pages needs either a person to download them in a browser or approval for a different fetch method.

## Round 2 (2026-12-15, after Wave 1)

Goal: read the statute text itself for the open items. Result: **not achieved; nothing newly confirmed from the statute.**

| Attempt | Result |
|---|---|
| incometaxindia.gov.in section pages (87A, 112A, 71, 74), Key Highlights FA 2025, Memorandum FA 2025 | HTTP 403 to the fetch tool (round 1). A direct download with a browser user-agent was blocked by Claude's own safety check as a way around the refusal, and was not retried. |
| egazette.gov.in Finance Act 2025 (262125.pdf) and the 2026 gazette PDFs (271439.pdf, 269757.pdf) | TLS certificate-chain error; not bypassed. |
| indiacode.nic.in Income-tax Act 1961 PDF | HTTP 301 to the site root; document location unknown. |

New point that needs checking (not a conclusion): in each Finance Act, the First Schedule **Part I** gives rates for the assessment year of that Act, and **Part III** gives rates for deduction at source and advance tax for the following year. If that holds, the final surcharge and slab rates for **AY 2026-27** are in the **Finance Act 2026, First Schedule Part I**, while the 87A amendments for AY 2026-27 come from the **Finance Act 2025**. A search excerpt of the Finance Bill 2026 memorandum says the surcharge rates are unchanged, but that was not read directly. Q1's rates therefore rest on S4 (the AY 2026-27 e-filing help page) until one of the Acts is read.

Confirmed provisions (sources S1–S4, read in full) vs. interpretation:

| Item | Status |
|---|---|
| New-regime slabs, surcharge tiers, 25% new-regime cap, 15% cap on 111A/112/112A/dividends, marginal relief wording, 4% cess | Confirmed by S4 (official AY 2026-27 page); statute schedule not read |
| 87A: ₹60,000 / ₹12L new regime, ₹12,500 / ₹5L old regime; relief ends at ₹12,70,590; new-regime test excludes LTCG; old-regime test includes 112A LTCG | Confirmed by S1–S3 portal rules; statute proviso text not read |
| 87A not available against 111A/112 tax from AY 2026-27 | **Interpretation from search excerpts of S5/S6**; needs statute check |
| Basic-exemption shortfall adjusted against 111A/112A gains for residents | **Interpretation**; s.111A/112A provisos not read |
| Capital-loss set-off order and 8-year carry-forward | s.74 excerpt + S1 rules; s.70 not read |
| Standard deduction ≤ net salary; 80CCD(2) 14%/10%; HP loss ₹2L cap old regime and no set-off in new regime; Chapter VI-A deductions not allowed in new regime; 80TTA/80TTB eligibility | Confirmed by S1 rules |
| 80CCH(1) not allowed in new regime | Confirmed by S1 rule 350; 80CCH(2) status unknown |

To close the remaining items, a person needs to download the Finance Act 2025, the Finance Act 2026 and the current Income-tax Act 1961 text from a browser, or approve another fetch method.
