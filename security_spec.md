# Mudawwin — Security Specification & Invariants

## Core Data Invariants
1. **Locked Engineer Identity**: Once a user profile sets `identityLocked = true`, `fullName`, `sceNumber`, `phone`, and `identityLocked` are immutable for the engineer. Only the Platform Owner (`isPlatformAdmin()`) can modify those fields.
2. **Server-Only Platform Owner Privilege**: Platform owner authority is resolved strictly in Firestore security rules (`admins/{uid}` + server-side `isBootstrappedOwner()`) and probed via `platformSettings/adminGate`. Zero owner email addresses are embedded in client bundle source code.
3. **Server-Enforced Credit Protection & Anti-Bypass**:
   - A normal user can create a starter trial workspace (`reportCredits == 2`) ONLY during initial onboarding when `users/{uid}` does not yet exist (preventing unlimited free trial workspace minting).
   - A normal user can NEVER increase `workspaces/{wsId}.reportCredits` or modify `planId` / `planName` / `maxMembers` / `subscriptionExpiresAt`.
   - On first report publish (`creditConsumed: false -> true`), `reports/{reportId}` verifies via `getAfter` that `workspaces/{wsId}.reportCredits` decremented by exactly 1, `verifyCode.size() >= 16`, and both `publicReports/{verifyCode}` and `publicVerifications/{verifyCode}` are created atomically.
   - `publicReports/{verifyCode}` `allow create` verifies via `getAfter` that the parent report has `creditConsumed == true` and matching `verifyCode`, preventing unpaid public report creation.
   - `paymentRequests` and `profileChangeRequests` transitions from `approved`/`rejected` are blocked (`existing().status == 'pending'`).
4. **Post-Issuance Client & Property Field Lock**: Once a report has `creditConsumed == true`, all client and property identification fields (`title`, `propertyType`, `city`, `district`, `deedNumber`, `buildingAgeYears`, `areaSqm`, `clientId`, `clientName`, `clientPhone`, `inspectionDate`) are immutable for engineers on both `reports/{reportId}` and `publicReports/{verifyCode}`. Only `isPlatformAdmin()` can update them from the Admin Console.
5. **Minimal Public Verification Isolation**:
   - Verification codes are generated via `crypto.getRandomValues` (80+ bits entropy, length >= 16).
   - Public verification lookup reads `publicVerifications/{verifyCode}` containing ONLY `{ verifyCode, engineerName, firstIssuedAt, isValid }` — zero client name, deed number, property location, or contact details.
   - Public `list` on `publicReports` and `publicVerifications` is forbidden.
6. **Independent Compressed Photo Documents (40 Photos/Defect Cap)**:
   - Photos are stored compressed (`<= 750KB`) in independent Firestore documents under `workspaces/{wsId}/reports/{reportId}/media/{mediaId}` (mirrored to `publicReports/{verifyCode}/media/{mediaId}` on publish), keeping main report/defect docs lightweight, with an enforced cap of 40 photos per defect (`data.photos.size() <= 40`).

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Self-Credit Inflation**: User updates `workspaces/{wsId}` setting `reportCredits: 999`.
2. **Unlimited Trial Minting**: Existing user creates a second workspace with `reportCredits: 2`.
3. **Unpaid Public Report Bypass**: User creates `publicReports/{code}` directly without consuming a credit on the report.
4. **Predictable Short Code Creation**: User publishes a report with a short predictable code (`MDW-123`).
5. **Post-Issuance Report Tampering**: Engineer modifies `clientName`, `deedNumber`, or `title` after `creditConsumed == true`.
6. **Locked Identity Bypass**: Engineer modifies `sceNumber` or `fullName` after `identityLocked == true`.
7. **Self-Approve Bank Transfer / Re-Approve Replay**: User approves a payment request, or admin replays approval on a non-pending request.
8. **Credit Reset Exploit**: User updates `reports/{id}` flipping `creditConsumed` from `true` back to `false`.
9. **Unauthorized Plan Creation**: Non-admin writes to `plans/{id}`, `offers/{id}`, or `platformSettings/*`.
10. **Cross-Workspace Isolation**: User B attempts `get`/`list` on workspace A's reports, defects, media, or clients.
11. **Public Scraping**: Unauthenticated user attempts `list` on `publicReports` or `publicVerifications`.
12. **Photo Cap / Payload Overflow**: Defect written with >40 photos or media doc >750KB.
