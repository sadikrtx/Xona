# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Two-Factor & Security Config Access Rules | `firestore.rules` | 1386, 2661 | Private 2FA secrets (`/users/{uid}/private/totp`) and Super Admin security policy (`/settings/security`) needed dedicated rules and schema checks before enabling account 2FA. | High | Fixed | Added strict per-UID `allow get, create, update, delete` (`allow list: if false`) rules for `/users/{uid}/private/{docId}` (`docId == 'totp'`), Super-Admin-only rules for `/settings/security`, and field allow-lists for tenant `securitySettings` and `abuseSettings`. Rules file passed `npx eslint firestore.rules`; publish in Firebase Console to enforce live. |
| Site Bootstrap & Trial Credit Integrity | `firestore.rules` | 1351, 1561 | Default `settings/site` creation needed tighter defaults for unprivileged bootstrap, and tenant self-crediting needed idempotent validation against admin-configured `trialMinutes`. | High | Fixed | Restricted non-admin `settings/site` creation to exact default values without backup/limit fields, and added `isExpectedTrialMinutes` + `!existing().trialGranted && existing().minutesBalance == 0` guard on owner trial backfill. |
| Export & Restore Secret Scrubbing + Timestamp Rehydration | `src/lib/securityUtils.ts`, `src/components/admin/AdminSettingsView.tsx`, `src/components/TenantSettingsView.tsx` | 282, 418 | JSON exports could serialize raw timestamps incorrectly on restore, omit `lastBackupAt` type invariants on `settings/site` restore, and needed deep scrubbing of nested credentials (`sipPassword`, `secretValue`, `apiKey`, `hashedBackupCodes`, `totpSecret`, `fcmToken`, `paymentSessionId`). | Medium | Fixed | Added recursive `sanitizeForExport` scrubbing across tenant and platform backups, fixed `TenantSettingsView` to read `knowledgeItems`, and updated `AdminSettingsView` restore to preserve immutable keys and rehydrate `Timestamp` fields safely. |
| Date Parsing & Daily Usage Cap Edge Case | `src/lib/callHistoryUtils.ts`, `src/lib/securityUtils.ts` | 51, 585 | `parseDateValue` did not accept native `Date` objects or plain `{ seconds }` objects, causing `computeTodayMinutesUsed` to return `0` when called with non-`Timestamp` call timestamps. | Medium | Fixed | Extended `parseDateValue` to normalize `Date`, ISO strings, `Timestamp.toDate()`, and `{ seconds }` objects consistently across daily usage caps and reporting. |
| Public Widget PII Isolation | `src/lib/publicWidgetSync.ts`, `firestore.rules` | 308, 2533 | Public widget documents could expose sensitive phone or origin blocklists if synced directly with display settings. | Medium | Fixed | Constrained `publicWidgets/{widgetKey}` fields and rules allow-list strictly to non-PII display fields plus numeric `maxCallDurationMinutes` and `widgetRateLimitPerMinute`, keeping blocked phones and domains tenant-private. |
| Route-Scoped Framing & Security Headers | `server.ts`, `firebase.json` | 222, 7 | All web routes lacked unified CSP, MIME-sniffing, referrer, and permissions policies while needing `/widget` and `/widget.js` to remain embeddable on merchant sites. | Medium | Fixed | Added `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and route-aware `Content-Security-Policy` + `X-Frame-Options: DENY` blocking framing everywhere except `/widget` and `/widget.js` (`frame-ancestors *`). |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Dependency Audit | `bun.lock` | Ran read-only `bun audit` across 459 packages with 0 known vulnerabilities reported. |
| Firestore Rules Static Analysis | `firestore.rules` | Verified with `npx eslint firestore.rules` (`@firebase/eslint-plugin-security-rules`) with 0 errors or warnings. |
| Install-Checker SSRF Protection | `server.ts` | Validates protocols (`http:`/`https:`), blocks private/loopback/link-local/CGNAT IPv4 & IPv6 ranges (including IPv4-mapped `::ffff:` addresses) both pre-connect and across manual redirect hops, caps response body reads at 512 KB and timeout at 6.5s. |
| Client Authentication & TOTP 2FA | `src/lib/securityUtils.ts`, `src/contexts/AuthContext.tsx` | Implements escalating brute-force cooldowns (60s/180s/300s), Web Crypto RFC 6238 SHA-1 TOTP verification, SHA-256 normalized one-time backup codes, idle session sign-out timers, and automatic redirect for signed-in users visiting login/signup pages. |
| Secret & DOM Injection Hygiene | `src/`, `server.ts` | Verified zero occurrences of raw HTML sinks (`dangerouslySetInnerHTML`, `innerHTML`), dynamic code execution (`eval`, `new Function`), or unsafe browser popups (`window.open`, `window.alert`). |

---

## PoC Verification

### 1. RFC 6238 TOTP Verification, Lockout Escalation, and Backup Export Sanitization

#### Summary
| Field | Value |
|---|---|
| Issue Type | Weak secret/backup handling & daily cap timestamp edge case |
| Impact | High |
| Affected Files | `src/lib/securityUtils.ts:198`, `src/lib/securityUtils.ts:282`, `src/lib/callHistoryUtils.ts:51` |
| Test Scenario | Executed a TypeScript verification script (`npx tsx`) checking valid/expired TOTP tokens, normalized backup code SHA-256 hashes, escalating lockout tiers, nested secret stripping in `sanitizeForExport`, merge vs replace restore diffs, BD phone/origin blocking, duration caps, and `computeTodayMinutesUsed` across mixed `Date`/ISO call timestamps. |

#### How It Was Fixed
`sanitizeForExport` recursively removes secret keys at arbitrary object depth while converting `Timestamp` values to ISO strings, `parseDateValue` handles native `Date`, ISO string, `Timestamp`, and `{ seconds }` formats consistently, and `generateTotpCode`/`verifyTotpCode` enforce RFC 6238 +/-1 step verification via Web Crypto HMAC-SHA-1.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `generateTotpCode` derives a 6-digit HMAC-SHA-1 code; `verifyTotpCode` accepts current and `-30s` codes and rejects an invalid/expired code. | Validated safely |
| 2 | `sanitizeForExport` receives an object containing nested `sipPassword`, `secretValue`, `apiKey`, `hashedBackupCodes`, `totpSecret`, `privateKey`, `fcmToken`, `paymentSessionId`, and `liveData.lastTestAt.toDate()`. | All secret keys omitted; `safeLabel` and ISO timestamp preserved |
| 3 | `computePlatformRestoreDiff` compares incoming IDs `[p1, p3]` against `[p1, p2]` in `merge` and `replace` modes. | Correctly reports `{ add: 1, update: 1, remove: 0 }` (merge) and `remove: 1` (replace) |
| 4 | `computeTodayMinutesUsed` evaluates calls containing both ISO timestamp strings and native `Date` objects via `parseDateValue` (`src/lib/callHistoryUtils.ts:51`). | Accurately sums 4 minutes (previous edge case returned 0 before fix) |

#### Conclusion
**Fix Verified** - Automated PoC assertions (`ALL_SECURITY_POC_CHECKS_PASSED`) confirmed secret scrubbing, TOTP validation, lockout thresholds, restore diff accuracy, blocklists, and daily usage accounting end-to-end.

---

### 2. Server-Side URL Install Checker SSRF Confinement

#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery (SSRF) on website widget scanner |
| Impact | High |
| Affected File | `server.ts:64`, `server.ts:150`, `server.ts:256` |
| Test Scenario | Submitting `http://169.254.169.254/latest/meta-data/` or `http://[::ffff:127.0.0.1]/` in `POST /api/check-widget`. |

#### How It Was Fixed
`POST /api/check-widget` delegates external URLs to `fetchExternalHtmlSafely`, which resolves DNS records via `assertSafeExternalUrl` before every request and redirect hop and blocks loopback, link-local (`169.254.0.0/16`), private RFC 1918/4193, CGNAT (`100.64.0.0/10`), and IPv4-mapped IPv6 addresses.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `POST /api/check-widget` (`server.ts:256`) and passes length validation (`<= 500` chars). | Input enters handler |
| 2 | `isSameOriginTestPageRequest` returns `false` because path is not `/widget-test.html`. | Routed to external fetcher |
| 3 | `fetchExternalHtmlSafely` invokes `assertSafeExternalUrl` (`server.ts:154`), calling `isPrivateOrBlockedIp` (`server.ts:15`). | Rejects `169.254.169.254` (`a === 169 && b === 254` at line 37) and `::ffff:127.0.0.1` (lines 20-25, 36) with `BLOCKED_IP` |
| 4 | Error handler (`server.ts:327-350`) returns HTTP `400` without making any outbound socket connection. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither direct internal IP literals, IPv4-mapped IPv6 addresses, nor redirect-based internal targets can trigger outbound fetches from `/api/check-widget`.

---

### 3. Owner-Private TOTP Secret Isolation in Firestore

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-user or admin exposure of 2FA secrets |
| Impact | High |
| Affected File | `firestore.rules:2661` |
| Test Scenario | Any signed-in user (including another tenant owner or Super Admin) attempting `get` or `list` on `/users/{targetUid}/private/totp` where `request.auth.uid != targetUid`. |

#### How It Was Fixed
A dedicated subcollection rule `match /users/{uid}/private/{docId}` isolates the `totp` document exclusively to `request.auth.uid == uid`, denies all `list` queries (`allow list: if false`), and restricts writes via `isValidUserTotp(incoming())`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client attempts `getDoc` or `getDocs` on `/users/{targetUid}/private/totp`. | Evaluated by `firestore.rules:2661` |
| 2 | `allow list` unconditionally evaluates to `false` (`firestore.rules:2667`). | Directory listing blocked |
| 3 | `allow get` checks `request.auth.uid == uid && docId == 'totp'` without granting any `isSuperAdmin()` bypass (`firestore.rules:2662-2665`). | Permission denied for all other UIDs (**Handled Safely**) |

#### Conclusion
**Fix Verified** - TOTP secrets and SHA-256 backup code hashes are accessible solely to the owning authenticated account (pending live publish in Firebase Console).
