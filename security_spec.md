# Xona Firestore Security Specification

## 1. Data Invariants
1. **Strict Tenant Isolation**: A signed-in tenant owner may only read their own `tenants/{tenantId}` document (`existing().ownerUid == request.auth.uid`) and their own `users/{uid}` document (`request.auth.uid == uid`). No cross-tenant reads or writes are permitted.
2. **Super Admin Authorization**: Super Admin access is determined solely by checking whether `request.auth.token.email` is present in `settings/superAdmins.emails`. If `settings/superAdmins` does not exist, nobody is a Super Admin. Non-admin users cannot read `settings/superAdmins` (PII isolation).
3. **Immutable Ownership & Billing Protection**: On tenant signup, `plan` must be `'trial'`, `minutesBalance` must be `0`, `status` must be `'active'`, `todayCalls` and `totalCalls` must be `0`, and `createdAt` must equal `request.time`. Tenant owners cannot modify `plan`, `minutesBalance`, `status`, `ownerUid`, `tenantId`, or `createdAt` after creation.
4. **Atomic User-Tenant Link**: Creating `users/{uid}` requires `uid == request.auth.uid`, `role == 'owner'`, and verifies via `getAfter(/databases/$(database)/documents/tenants/$(incoming().tenantId)).data.ownerUid == request.auth.uid` that the referenced tenant belongs to the creator.
5. **Settings Integrity**: `settings/site` is publicly readable so the landing page and document title show the current `siteName`. Any signed-in user may initialize `settings/site` ONLY if it does not yet exist and ONLY with `siteName == 'Xona'` (unless Super Admin). Updates to `settings/site`, `settings/plans`, and `settings/superAdmins` are restricted to Super Admins.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Cross-Tenant Read**: Tenant A tries `getDoc(/tenants/tenantB)`.
2. **Unfiltered Tenant List**: Tenant A tries `getDocs(/tenants)` without `where('ownerUid', '==', uidA)`.
3. **Free Minutes Injection on Signup**: New user creates `/tenants/{id}` with `minutesBalance: 5000`.
4. **Plan Escalation on Signup**: New user creates `/tenants/{id}` with `plan: 'business'`.
5. **Owner Billing Tampering**: Tenant A updates `/tenants/tenantA` with `{ minutesBalance: 9999 }`.
6. **Shadow Ghost Field**: Tenant A updates `/tenants/tenantA` with `{ businessName: 'New', isSuperAdmin: true }`.
7. **Owner UID Spoofing**: User A creates `/tenants/{id}` with `ownerUid: 'uidB'`.
8. **Foreign Tenant Link**: User A creates `/users/uidA` with `tenantId: 'tenantB'` (owned by User B).
9. **Role Self-Escalation**: User A updates `/users/uidA` with `{ role: 'admin' }` or creates with `role: 'staff'`.
10. **Super Admin List Snooping**: Non-admin user tries `getDoc(/settings/superAdmins)`.
11. **Site Hijack**: Non-admin user tries to update `/settings/site` to `{ siteName: 'Hacked' }`.
12. **Oversized ID / String Poisoning**: User creates `/tenants/{150-char-id}` or sets `businessName` to a 500-character string.
