# Xona — AI Voice Call Center

Xona runs as **two completely isolated environments** — **TEST** and **PRODUCTION** — so test calls, test payments, and staging experiments can never mix with real merchants or live data.

---

## 1. Environment Split (Fail-Safe to TEST)

Environment detection happens automatically from `window.location.hostname` (see `src/lib/environment.ts` and `public/widget.js`). There is intentionally **no manual environment switch**.

| Environment | Hostnames | Firebase Project | Visual Indicator |
| --- | --- | --- | --- |
| **PRODUCTION** | `xonacall.web.app`, `xonacall.firebaseapp.com` | `xonacall` | Clean live UI (no badge, no `[TEST]` prefix) |
| **TEST** | `xona-call-test.web.app`, `xona-call-test.firebaseapp.com`, AI Studio preview, `localhost`, any other host | `xona-call-test` | Top amber TEST bar + `[TEST]` in `<title>` on every page (`noindex, nofollow`) |

---

## 2. Isolated Data, Workers & Connections

- **Firebase Auth & Firestore**:
  - Production connects exclusively to Firebase project `xonacall`.
  - TEST (including AI Studio preview) connects exclusively to Firebase project `xona-call-test`.
  - Embeddable `public/widget.js` also selects `xonacall` vs `xona-call-test` from its own script origin hostname.
- **Brain Worker**:
  - Production uses the production Worker (`https://xona.muktasadik8.workers.dev`).
  - TEST defaults to empty (or optional `VITE_TEST_WORKER_URL`) and **explicitly blocks saving or calling** `xona.muktasadik8.workers.dev` so TEST traffic can never reach the production Worker.
- **Super Admin Connections (Masked & Locked per Environment)**:
  - Each environment stores its own separate **Brain Worker**, **PayVerify Store** (`settings/payment` + Super Admin-only `settings/paymentSecrets`), and **XADIK AI Support** (`settings/xadikSupport`) credentials in its own Firebase project.
  - Sensitive keys (`Store Key`, `Webhook Secret`, `XADIK Widget Key`, `XADIK API Key`) are stored strictly in Super Admin-only documents (blocked from merchants in `firestore.rules`) and are masked + locked after save.
  - TEST starts with PayVerify OFF until Super Admin saves the TEST PayVerify store credentials.

---

## 3. GitHub Actions Deployment Flow

Push to `main` **auto-deploys TEST only**. Production is **manual-only (`Run workflow`)** by design.

| Workflow | File | Trigger | Target Project & URL | Required GitHub Secret |
| --- | --- | --- | --- | --- |
| **Deploy TEST (xona-call-test)** | `.github/workflows/firebase-hosting-deploy.yml` | Automatic on `push` to `main` (and manual `workflow_dispatch`) | `xona-call-test` → `https://xona-call-test.web.app` | `FIREBASE_SERVICE_ACCOUNT_XONA_TEST` |
| **Deploy PRODUCTION (xonacall) — Manual Only** | `.github/workflows/deploy-production.yml` | **Manual `workflow_dispatch` only** (requires typing `PRODUCTION`) | `xonacall` → `https://xonacall.web.app` | `FIREBASE_SERVICE_ACCOUNT_XONA` |

### Setting up the TEST GitHub Secret
1. Open Firebase Console → project **`xona-call-test`** → **Project Settings** → **Service accounts** → **Generate new private key**.
2. Ensure the service account has `roles/firebase.admin` (or `roles/firebaserules.admin` + `roles/firebasehosting.admin`) on project `xona-call-test`.
3. In GitHub → **Settings → Secrets and variables → Actions**, add a new repository secret named `FIREBASE_SERVICE_ACCOUNT_XONA_TEST` with the full JSON contents.
4. Keep the existing `FIREBASE_SERVICE_ACCOUNT_XONA` secret strictly for production (`xonacall`).

### How to Release to Production
1. Push your changes to `main` — GitHub Actions automatically deploys them to **`https://xona-call-test.web.app`**.
2. Test thoroughly on `https://xona-call-test.web.app` (verify TEST bar, calls, payments, and connections).
3. Go to GitHub → **Actions** → **Deploy PRODUCTION (xonacall) — Manual Only** → **Run workflow** → type `PRODUCTION` → **Run workflow**.

---

## 4. Seeding TEST Without Touching Production

- **Production (`xonacall`)**: Real merchants, canonical packages (`Starter 100min ৳399`, `Growth 500min ৳1,749`, `Business 2000min ৳5,999`), and saved settings are never overwritten.
- **TEST (`xona-call-test`)**:
  - On first Super Admin sign-in to an empty `xona-call-test` database, Xona automatically seeds the 3 canonical packages and **only** the sandbox test/demo tenants (`xona_public_demo` and `xona_test_shop`).
  - Super Admin Settings in TEST mode also includes a 1-click **"TEST ডেমো টেন্যান্ট সিড করুন"** card (never rendered on production) to re-seed or refresh `xona_public_demo` and `xona_test_shop` at any time.
