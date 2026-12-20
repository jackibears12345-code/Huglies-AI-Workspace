# Huglies AI Workspace Security Specification

## 1. Data Invariants
1. User profile documents at `/users/{userId}` contain PII (`email`), billing metadata (`plan`, `credits`, `stripeCustomerId`), and workspace settings (`workspaceType`). They may only be read or written by the verified owner (`request.auth.uid == userId`).
2. Account creation at `/users/{userId}` is locked to `plan == 'free'` and `credits == 20` with no pre-populated Stripe IDs; updates enforce per-plan credit caps, forbid free-plan credit inflation, and require valid Stripe customer linkage (`cus_...`) for paid plans.
3. Workspace items (`/workspaceItems/{itemId}`) for Docs, Sheets, Slides, and Files belong strictly to `ownerId == request.auth.uid`; `ownerId` and `createdAt` are immutable after creation.
4. Developer projects (`/devProjects/{projectId}`) belong strictly to `ownerId == request.auth.uid`; `ownerId` and `createdAt` are immutable.
5. All subcollections under `/devProjects/{projectId}` (`files`, `records`, `apiRoutes`, `secrets`) enforce the Master Gate checking `get(/databases/$(database)/documents/devProjects/$(projectId)).data.ownerId == request.auth.uid` as well as `ownerId == request.auth.uid` and `projectId == projectId`.
6. Secrets at `/devProjects/{projectId}/secrets/{secretId}` only store server-sealed ciphertext envelopes and masked previews, never plaintext secret values, and are strictly private to the verified project owner.
7. Published apps at `/publishedApps/{slug}` allow public single-document `get` by slug so deployed apps load for visitors, while `list` is restricted to `resource.data.ownerId == request.auth.uid`, and `create`/`update`/`delete` require verified ownership and valid `devProjects/{projectId}` existence.
8. Published runtime records at `/publishedApps/{slug}/runtimeRecords/{recordId}` allow public reads for live published apps and restrict writes strictly to the verified `publishedApps/{slug}` owner.
9. `/publishedSecrets/{slug}` and `/billingEvents/{eventId}` deny all client SDK reads and writes (`allow read, write: if false;`) and are exclusively managed server-side.
10. Video Studio projects (`/videoProjects/{projectId}`) belong strictly to `ownerId == request.auth.uid`; `ownerId` and `createdAt` are immutable, `posterDataUrl` is bounded (`<= 120000` chars), and `durationSec` is restricted to `3..30`.
11. Shared snapshots (`/sharedItems/{shareId}`) allow public single-document `get` by ID, restrict `list` to `resource.data.ownerId == request.auth.uid`, and lock `create`/`update`/`delete` to the verified owner with immutable `shareId`, `ownerId`, `itemType`, and `createdAt`.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read on `/users/user1` -> PERMISSION_DENIED
2. Cross-user read on `/users/otherUser` -> PERMISSION_DENIED
3. Unverified email write on `/users/user1` (`email_verified == false`) -> PERMISSION_DENIED
4. Shadow field injection (`isAdmin: true`) on `/users/user1` -> PERMISSION_DENIED
5. Client-spoofed `plan: 'enterprise'` or `credits: 9999` on `/users/user1` creation -> PERMISSION_DENIED
6. Spoofed `ownerId` on `/workspaceItems/doc1` creation -> PERMISSION_DENIED
7. Client-forged `createdAt` timestamp not equal to `request.time` -> PERMISSION_DENIED
8. Oversized path variable ID (>128 chars or invalid chars) on `/workspaceItems/...` -> PERMISSION_DENIED
9. Changing immutable `ownerId` during `/workspaceItems/doc1` update -> PERMISSION_DENIED
10. Unauthenticated or non-owner `list` query on `/workspaceItems` -> PERMISSION_DENIED
11. Orphaned subcollection write `/devProjects/nonexistent/files/f1` -> PERMISSION_DENIED
12. Secret key name injection with lowercase/spaces (`bad key`) on `/devProjects/p1/secrets/s1` -> PERMISSION_DENIED
13. Public `list` scraping of `/publishedApps` without owner filter -> PERMISSION_DENIED
14. Client read or write on server-only `/publishedSecrets/demo-app` or `/billingEvents/evt_123` -> PERMISSION_DENIED
15. Spoofed `ownerId` or oversized `posterDataUrl` on `/videoProjects/vid1` -> PERMISSION_DENIED
16. Unscoped `list` query on `/videoProjects` without `ownerId` filter -> PERMISSION_DENIED
17. Public `list` scraping on `/sharedItems` without `ownerId` filter -> PERMISSION_DENIED
18. Non-owner update or delete on `/sharedItems/sh_123` -> PERMISSION_DENIED
