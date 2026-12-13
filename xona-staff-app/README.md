# Xona Staff Android App (`com.xona.staffapp`)

Companion Android app for **Xona** staff members so incoming AI handoff calls ring reliably like a real phone call—even when the browser tab is closed or the phone screen is locked—and staff talk directly to the customer over two-way WebRTC audio.

## Key Capabilities
- **Same Firebase Auth & Ring Group**: Sign in with your staff account or scan the QR/invite link from the Xona web panel (`স্টাফ` tab).
- **Presence & Availability Sync**: `উপলব্ধ / ব্যস্ত / অফ-ডিউটি` synced every 20s with `tenants/{tenantId}/staff/{uid}` (`lastSeenAt` + `mobileApp` status). Remote device removal from the web panel logs the phone out cleanly.
- **Reliable Incoming Ringing**:
  - Full-screen lock-screen ringing activity (`showWhenLocked` + `turnScreenOn`) with ringtone & vibration.
  - Shows **caller name, number, AI summary, and transfer reason BEFORE answering**.
  - `ConnectionService` (self-managed Android Telecom) where supported, plus high-priority `FullScreenIntent` notification fallback.
  - High-priority FCM wake-up (`XonaStaffMessagingService`) when app is killed + Foreground Service (`StaffPresenceService`) real-time fallback.
- **Exact First-Answer Lock Parity**: Uses an atomic Firestore transaction (`status: ringing -> answered`) on `tenants/{tenantId}/incomingCalls/{callId}`. Across web + Android devices, only one person wins; everyone else stops ringing and sees `"কলটি {name} ধরেছেন"`.
- **Two-Way WebRTC Voice**: Connects to the existing customer handoff signalling (`customerOffer`, `customerIce`, `staffAnswer`, `staffIce`) with mute, speakerphone, DTMF keypad, live timer, honest reconnect banner, and one-tap fallback callback ticket if network drops.
- **Live AI Call Takeover**: View active AI calls and take over atomically.
- **Callback Queue & Today's History**: Ageing labels (`১২ মিনিট আগে`), channel-aware one-tap callback (`096` / `SIM` gateway / phone dialer), outcome notes, and missed-ring alerts when a ring was missed while available.
- **Privacy & Permissions**: Every permission is explained in Bangla before requesting, with honest degraded states if denied. Never records calls unless panel recording is enabled and the customer was informed.

## Build Debug APK (JDK 17 + Android SDK 34)
```bash
cd xona-staff-app
./gradlew testDebugUnitTest assembleDebug
```
Expected APK output:
`xona-staff-app/app/build/outputs/apk/debug/app-debug.apk`

### Optional: Enable Push Wake-Up When App Is Force-Killed (FCM)
1. Download `google-services.json` for Android app `com.xona.staffapp` from Firebase Console (`xonacall`) and place it at `xona-staff-app/app/google-services.json`.
2. Add the Google Services Gradle plugin if you want automatic FCM registration at launch. Without `google-services.json`, the app still rings reliably via its Foreground Service (`StaffPresenceService`) and honors battery optimization exemption.

### Deploy Updated Firestore Rules
Deploy the updated root `firestore.rules` to Firebase project `xonacall` so `mobileApp` device registration/revocation, atomic `ai-takeover`, and fallback callback tickets are permitted:
```bash
firebase deploy --only firestore:rules
```
