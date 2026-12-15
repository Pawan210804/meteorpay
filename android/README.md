# X Pay Android app

A signed Android app with the whole X Pay website bundled inside the APK. It
opens instantly and works on weak networks; the API still comes from Cloudflare.
On every app start (and while it is open) it checks for a newer web build. A new
build is downloaded in the background and used from the next app start, so a
deploy never reloads a screen or clears a half-filled payment form.

- Package: `com.xpay.app`
- API + updates: `https://meteorpay-api.ppt-delhi.workers.dev/`
- Min Android: 6.0 (API 23) · Target: Android 14 (API 34)

## Install on a phone

1. Copy `XPay.apk` to the phone (USB, Google Drive, or send it to yourself).
2. Tap the file. Android asks to allow installs from that app — allow it.
3. If Play Protect says "unsafe app blocked", tap **More details → Install anyway**.
   That warning is normal for any app that is not from the Play Store.

## Update

Web changes need no new APK: the app downloads the new web bundle on its own and
applies it on the next start. Build a new APK only when the icon, name, URL or
Android code changes.

To ship a new APK over the old one:

1. Increase `android:versionCode` in `AndroidManifest.xml` (2, 3, 4 …).
2. Run `build.ps1` again.
3. Install the new APK over the old app. **The signing key must stay the same**,
   or Android will refuse and the user has to uninstall first.

## Build

Deploy the website first (`npm run deploy` in `cf`), then build the APK so the
bundled copy is exactly the live build:

```powershell
cd C:\Users\hp\meteorpay\android
powershell -ExecutionPolicy Bypass -File build.ps1
```

Needs the JDK and Android SDK that are already on this PC:

- JDK 17: `C:\Users\hp\jdk17\jdk-17.0.21.1+2`
- Android SDK: `C:\Users\hp\android-sdk` (build-tools 34.0.0, platform android-34)

No Gradle, no Android Studio, no internet at build time.

## Keep these two files forever

- `xpay-release.jks` — the signing key
- `keystore-password.txt` — its password

Back them up somewhere safe (password manager + a copy off this PC). If they are
lost, you can still build an APK, but it cannot install over the existing app;
every user would have to uninstall first. Both files are kept out of git on purpose.

## Changing the site address

`src/com/xpay/app/MainActivity.java`, the `HOME` constant. Rebuild and bump
`versionCode`.

## What the wrapper handles

- UPI links (`upi://pay?...`) open PhonePe / GPay / Paytm / any UPI app
- `window.open` and `target="_blank"` links (share buttons, Telegram) open in the browser
- File picker for KYC document uploads
- Hardware back button walks the in-app history
