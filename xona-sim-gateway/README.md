# Xona SIM Gateway (Android Companion App)

Kotlin + Jetpack Compose companion app for pairing an Android phone's SIM with a Xona tenant panel (`xonacall`).

## Honest Capabilities & Limits
- Android does **not** allow apps to inject AI voice into a standard SIM call or stream SIM call audio to a browser.
- **What this app does:**
  1. Auto-dials valid Bangladesh mobile numbers (`01[3-9]XXXXXXXX`) commanded by the paired Xona panel (staff talks on the handset).
  2. Detects incoming and missed SIM calls in real time and reports them to the panel (missed calls automatically create a `callbackTickets` entry).
  3. One-tap callback from recent missed calls & in-call customer context overlay card.
  4. Logs call outcomes (`completed`, `no-answer`, `busy`, `missed`, duration) to `tenants/{tenantId}/calls` with `channel: "SIM"` and `minutesUsed: 0`.
- **For AI voice on a phone number:** use a `096` IPTSP number in the Xona panel, or forward calls from your SIM to your `096` number.
- **Safety & Privacy:** Never requests `READ_SMS`, `READ_CONTACTS`, or `RECORD_AUDIO`. Enforces pause switch, one-call-at-a-time busy state, and configurable daily dial limit.

## Build Debug APK
```bash
cd xona-sim-gateway
./gradlew testDebugUnitTest assembleDebug
```
Output APK: `app/build/outputs/apk/debug/app-debug.apk`
