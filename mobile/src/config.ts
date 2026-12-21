// Where the app talks to. Override with EXPO_PUBLIC_* variables when running
// against another Supabase project or a local web server.

export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "https://mmizqlgbaukjnekrpnvd.supabase.co";

// The public (anon) key. It is safe in an app: row level security decides what each person can read.
export const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1taXpxbGdiYXVram5la3JwbnZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4MTg4OTcsImV4cCI6MjExMzM5NDg5N30.sj8rlEyevZzJbBmkLwVO346N0vwHcJqJdVN4ymsTUmQ";

/** The Drivo web app: navigation (road router with traffic) and password resets. */
export const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "https://drivo.kaitechfj.com";

/** MapProvider: same default as the Android app. No Google or Apple maps. */
export const MAP_STYLE_URL = process.env.EXPO_PUBLIC_MAP_STYLE_URL ?? "https://tiles.openfreemap.org/styles/liberty";
