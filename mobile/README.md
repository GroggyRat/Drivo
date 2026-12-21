# Drivo driver app (Expo)

The driver app for iPhone (and Android), built with Expo. It does what the
web driver page does, in an app:

- Sign in with the driver account the company made.
- Today's run, Start route, Arrived, proof of delivery (photo and signature).
- Turn-by-turn directions from Drivo's own road router, spoken aloud.
- Live traffic: every minute it checks for a faster way and offers it ("Take faster route" or "Keep my route").
- Speed and the company's speed limit, with the reading in red when over.
- Road alerts (when the company has the add-on).
- Clock in and out, live position for the dispatcher, GPS batches every 30 seconds.

Maps are MapLibre in a WebView with our own tile style (`EXPO_PUBLIC_MAP_STYLE_URL`).
No Google or Apple maps.

## Run it on an iPhone (no Apple developer account)

1. Install the free **Expo Go** app from the App Store on the iPhone.
2. On a computer with Node.js 20 or newer:

   ```
   git clone https://github.com/GroggyRat/Drivo.git
   cd Drivo
   git checkout claude/stoic-sagan-1orphd
   cd mobile
   npm install
   npx expo start
   ```

3. Scan the QR code in the terminal with the iPhone camera. It opens in Expo Go.
   The phone and computer must be on the same Wi-Fi. If they are not, use
   `npx expo start --tunnel`.

Sign in with a **driver** account. Owners and admins plan routes on the website.

## Limits in Expo Go

- Location is shared only while Drivo is open on screen (the app keeps the screen on while on shift).
  Sharing in the background needs a proper build.
- The app runs from the computer; close `expo start` and the phone loses it.

## A real iPhone app (TestFlight or App Store)

Needs an Apple Developer account (USD 99 a year) and an Expo account:

```
npx eas-cli@latest login
npx eas-cli@latest build -p ios --profile production
npx eas-cli@latest submit -p ios
```

## Settings

| Variable | Default |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | the Drivo Supabase project |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | its public anon key |
| `EXPO_PUBLIC_WEB_URL` | https://drivo.kaitechfj.com |
| `EXPO_PUBLIC_MAP_STYLE_URL` | https://tiles.openfreemap.org/styles/liberty |

## Checks

```
npm run typecheck
npm run lint
```
