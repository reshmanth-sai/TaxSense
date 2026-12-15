# F-05: keep guest work at Google sign-in

Status: implemented 2026-12-15 (Phase 2); see [As built](#as-built-2026-12-15) for differences. Approved direction (2026-12-15): when the account has nothing saved, carry the guest's work into the account.

**Hard rule: the guest copy is deleted only after the server confirms it has saved the work.** The single exception is the user explicitly choosing to discard it (case D).

## As built (2026-12-15)

- The status during sign-in is the existing `'loading'`, not a new `'signing-in'`: it already blocks autosave. A new `'conflict'` status covers case C.
- `formType` ITR-2, `multiHouse` and `foreignAssets` also count as meaningful work.
- Retry repeats the whole sync (load, decide, save) with what is on screen, so edits made after a failure are included. An edit made during the save is saved too before the guest copy is deleted.
- The guest copy now includes family profiles; before, a reload lost them.
- A signed-in user with unsaved work is not expired by the guest inactivity timers.
- If the server is unreachable or the session has ended at page load, unsaved work is kept as guest work instead of being cleared. The 15-minute inactivity limit then applies.
- If a different Google account signs in while one account's data is on screen, that data is cleared, never carried over.
- A failed autosave shows "Your latest changes are not saved" with the reason and a Retry or Sign in again button.

## Behaviour before the fix (the bug)

Code locations are as of `feat/prod-hardening` before Phase 2.

1. `syncAuthenticatedCloudWorkspace` (`src/services/CloudWorkspaceSync.ts`) calls `setAuthMode('GOOGLE')` before fetching the account's workspace.
2. `setAuthMode` (`src/store/useTaxStore.ts`) immediately deletes the guest copy `taxsense_session_cache` from `sessionStorage`. It also switches persistence to GOOGLE, so the guest copy is no longer written.
3. The account workspace arrives. For a new account it is `null`, and `hydrateCloudWorkspace` replaces income, deductions, uploads, history and profiles with empty defaults.
4. The 1-second autosave then writes those empty defaults to the server.

The result: every first-time sign-in after guest work loses that work, and the copy in session storage was already deleted at step 2.

## Definitions

- **Guest snapshot.** The in-memory workspace taken at the moment sign-in starts. It uses the same fields as the autosave payload: `incomeProfile`, `confirmedDeductions`, `chatHistory`, `formType`, `multiHouse`, `foreignAssets`, `filingHistory`, `uploadedFiles`, `taxProfiles`, `activeProfileId`. `rawForm16Text` is not included, matching today's rule.
- **Meaningful guest work.** At least one of the following differs from the production defaults:
  - any `incomeProfile` or `confirmedDeductions` value;
  - non-empty `uploadedFiles` or `filingHistory`;
  - `chatHistory` beyond the default greeting;
  - `taxProfiles` beyond the empty "self" profile.

  The development demo data (`demoTaxProfiles`, the demo Form 16 entry) never counts as guest work.
- **Empty account.** `GET /api/workspace` returns `workspace: null`, or a workspace that is not meaningful by the same test.

## Behaviour

A pure function, `decideSignInWorkspace(guestSnapshot, cloudWorkspace)`, returns one of four outcomes:

| Case | Guest work | Account | Outcome |
|---|---|---|---|
| A | none | any | **Load the account** (as today). There is nothing to lose; the guest copy may be cleared. |
| B | meaningful | empty | **Carry over.** Keep the guest work on screen and save it to the account. |
| C | meaningful | has data | **Ask the user.** No silent merge and no silent overwrite. |
| C′ | meaningful | equal to the guest snapshot | **Already saved** (an earlier save succeeded but its reply was lost). Treat it as case B success. |

### Order of operations (all cases)

1. Take the guest snapshot **before** anything changes the auth mode.
2. Switch to a new sync status, `'signing-in'`. Autosave is not allowed in this status (`canScheduleCloudAutosave` returns false), and the guest copy stays in session storage.
3. Fetch the account workspace.
   - **If the fetch fails:** keep the guest work on screen and in storage, set status `'error'` with a retry option, and do not load anything.
4. Decide the case, then act.

### Case B: carry over

1. `PUT /api/workspace` with the guest snapshot.
2. **On a 2xx reply:**
   - set the mode to GOOGLE and the status to `'ready'`;
   - **only then** delete `taxsense_session_cache`;
   - show the notice "Your work from this session is now saved to your account."
3. **On any failure** (400 validation error, 401, 429, 5xx, network or timeout):
   - keep the work on screen;
   - **keep the guest copy in storage**;
   - set status `'error'`, with the message "Your work from this session is not saved to your account yet." and a Retry button;
   - keep autosave paused.

   Retry repeats step 1 with the same snapshot.

### Case C: ask the user

A dialog shows the last-updated time and a short summary of each side (for example gross salary, number of uploads). It has three choices:

- **Use this session's work.** `PUT` the guest snapshot, then follow case B steps 2–3.
- **Keep my saved account data.** A second confirmation says "This session's work will be discarded." After confirmation, load the account and delete the guest copy. This is the only path that deletes guest data without a server save, and it requires an explicit user choice.
- **Download this session's work first.** A JSON download of the snapshot; the dialog stays open.

Until the user chooses, autosave stays paused and the guest copy stays in storage. Closing the dialog without choosing keeps the guest work on screen in a "not saved" state.

The "use this session's work" save should send the account version it read (`updatedAt`), so a change from another device is not overwritten. That check depends on B-07 (optimistic concurrency, Phase 5); until then it is last-write-wins.

### Edge cases

- **Sign-in aborted or superseded** (`isActive()` is false): nothing is deleted, and the guest state remains.
- **Tab closed during the save:** the guest copy is still in session storage. A reload of the same tab restores it, and the next sign-in arrives at case C′ (if the save landed) or case B.
- **Incognito guest mode** (no session storage): the same flow using the in-memory snapshot only.
- **Shared computer:** a guest's work is carried into whichever Google account signs in from that tab. Mitigations:
  - the 30-minute guest session limit;
  - the case B notice, which names the account;
  - optionally a confirmation prompt in case B (open decision; not required by the approved direction).
- **Broker statements:** a guest snapshot with `capitalGainsSummary` is rejected by the server today (K11). **F-05 must ship after or together with the K11 fix**, or every broker-statement guest falls into the case B failure path. Under this specification that path is safe (nothing is lost), but they could never save to their account.

## Test cases

### Unit tests: `decideSignInWorkspace`

| ID | Guest | Account | Expected |
|---|---|---|---|
| U1 | defaults | null | load account (A) |
| U2 | defaults | has salary | load account (A) |
| U3 | salary entered | null | carry over (B) |
| U4 | only an uploaded file | null | carry over (B) |
| U5 | only chat beyond the greeting | null | carry over (B) |
| U6 | development demo profiles only | null | load account (A): demo data is not guest work |
| U7 | salary entered | has different data | ask the user (C) |
| U8 | salary entered | equal to the snapshot | already saved (C′) |
| U9 | salary entered | present but all defaults | carry over (B) |

### Sync and store tests (`SessionService` mocked)

| ID | Scenario | Expected |
|---|---|---|
| S1 | Case B, PUT pending | The guest copy is still in session storage; status is `'signing-in'`; no autosave is scheduled |
| S2 | Case B, PUT returns 200 | Store equals the guest snapshot; mode GOOGLE; status `'ready'`; guest copy deleted **after** the PUT resolved (call-order assertion) |
| S3 | Case B, PUT returns 400 | Guest copy kept; store unchanged; status `'error'`; no autosave; Retry sends the identical snapshot |
| S4 | Case B, network error or timeout | Same as S3 |
| S5 | Case B, PUT 401 (session expired mid-flow) | Same as S3, and the user is asked to sign in again; nothing deleted |
| S6 | GET fails | Nothing loaded; guest work on screen and in storage; status `'error'` (regression test for today's ordering bug) |
| S7 | Case C, before a choice | No PUT and no load; guest copy kept; autosave paused |
| S8 | Case C, "use this session's work" + 200 | As S2 |
| S9 | Case C, "keep account", confirmation cancelled | Nothing changes |
| S10 | Case C, "keep account", confirmed | Account loaded; guest copy deleted; no PUT |
| S11 | `isActive()` turns false mid-flow | Nothing deleted, nothing loaded |
| S12 | Autosave timer pending from guest mode when sign-in starts | The timer cannot fire a PUT of empty defaults (the existing re-validation plus the new status) |

### Integration test (Neon test branch, after K11)

| ID | Scenario | Expected |
|---|---|---|
| I1 | PUT of a realistic guest snapshot that includes `capitalGainsSummary` | Accepted; the stored workspace round-trips |

### End-to-end tests (Playwright, Phase 8; Google sign-in mocked)

| ID | Scenario | Expected |
|---|---|---|
| E1 | Guest enters a salary, signs in with a new account, reloads | Salary still present |
| E2 | Same, but the save API is forced to fail | Error banner shown; salary still on screen; Retry succeeds after the API is restored |
| E3 | Account already has data; guest has different data | Dialog shown; each choice behaves as specified |
