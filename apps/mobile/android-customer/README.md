# Al Aina Android customer app

Expo / React Native guest ordering app for the Al Aina platform API.

## Customer features

- Live bilingual menu with search and categories.
- Basket saved on the device, plus live server quotes that are checked again at order creation.
- Pickup, dine-in and configured postal-code delivery checkout. Payment remains pay-at-counter or delivery COD, exactly as configured by the server.
- Private order tracking, eligible pending-order cancellation and feedback after the server marks an order paid and complete.
- Table reservation requests. A request stays pending until staff confirms it.
- With server demo mode enabled, shows conspicuously labelled sample dishes/prices in read-only mode; quote, checkout and reservation submissions are blocked by the API.
- Private order tracking keys and retryable checkout/reservation requests saved with Android secure storage. Customer contact and address details are not kept as a profile.

The app does not include customer accounts/OTP, online payments, push messages, maps, restaurant availability calendars or a staff/driver interface. It uses the existing backend API and does not invent those services locally.

## Brand assets

- The interface bundles Cormorant Garamond for editorial headings, DM Sans for interface text, and Mukta for Hindi text. The selected font files and their OFL license notices are in `assets/fonts/`.
- The charcoal-and-gold launcher icon is a temporary A monogram made for this source build. Replace `assets/icon.png` and `assets/adaptive-icon.png` with owner-approved logo artwork before a public launch; no original logo artwork was supplied with the project brief.
- Menu photography is intentionally omitted until the restaurant provides approved food images. The interface does not use generated dish photography.

The local native build is pinned to Android build-tools 36.0.0 and NDK 28.2.13676358. The NDK override is applied by `plugins/withInstalledNdk.js`, so regenerating the Android project with Expo keeps the same toolchain selection.

## Connect to the backend

Start the platform API first from the repository root:

```powershell
npm install
npm start
```

By default the API serves `http://127.0.0.1:4173` on the development computer. For the Android emulator, set `EXPO_PUBLIC_API_BASE_URL` to `http://10.0.2.2:4173`, which is the emulator's address for the host computer. For a physical phone or a public build, configure an HTTPS reverse proxy and set the URL to that HTTPS origin. The server deliberately refuses an insecure bind beyond loopback.

## Run on Android

Install Node.js 24 or later, Android Studio with its Android SDK and platform tools, and the Java toolchain supported by the selected Expo SDK. Then:

```powershell
cd apps/mobile/android-customer
npm install
$env:EXPO_PUBLIC_API_BASE_URL="http://10.0.2.2:4173"
npx expo start
```

Open the project in an Android emulator from the Expo developer menu, or use a connected Android device with the Expo Go version compatible with this SDK. To generate the native Android project and install a local development build:

```powershell
npx expo prebuild --platform android
npx expo run:android
```

For a reproducible Windows debug APK build, run this from the mobile app folder after installing dependencies and Android Studio:

```powershell
npm run build:debug
```

The script stages the source under `%USERPROFILE%\alaina-build` to keep CMake paths short, builds all four Android ABIs, verifies the package name and signature, then saves `artifacts\al-aina-customer-debug.apk`. Pass `-ApiBaseUrl` after `--` to change the embedded API origin, for example `npm run build:debug -- -ApiBaseUrl https://api.example.com`. The default `http://10.0.2.2:4173` is for an Android emulator reaching an API on the same computer; public/physical-phone builds need an HTTPS API URL. The debug APK uses a development signing key and is for internal testing, not Play Store release.

For an installable, standalone sample app that needs no API or Metro server, build the offline demo preview:

```powershell
npm run build:demo
```

This creates a release-variant APK at `artifacts\al-aina-customer-demo.apk`. It displays invented menu items and sample prices with visible demo labels; ordering and reservation are disabled. It is signed with the Android debug key for internal preview only. Replace the demo data, connect a verified HTTPS API and create a production signing key before store distribution.

To create a preview APK or signed Play Store bundle, set `EXPO_PUBLIC_API_BASE_URL` to the production HTTPS API URL, sign in to an Expo account, and initialize/link this app to an EAS project once with `npx eas-cli build:configure`. Then use `npm run build:preview` for an internal APK or `npm run build:production` for a store bundle. EAS requires an Expo account and may prompt for Android signing credentials. EAS builds stop if the API URL is missing or does not use HTTPS. The app config allows cleartext traffic only for local `http://` development. Do not ship a development or unsigned APK as a store release.

## Important setup

- The menu is intentionally unpublished until the owner checks the original paper menu, names, variants, prices and dietary classifications.
- Keep real delivery closed until the owner enters serviceable postal codes, fees, minimums and accountant-approved tax treatment.
- The first staff owner setup is local-only. Finish it from the website's `/ops` page before publishing the menu.
- Quote, order and reservation submissions need an internet connection to the backend. The app does not claim offline checkout.
- Do not place secrets, private keys or production credentials in `EXPO_PUBLIC_*` variables; Expo embeds those values in the app bundle.
