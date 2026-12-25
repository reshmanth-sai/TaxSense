# Privacy wording draft (finding 10)

Status: **approved 2026-12-17**, applied after the 'Delete my saved data' control.

Drafted by Gemini (G10, read-only) from facts Claude checked in the code; reviewed by Claude. Rows Claude changed are marked.

| # | Where | Now | Proposed | Note |
|---|---|---|---|---|
| 1 | `src/components/WorkspaceSelection.tsx:114` | Session clears after 30 minutes of inactivity | Clears after 30 min idle or tab close |  |
| 2 | `src/components/WorkspaceSelection.tsx:138` | No auto-expiry | 7-day sign-in |  |
| 3 | `src/components/WorkspaceSelection.tsx:139` | Skips the 30-minute sandbox cleanup until you sign out | Saved on our servers; sign-in lasts 7 days |  |
| 4 | `src/components/WorkspaceSelection.tsx:148` | Never used for AI training. | Newest 100 messages saved. |  |
| 5 | `src/components/WorkspaceSelection.tsx:432` | Upload a Form 16 or type your salary, with nothing written to our servers -- or sign in to keep your workspace in this browser. | Use Guest mode in this browser with nothing on our servers -- or sign in with Google to save and sync your workspace. |  |
| 6 | `src/components/WorkspaceSelection.tsx:606` | Only Continue Securely keeps your session — pick up where you left off in this browser. Nothing is uploaded to our servers. | Guest sessions clear on tab close or 30 min idle. Signing in saves your workspace on our servers to open on another device. |  |
| 7 | `src/components/WorkspaceSelection.tsx:615` | No database record | No DB in Guest mode |  |
| 8 | `src/components/WorkspaceSelection.tsx:621` | Saved in this browser | Syncs when signed in |  |
| 9 | `src/components/DocumentVault.tsx:644` | Stored locally in your browser | Tab-only unless signed in |  |
| 10 | `src/components/DocumentVault.tsx:646` | No permanent storage | Raw files never stored |  |
| 11 | `src/components/DocumentVault.tsx:818` | Not saved to our servers | File not saved on servers |  |
| 12 | `src/components/CapitalGainsUpload.tsx:213` | Never leaves your browser | Parsed in browser; trades save if signed in |  |
| 13 | `src/components/AIFilingWorkspaceModal.tsx:102` | Assembling local browser workspace payload... | Assembling workspace payload... |  |
| 14 | `src/components/AIFilingWorkspaceModal.tsx:205` | Everything has been verified against AY 2026–27 tax rules and assembled locally on your device. | Checked with AY 2026–27 rules — saved to your account on sign-in, or this tab only for guests. |  |
| 15 | `src/components/AIFilingWorkspaceModal.tsx:206` | Your filing environment is being assembled securely on your device. | Preparing your filing workspace using AY 2026–27 tax rules. |  |
| 16 | `src/components/AIFilingWorkspaceModal.tsx:332` | Browser only | Tab or account | Claude: 'Server' reads as a place, not a choice. |
| 17 | `src/components/AIFilingWorkspaceModal.tsx:399` | Browser only | Tab or account | Same as 16. |
| 18 | `src/components/AIFilingWorkspaceModal.tsx:441` | ✓ Downloads locally | Local export · saved on sign-in |  |
| 19 | `src/components/AIFilingWorkspaceModal.tsx:496` | Stored Locally On Your Device | Guest: Tab Only · Saved on Sign-In |  |
| 20 | `src/components/landing/FAQSection.tsx:16` | To read your PDF, TaxSense sends it over an encrypted connection to Google's Gemini API, which returns the text. We discard the file at that point. Nothing is written to a TaxSense database — we keep no copy of your PAN, your salary figures, or the document itself. Your working session is stored in this browser's own storage so you can close the tab and come back, and it clears after 30 minutes of inactivity. | To read your Form 16 (PDF or image), TaxSense sends it over TLS to Google's Gemini API, then discards it — we never store the file or raw text. In Guest mode, your session stays in this tab's sessionStorage only and clears on tab close or 30 minutes of inactivity. If you sign in with Google, your extracted profile (including PAN and salary) and workspace are saved in our database so you can open them on another device. |  |
| 21 | `src/components/landing/FAQSection.tsx:21` | Yes, and it is the most private way to use it. Every calculation runs on numbers, not documents. Type your gross salary, TDS and deductions into the calculator and you get the same side-by-side regime comparison — those figures never leave your browser. Uploading a Form 16 only saves you the typing. | Yes, and it is the most private way to use it. Type your gross salary, TDS and deductions directly for the same side-by-side comparison. In Guest mode, those numbers stay in this browser unless you use the AI copilot. Signing in saves them on our servers. |  |
| 22 | `src/components/landing/LegalSection.tsx:91` | Whatever you type into the calculator, or a Form 16 PDF if you choose to upload one. You never need to give a name, email, or phone number to use TaxSense -- guest sessions work without any of that. | Tax figures you type, AI copilot messages, or an optional Form 16 (PDF or image) or Zerodha broker CSV. Guest sessions need no name, email, or phone number. |  |
| 23 | `src/components/landing/LegalSection.tsx:94` | It's sent over TLS to Google's Gemini API, which reads it and returns the extracted text. We discard the file at that point -- Google's own <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer" className={linkClass}>privacy policy</a> governs how they handle it during that request. This is the one point where your document leaves your device. | Form 16 (PDF or image) goes over TLS to Google's Gemini API to read text, then is discarded. Broker CSVs parse in your browser. AI copilot also sends chat, screen figures, names, and up to 1,500 Form 16 chars (PAN removed) to Gemini under Google's <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer" className={linkClass}>privacy policy</a>. |  |
| 24 | `src/components/landing/LegalSection.tsx:97` | In your browser's own storage, not a server-side database. We write no Form 16, no PAN, and no salary figure to a database. A guest session clears after 30 minutes of inactivity. | Guest sessions stay in sessionStorage only and clear after 30 min idle or tab close. Signed-in workspaces save in Postgres (Neon) for other devices, without raw files or Form 16 text. |  |
| 25 | `src/components/landing/LegalSection.tsx:100` | Signing in is optional and only keeps the same workspace data described above saved in this browser (instead of clearing it after 30 minutes) -- it does not add any new category of data collection, and nothing is uploaded to our servers. We never access your Drive or Gmail, and your data is never used to train an AI model. | Optional. Saves your income profile (name, employer, PAN), deductions, newest 100 chat messages, saved returns, file names/sizes, and parsed broker trades on our servers (never raw files or Form 16 text). Sessions last 7 days. No Drive/Gmail access. Settings → Delete my saved data removes it from our servers and signs you out; your Google name and email stay on your sign-in record. | Claude: updated after you approved the delete control (2026-12-17). |
| 26 | `src/components/landing/LegalSection.tsx:103` | We run no advertising trackers and set no cookies. The only measurement is Vercel's cookieless page-view counter, which records that a page was visited — never who visited, what you typed, or any figure from your return. We don't sell or share your data with anyone beyond the Gemini extraction request above, and we never ask for your e-filing portal login or OTP. | We set only the cookies that sign-in and security need (a session cookie and an anti-forgery cookie), and no advertising trackers. Deployed sites count page views with Vercel's cookieless analytics. We never sell your data or ask for your e-filing login or OTP. Your data leaves your browser only for Google's Gemini API (uploads and copilot), our database when you sign in, and that page-view count. | Claude: the old text says 'set no cookies', but the app sets session, anti-forgery and sign-in nonce cookies for every visitor. Gemini's draft dropped the claim without saying cookies are used. |
| 27 | `src/components/security/SecurityInspectorModal.tsx:64` | To extract text, your Form 16 is sent over TLS to Google's Gemini API and dropped once the text returns. Typed figures are never sent anywhere — skip the upload if you would rather no third party saw the document. | Form 16 (PDF/image) goes over TLS to Gemini API, then is discarded. AI copilot also sends messages, screen figures, names, and up to 1,500 Form 16 chars (PAN removed) to Gemini. Signed-in figures save on our servers. |  |
| 28 | `src/components/security/SecurityInspectorModal.tsx:84` | Guest sessions are automatically deleted upon closing the browser tab. No permanent records remain on cloud servers. | Guest sessions clear on tab close or 30 min idle, with nothing on our servers. Signed-in workspaces stay in our database until you delete them in Settings. | Claude: updated after you approved the delete control (2026-12-17). |
| 29 | `src/components/security/SecurityInspectorModal.tsx:93` | Gemini gateway: active for document text extraction | Gemini API: used for Form 16 OCR and AI copilot |  |
| 30 | `src/components/vault/VaultComponents.tsx:804` | Your document is discarded after processing — nothing is stored on our servers. | Your file is discarded after reading and never stored on our servers. |  |
| 31 | `src/components/vault/VaultComponents.tsx:805` | Nothing is permanently stored in our databases. | Guest sessions never write to our database. |  |
| 32 | `src/components/vault/VaultComponents.tsx:2504` | Final verification before return ledger generation. This step logs your optimization history inside your local secure browser storage. | Final review before generating your return. Guest work stays in this tab; signed-in returns save to your account. |  |
| 33 | `src/components/vault/VaultComponents.tsx:2510` | Your data stays securely on your device | Tab-only for guests; saved on sign-in |  |

## Open questions

1. **Deleting saved data.** Resolved: a 'Delete my saved data' control is added in Settings; rows 25 and 28 describe it. It deletes the tax workspace, not the sign-in record (Google name and email).
2. **Google's terms for Gemini.** Whether Google keeps or trains on what TaxSense sends depends on the Gemini API plan in use. No retention claim is made until you confirm the plan. Row 4 drops the old 'Never used for AI training' claim for that reason.
3. **Heading of the upload card** (`LegalSection.tsx` line 93, 'What happens to a Form 16 you upload'): with row 23 it also covers the copilot; a heading such as 'What we send to Google Gemini' would match.

## Addendum: rows 34–37 (approved and applied 2026-12-17)

| # | Location | Current | Proposed |
|---|---|---|---|
| 34 | `src/components/landing/SecuritySection.tsx:66` (heading) | Nothing stored on our servers | Guest mode stores nothing on our servers |
| 35 | `src/components/landing/SecuritySection.tsx:67` (label) | No database writes | Guest: no database writes |
| 36 | `src/components/landing/SecuritySection.tsx:70` (body) | We write no Form 16, no PAN, and no salary figure to a database. Your working session is kept in this browser's own storage and clears after 30 minutes of inactivity. | In Guest mode we write no Form 16, PAN or salary figure to a database; your session stays in this tab and clears on tab close or after 30 minutes idle. If you sign in, your workspace is saved on our servers (never raw files or Form 16 text) until you delete it in Settings. |
| 37 | `src/components/LandingPage.tsx:607` (footer) | No account required • Nothing written to our database | No account required • Guest mode writes nothing to our database |

## Wave 14: Form 16 read on the device (draft, NOT applied, needs approval)

Since wave 14, a digital Form 16 PDF (or recognised pasted text) is read in the browser and never uploaded. A photo, a scan, or a layout the rules do not recognise is sent to Gemini only after the user clicks "Send to Gemini". These sentences now over-state what is sent:

| # | Where | Now | Proposed |
|---|---|---|---|
| 1 | LegalSection.tsx:94 (first sentence) | Form 16 (PDF or image) goes over TLS to Google's Gemini API to read text, then is discarded. | A digital Form 16 PDF is read in your browser and not uploaded. A photo, a scan, or a layout the browser can't read goes over TLS to Google's Gemini API only if you agree, and is then discarded. |
| 2 | LegalSection.tsx:103 | …only for Google's Gemini API (uploads and copilot)… | …only for Google's Gemini API (Form 16s you choose to send, and the copilot)… |
| 3 | SecuritySection.tsx:88 (heading) | Read by Google Gemini | Read on your device first |
| 4 | SecuritySection.tsx:92 | To read your PDF, we send it over TLS to Google's Gemini API and discard it once the text comes back. This is the one point where your document leaves your device — we would rather you knew. | A digital Form 16 PDF is read on your device. For a photo, a scan or a layout we can't read, we ask first, then send it over TLS to Google's Gemini API and discard it once the text comes back. That is the one point where your document can leave your device — we would rather you knew. |
| 5 | SecuritySection.tsx:124 | Your PDF is sent to Google Gemini to be read, then dropped. | Your PDF is read on your device; it goes to Google Gemini only if you agree. |
| 6 | FAQSection.tsx:16 (first sentence) | To read your Form 16 (PDF or image), TaxSense sends it over TLS to Google's Gemini API, then discards it — we never store the file or raw text. | A digital Form 16 PDF is read on your device. A photo, a scan or an unusual layout is sent over TLS to Google's Gemini API only if you agree, then discarded — we never store the file or raw text. |
| 7 | FAQSection.tsx:36 | Gemini automatically reads Section 17(1)… | TaxSense reads Section 17(1)… |
| 8 | JourneySection.tsx:25 | Gemini automatically reads and verifies salary components, standard deductions, and tax computed numbers. | TaxSense reads your salary components, standard deductions and tax figures, and you check each one. |
| 9 | WorkspaceSelection.tsx:118-119 | Your PDF goes to Gemini / Google reads the document, then we drop it | Your PDF is read on your device / Photos and scans go to Gemini only if you agree |
| 10 | WorkspaceSelection.tsx:618 | Read by Google Gemini | Read on your device first |
| 11 | SecurityInspectorModal.tsx:69 | Your PDF is read by Google Gemini | Your PDF is read on your device first |
| 12 | SecurityInspectorModal.tsx:72 (first sentence) | Form 16 (PDF/image) goes over TLS to Gemini API, then is discarded. | A digital Form 16 PDF is read on your device; a photo, scan or unreadable PDF goes over TLS to Gemini only if you agree, then is discarded. |
| 13 | SecurityInspectorModal.tsx:101 | Gemini API: used for Form 16 OCR and AI copilot | Gemini API: AI copilot, and Form 16s you choose to send |
| 14 | DocumentVault.tsx:1137 (success card) | Read by Google Gemini | Values ready to check |
| 15 | ExtractionConfirm.tsx:168 | Verify values extracted by Gemini AI. Keep editing any fields to correct errors before starting. | Check every value. Edit any field to correct it before starting. |
| 16 | VaultComponents.tsx:176 | Supports PDF, JPG and PNG • Maximum size: 3 MB | Supports PDF, JPG and PNG • Photos and scans: up to 3 MB |
| 17 | useTaxStore.ts:322 (welcome chat message) | …to let Gemini analyze and extract your salary variables! | …to read your salary figures! |

| 18 | ExtractionConfirm.tsx:151 (loading text) | Gemini is parsing the salary structure, standard deductions, Section 80C investments, and TDS details from your document... | Reading the salary structure, standard deductions, Section 80C investments and TDS details from your document... |

Not changed: the copilot sentences stay true.
