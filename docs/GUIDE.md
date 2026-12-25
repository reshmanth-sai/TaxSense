# Which tax regime should you pick?

India has two sets of income tax rules, called the **old regime** and the **new regime**. The same salary can give two very different tax bills. TaxSense works out both for you.

**[Open TaxSense](https://taxsenseindia.vercel.app)**. You don't need an account.

> [!IMPORTANT]
> TaxSense gives estimates. It does not file your return. You still file on the [income tax portal](https://www.incometax.gov.in). This version covers income earned from April 2025 to March 2026 (AY 2026-27).

## The short version

- **New regime:** lower rates, but almost no deductions.
- **Old regime:** higher rates, but you can subtract things like PF, health insurance, rent (HRA) and home-loan interest.
- **The more you can subtract, the better the old regime looks.** How much is enough depends on your salary.

For example, someone earning ₹15,00,000 who claims ₹1,75,000 pays about ₹97,500 under the new regime and ₹2,02,800 under the old one. At that salary, the old regime becomes cheaper only at about ₹5,44,000 of deductions.

## What you need

- Your **Form 16**, the tax certificate from your employer. The PDF is better than a photo.
- **Anything you want to claim** that isn't on it, such as health insurance or home-loan interest.
- **No Form 16?** You can type your figures instead. To look around first, choose **Explore with Sample Form 16 (Demo)**.

## Step by step

### 1. Add your Form 16

On the home page, choose **Upload Form 16**, then **Launch Sandbox** to continue without an account. Add the file in **Document Vault**.

<img src="readme/guide-upload.webp" width="800" alt="The Document Vault screen, with buttons to upload a Form 16, paste its text or try a sample.">

A digital PDF is read on your own device. For a photo or a scan, TaxSense asks before sending it to Google Gemini to be read. You can say no and type the figures.

### 2. Check every figure

<img src="readme/guide-read.webp" width="800" alt="The figures read from a sample Form 16: employer, salary, 80C and 80D.">

Compare the figures with your Form 16. Choose **View extracted data** to correct any that are wrong. One wrong figure can change the answer.

### 3. Compare the two

<img src="readme/guide-compare.webp" width="800" alt="Both regimes side by side. For the sample, the old regime's tax is ₹2,02,800 and the new regime's is ₹97,500.">

The lower **Net estimated tax** is the cheaper regime for the figures you entered.

### 4. Try a change

Open **What-if Simulator** and move a slider to see what would happen. Your real figures don't change unless you apply the result.

<img src="readme/guide-what-if.webp" width="800" alt="The What-if Simulator. Adding ₹50,000 of NPS lowers the old regime's tax to ₹1,87,200, and the new regime's stays at ₹97,500.">

### 5. File your return

Choose **Generate PDF** on the **Dashboard** and keep the summary beside you while you file on the income tax portal. **Filing Guide** in the menu explains the steps.

## What happens to your information

| | Without an account | Signed in with Google |
|---|---|---|
| **Where your figures are** | In this browser tab only | Saved on our servers, so you can open them on another device |
| **When they are cleared** | When you close the tab, or after 30 minutes without use | When you delete them in Settings |
| **Your Form 16 file** | Never saved | Never saved |

- **The AI copilot uses Google Gemini.** When you ask it something, your question, the figures on screen, names and a short part of your Form 16 are sent. PAN numbers are removed first.
- **TaxSense never asks** for your income tax portal password or an OTP.
- Read the full [privacy policy](https://taxsenseindia.vercel.app/privacy).

## Common questions

**My employer already used one regime. Am I stuck with it?**
Usually not, if you have a salary and no business income. You can normally choose when you file, but choosing the old regime has to be done by the due date.

**Can I claim 80C or health insurance in the new regime?**
No. The new regime keeps the ₹75,000 standard deduction and your employer's NPS contribution, but not those.

**I sold shares this year. Does that work?**
Yes. Add your Zerodha tax P&L file in **Document Vault**, and check the gains it finds.

**Is the answer guaranteed?**
No. If you have business income, foreign income or anything unusual, ask a tax professional.

**Something looks wrong. Where do I report it?**
[Open an issue](https://github.com/reshmanth-sai/TaxSense/issues). Issues are public, so **never include your PAN, your Form 16 or your real figures**.

---

Curious how it works inside? Read the [project page](../README.md).
