This is the Drivo driver app, an Expo (SDK 58) React Native app. See README.md and the repository's CLAUDE.md.

- Two screens (sign in, driver), switched in App.tsx. There is no Expo Router.
- It must run in Expo Go: use only modules Expo Go ships (`npx expo install <package>`).
- Maps go through `src/MapView.tsx` (MapLibre in a WebView). No Google or Apple maps.
- Supabase writes go through the same functions as the web driver page (`start_route`, `arrive_stop`, `complete_stop`, `clock_in`, `report_road_alert`, ...).
- Run `npm run typecheck` and `npm run lint` before finishing.
