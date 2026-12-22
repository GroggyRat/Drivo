import type { RealtimeChannel } from "@supabase/supabase-js";
import { randomUUID } from "expo-crypto";
import { useKeepAwake } from "expo-keep-awake";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Linking, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WEB_URL } from "./config";
import { formatDistance, formatTime, todayIn } from "./format";
import { haversine, type LngLat } from "./geo";
import { KindIcon, LimitSign, LogoMark, TurnIcon } from "./icons";
import { MapView, type MapLine, type MapMarker } from "./MapView";
import { decodePolyline6, estimateKmh, nextManeuver, type NavStep, type SpeedSample } from "./navigation";
import { ProofForm } from "./ProofForm";
import { nearestAhead, ROAD_ALERT_KINDS, ROAD_ALERT_LABEL, ROAD_ALERT_MARKER, ROAD_ALERT_TONE, useRoadAlerts, type RoadAlert, type RoadAlertKind } from "./roadAlerts";
import { supabase } from "./supabase";
import { colors } from "./theme";
import { Button, Card, Notice, styles, Text } from "./ui";

export type Driver = { userId: string; tenantId: string; tenantName: string; driverName: string; timeZone: string; roadAlerts: boolean; loadUnit: string };

type Stop = {
  id: string;
  sequence: number;
  status: string;
  planned_eta: string | null;
  location: { id: string; name: string; lon: number; lat: number; landmark_directions: string | null };
  order: { id: string; reference: string; customer_name: string; cartons: number; invoice_pdf_path: string | null; customer: { phone: string | null } | null } | null;
};
type Route = {
  id: string;
  name: string | null;
  status: string;
  vehicle_id: string | null;
  geometry_geojson: { type: "LineString"; coordinates: LngLat[] } | null;
  depot: { name: string; lon: number; lat: number };
  route_stops: Stop[];
};
type Shift = { clock_in_here: boolean; tracking: boolean; shift: { id: string; source: string; started_at: string } | null };
type Fix = { position: LngLat; accuracy: number; heading: number | null; at: number; kmh: number };
/** The route the driver is following: line, turns, and (from Drivo's road graph) its edges and traffic delay. */
type Nav = { stopId: string; line: LngLat[]; steps: NavStep[]; fetchedAt: number; parts: [number, number, number][] | null; delayS: number };
/** A faster way to the same stop, found because of traffic, waiting for the driver to accept. */
type Offer = { stopId: string; nav: Nav; savesS: number };

const ROUTE_COLUMNS =
  "id, name, status, vehicle_id, geometry_geojson, depot:depots(name, lon, lat), " +
  "route_stops(id, sequence, status, planned_eta, location:locations(id, name, lon, lat, landmark_directions), " +
  "order:orders(id, reference, customer_name, cartons, invoice_pdf_path, customer:customers(phone)))";

const OPEN = ["scheduled", "arrived"];

function say(text: string) {
  Speech.speak(text, { language: "en-GB" });
}

function KeepAwake() {
  useKeepAwake("drivo-shift");
  return null;
}

export function DriverScreen({ driver, onSignOut }: { driver: Driver; onSignOut: () => void }) {
  const { userId, tenantId, tenantName, driverName, timeZone, roadAlerts, loadUnit } = driver;
  const insets = useSafeAreaInsets();
  const [shift, setShift] = useState<Shift | null>(null);
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [geoError, setGeoError] = useState<string | null>(null);
  const [nav, setNav] = useState<Nav | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [follow, setFollow] = useState(true);
  const [voice, setVoice] = useState(true);
  const [lastUpload, setLastUpload] = useState<number | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState<{ id: string; kind: RoadAlertKind } | null>(null);
  const [openAlert, setOpenAlert] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [signing, setSigning] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    const [s, r] = await Promise.all([
      supabase.rpc("my_shift", { p_tenant_id: tenantId }),
      supabase.from("routes").select(ROUTE_COLUMNS).eq("tenant_id", tenantId).eq("driver_id", userId).eq("route_date", todayIn(timeZone)).in("status", ["sent", "in_progress", "completed"]),
    ]);
    if (s.error || r.error) {
      setError("Could not load today's run. Check your signal and try again.");
      return;
    }
    setError(null);
    setShift(s.data as Shift);
    setRoutes((r.data ?? []) as unknown as Route[]);
  }, [tenantId, userId, timeZone]);

  useEffect(() => {
    // Loading from Supabase on mount; the state updates happen after the awaits.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = setInterval(load, 60_000);
    const sub = AppState.addEventListener("change", (st) => st === "active" && void load());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [load]);

  const route = useMemo(() => routes?.find((r) => r.status === "in_progress") ?? routes?.find((r) => r.status === "sent") ?? routes?.[0] ?? null, [routes]);
  const stops = useMemo(() => [...(route?.route_stops ?? [])].sort((a, b) => a.sequence - b.sequence), [route]);
  const next = stops.find((s) => OPEN.includes(s.status)) ?? null;
  const after = next ? stops.find((s) => s.sequence > next.sequence && OPEN.includes(s.status)) : null;
  const tracking = Boolean(shift?.tracking);

  // ---- Location: watch while the app is open; share while on shift. ----
  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let stopped = false;
    const recent: SpeedSample[] = [];
    let smoothed = 0;
    let lastAt = 0;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        setGeoError("Location is off for Drivo. In Settings, Drivo (or Expo Go), Location, choose While Using the App.");
        return;
      }
      if (stopped) return;
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
        (p) => {
          setGeoError(null);
          if (p.timestamp <= lastAt) return; // a repeated, cached fix
          lastAt = p.timestamp;
          const position: LngLat = [p.coords.longitude, p.coords.latitude];
          const accuracy = p.coords.accuracy ?? 999;
          // iOS reports -1 when it has no speed.
          const deviceSpeed = p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed : null;
          const kmh = estimateKmh(recent, { position, at: p.timestamp, accuracy }, deviceSpeed);
          // Light smoothing only: a heavier average lagged several km/h behind when speeding up.
          if (kmh != null) smoothed = kmh < 3 ? 0 : smoothed === 0 ? kmh : smoothed * 0.25 + kmh * 0.75;
          const heading = p.coords.heading != null && p.coords.heading >= 0 ? p.coords.heading : null;
          setFix({ position, accuracy, heading, at: p.timestamp, kmh: smoothed });
        },
        () => setGeoError("Waiting for a GPS signal."),
      );
      if (stopped) sub.remove();
    })();
    return () => {
      stopped = true;
      sub?.remove();
    };
  }, []);

  // Live position for the dispatcher's map (Realtime Broadcast) and GPS batches for the day's record.
  const channel = useRef<RealtimeChannel | null>(null);
  const buffer = useRef<(number | null)[][]>([]);
  const lastBroadcast = useRef(0);
  const joined = useRef(false);
  useEffect(() => {
    if (!tracking) return;
    const ch = supabase.channel(`tenant:${tenantId}`);
    channel.current = ch;
    ch.subscribe((status) => {
      joined.current = status === "SUBSCRIBED";
    });
    return () => {
      channel.current = null;
      joined.current = false;
      void supabase.removeChannel(ch);
    };
  }, [tracking, tenantId]);

  useEffect(() => {
    if (!fix || !tracking || fix.accuracy > 100) return;
    const kmh = fix.kmh;
    buffer.current.push([fix.at, +fix.position[0].toFixed(6), +fix.position[1].toFixed(6), Math.round(fix.accuracy), +(kmh / 3.6).toFixed(2), fix.heading != null ? Math.round(fix.heading) : null]);
    if (buffer.current.length > 5000) buffer.current = buffer.current.slice(-5000);
    if (fix.at - lastBroadcast.current >= 3000 && channel.current) {
      lastBroadcast.current = fix.at;
      const payload = { driver_id: userId, lon: fix.position[0], lat: fix.position[1], speed_kmh: Math.round(kmh), heading: fix.heading, at: new Date(fix.at).toISOString() };
      // Over the open connection once joined; until then (or if it never joins) as an explicit REST call.
      if (joined.current) void channel.current.send({ type: "broadcast", event: "position", payload });
      else void channel.current.httpSend("position", payload);
    }
  }, [fix, tracking, userId]);

  const vehicleId = route?.vehicle_id ?? null;
  const upload = useCallback(async () => {
    const points = buffer.current;
    if (!points.length) return;
    buffer.current = [];
    const { error: e } = await supabase.from("gps_batches").insert({
      id: randomUUID(),
      tenant_id: tenantId,
      driver_id: userId,
      vehicle_id: vehicleId,
      recorded_from: new Date(points[0][0]!).toISOString(),
      recorded_to: new Date(points[points.length - 1][0]!).toISOString(),
      point_count: points.length,
      points,
    });
    if (e) buffer.current = [...points, ...buffer.current].slice(-5000);
    else setLastUpload(Date.now());
  }, [tenantId, userId, vehicleId]);

  useEffect(() => {
    if (!tracking) return;
    const t = setInterval(upload, 30_000);
    const sub = AppState.addEventListener("change", (st) => st !== "active" && void upload());
    return () => {
      clearInterval(t);
      sub.remove();
      void upload();
    };
  }, [tracking, upload]);

  // ---- Directions to the next stop from Drivo's road router, with live traffic. ----
  const navStopId = route?.status === "in_progress" && next ? next.id : null;
  const fixRef = useRef<Fix | null>(null);
  useEffect(() => {
    fixRef.current = fix;
  }, [fix]);
  const navInFlight = useRef(false);
  const nextLon = next?.location.lon, nextLat = next?.location.lat;
  /** Directions from here to the next stop. With `compare`, a check for a faster route: offered, not switched to. */
  const fetchNav = useCallback(async (compare?: Nav) => {
    const f = fixRef.current;
    if (!navStopId || nextLon == null || nextLat == null || !f || navInFlight.current) return;
    navInFlight.current = true;
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      const res = await fetch(`${WEB_URL}/api/navigation/route`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          locations: [{ lat: f.position[1], lon: f.position[0] }, { lat: nextLat, lon: nextLon }],
          drivo: compare?.parts ? { compare: compare.parts } : {},
        }),
      }).catch(() => null);
      if (!res?.ok) return;
      const body = await res.json();
      const r = body.routes?.[0];
      if (!r) return;
      const steps: NavStep[] = r.legs[0].steps.map((s: { maneuver: { location: LngLat; instruction: string; type: string; modifier?: string }; distance: number }) => ({
        location: s.maneuver.location, instruction: s.maneuver.instruction, type: s.maneuver.type, modifier: s.maneuver.modifier ?? null, distance: s.distance,
      }));
      const fresh: Nav = { stopId: navStopId, line: decodePolyline6(r.geometry), steps, fetchedAt: Date.now(), parts: body.drivo?.parts ?? null, delayS: body.drivo?.delayS ?? 0 };
      if (!compare) {
        setNav(fresh);
        setOffer(null);
        return;
      }
      const faster = body.drivo?.faster as { savesS: number } | null | undefined;
      if (faster) setOffer({ stopId: navStopId, nav: fresh, savesS: faster.savesS });
      else setNav((n) => (n && n.stopId === navStopId ? { ...n, delayS: body.drivo?.delayS ?? n.delayS, fetchedAt: Date.now() } : n));
    } finally {
      navInFlight.current = false;
    }
  }, [navStopId, nextLon, nextLat]);

  // Say it once when a faster route is found.
  const offerSaves = offer?.savesS;
  useEffect(() => {
    if (offerSaves == null || !voice) return;
    say(`Faster route found. It saves about ${Math.max(1, Math.round(offerSaves / 60))} minutes.`);
  }, [offerSaves, voice]);

  // Every minute on the way to a stop, look again with the latest traffic.
  const navRef = useRef<Nav | null>(null);
  useEffect(() => {
    navRef.current = nav;
  }, [nav]);
  useEffect(() => {
    if (!navStopId) return;
    const t = setInterval(() => {
      const current = navRef.current;
      if (current && current.stopId === navStopId && current.parts && Date.now() - current.fetchedAt > 45_000) void fetchNav(current);
    }, 60_000);
    return () => clearInterval(t);
  }, [navStopId, fetchNav]);

  const offRoute = useMemo(() => {
    if (!nav || !fix) return false;
    let best = Infinity;
    for (let i = 0; i < nav.line.length; i += 2) best = Math.min(best, haversine(nav.line[i], fix.position));
    return best > 80;
  }, [nav, fix]);
  const haveFix = Boolean(fix);
  useEffect(() => {
    if (!navStopId || !haveFix) return;
    if (!nav || nav.stopId !== navStopId || (offRoute && Date.now() - nav.fetchedAt > 20_000)) void fetchNav();
  }, [navStopId, haveFix, nav, offRoute, fetchNav]);

  const step = nav && fix && nav.stopId === navStopId ? nextManeuver(nav.steps, fix.position) : null;

  // Spoken directions.
  const spoken = useRef(new Set<string>());
  useEffect(() => {
    if (!voice || !step) return;
    const once = (key: string, text: string) => {
      if (spoken.current.has(key)) return;
      spoken.current.add(key);
      say(text);
    };
    const k = `${nav?.fetchedAt}-${step.index}`;
    const text = step.instruction.charAt(0).toLowerCase() + step.instruction.slice(1);
    if (step.distanceM > 250 && step.distanceM < 350) once(`${k}-300`, `In 300 metres, ${text}.`);
    if (step.distanceM <= 70) once(`${k}-now`, `${step.instruction}.`);
  }, [step, voice, nav?.fetchedAt]);

  // ---- Speed limit where the driver is (the company's zones and limits). ----
  const limitAt = useRef<{ position: LngLat; at: number } | null>(null);
  useEffect(() => {
    if (!fix || fix.accuracy > 100) return;
    const last = limitAt.current;
    if (last && haversine(last.position, fix.position) < 100 && fix.at - last.at < 120_000) return;
    limitAt.current = { position: fix.position, at: fix.at };
    void supabase.rpc("speed_limit_at", { p_tenant_id: tenantId, p_lon: fix.position[0], p_lat: fix.position[1] }).then(({ data }) => {
      const row = (data as { limit_kmh: number }[] | null)?.[0];
      if (row) setLimit(row.limit_kmh);
    });
  }, [fix, tenantId]);

  // ---- Road alerts: hazards, police checkpoints and speed cameras from other drivers. ----
  const road = useRoadAlerts(roadAlerts, tenantId, fix?.position ?? null);
  const ahead = useMemo(() => nearestAhead(road.alerts, fix?.position ?? null), [road.alerts, fix]);
  const opened = road.alerts.find((a) => a.id === openAlert) ?? null;
  const warned = useRef(new Set<string>());
  useEffect(() => {
    if (!ahead || warned.current.has(ahead.alert.id)) return;
    warned.current.add(ahead.alert.id);
    if (voice) say(`${ROAD_ALERT_LABEL[ahead.alert.kind]} reported, ${Math.max(50, Math.round(ahead.distanceM / 50) * 50)} metres away.`);
  }, [ahead, voice]);
  const reportAlert = async (kind: RoadAlertKind) => {
    if (!fix) return;
    setBusy("report");
    setError(null);
    const res = await road.report(kind, fix.position);
    setBusy(null);
    setReporting(false);
    if (res.error || !res.alert) setError(res.error ?? "Could not send the report. Check your signal.");
    else setReported({ id: res.alert.id, kind });
  };
  const voteAlert = async (id: string, stillThere: boolean) => {
    setBusy("vote");
    const res = await road.vote(id, stillThere);
    setBusy(null);
    if (res.error) setError(res.error);
    if (!stillThere) setOpenAlert(null);
    if (reported?.id === id) setReported(null);
  };

  // ---- Actions ----
  const act = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(label);
    setError(null);
    try {
      const { error: e } = await fn();
      if (e) setError(e.message);
      await load();
    } finally {
      setBusy(null);
    }
  };

  const openInvoice = async (path: string) => {
    const { data, error: e } = await supabase.storage.from("invoices").createSignedUrl(path, 300);
    if (e || !data) {
      setError("Could not open the invoice. Check your signal.");
      return;
    }
    await Linking.openURL(data.signedUrl);
  };

  const signOut = async () => {
    await upload();
    await supabase.auth.signOut();
    onSignOut();
  };

  // ---- Map ----
  const markers: MapMarker[] = useMemo(() => {
    const list: MapMarker[] = stops.map((s) => ({
      id: s.id, position: [s.location.lon, s.location.lat], text: String(s.sequence),
      kind: OPEN.includes(s.status) ? (s.id === next?.id ? "selected" : "stop") : "done",
    }));
    if (route) list.push({ id: "depot", position: [route.depot.lon, route.depot.lat], text: "D", kind: "depot" });
    for (const a of road.alerts) list.push({ id: `road-${a.id}`, position: [a.lon, a.lat], kind: ROAD_ALERT_MARKER[a.kind], clickable: true });
    if (fix) list.push({ id: "me", position: fix.position, kind: "vehicle", heading: fix.heading != null ? Math.round(fix.heading / 5) * 5 : null });
    return list;
  }, [stops, route, fix, next?.id, road.alerts]);
  const lines: MapLine[] = useMemo(() => {
    if (nav && nav.stopId === navStopId) return [{ id: "nav", coordinates: nav.line, width: 6 }];
    if (route?.geometry_geojson) return [{ id: "route", coordinates: route.geometry_geojson.coordinates, opacity: 0.5 }];
    return [];
  }, [nav, navStopId, route]);
  // Move the followed map only every few metres, so the WebView is not redrawn on every fix.
  const followAt = follow && fix ? ([+fix.position[0].toFixed(5), +fix.position[1].toFixed(5)] as LngLat) : null;

  const gpsLive = fix != null && now - fix.at <= 15000;
  const done = stops.filter((s) => !OPEN.includes(s.status)).length;
  const toNext = next && fix ? haversine(fix.position, [next.location.lon, next.location.lat]) : null;
  const shownAlert: RoadAlert | null = opened ?? ahead?.alert ?? null;
  const over = gpsLive && limit != null && fix != null && fix.kmh > limit + 2;

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      {tracking && <KeepAwake />}
      <View style={{ backgroundColor: colors.navy, paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
          <LogoMark size={28} />
          <View style={{ flexShrink: 1 }}>
            <Text weight="semibold" numberOfLines={1} style={{ color: colors.white }}>{tenantName}</Text>
            <Text size={12} numberOfLines={1} style={{ color: "rgba(255,255,255,0.75)" }}>{driverName}</Text>
          </View>
        </View>
        <Button kind="onDark" small title="Sign out" onPress={() => void signOut()} />
      </View>

      <ScrollView
        scrollEnabled={!signing}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: insets.bottom + 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >
        {error && <Notice tone="error">{error}</Notice>}

        {/* Shift */}
        <Card>
          {shift?.shift ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <View style={{ flexShrink: 1 }}>
                <Text weight="medium">On shift since {formatTime(shift.shift.started_at, timeZone)}</Text>
                <Text muted size={14}>{geoError ?? (fix ? `Sharing your location.${lastUpload ? ` Last sent ${formatTime(new Date(lastUpload), timeZone)}.` : ""}` : "Finding your location.")}</Text>
              </View>
              {shift.clock_in_here && shift.shift.source === "drivo" && (
                <Button kind="secondary" small title="Clock out" busy={busy === "out"} disabled={!!busy} onPress={() => void act("out", async () => { await upload(); return supabase.rpc("clock_out", { p_tenant_id: tenantId }); })} />
              )}
            </View>
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <View style={{ flexShrink: 1 }}>
                <Text weight="medium">Not on shift</Text>
                <Text muted size={14}>{geoError ?? (shift?.clock_in_here ? "Clock in to start sharing your location." : "Your shift starts with KaiWorkforce or when you start your route.")}</Text>
              </View>
              {shift?.clock_in_here && <Button small title="Clock in" busy={busy === "in"} disabled={!!busy} onPress={() => void act("in", () => supabase.rpc("clock_in", { p_tenant_id: tenantId }))} />}
            </View>
          )}
          {tracking && <Text muted size={12} style={{ marginTop: 8 }}>Keep Drivo open with the screen on. On iPhone, location stops sharing when you leave the app.</Text>}
        </Card>

        {/* Directions */}
        {step && route?.status === "in_progress" && (
          <View accessibilityLiveRegion="polite" style={{ backgroundColor: colors.navy, borderRadius: 10, padding: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
            <TurnIcon type={step.type} modifier={step.modifier} />
            <View style={{ flex: 1 }}>
              <Text weight="semibold" size={26} style={{ color: colors.white }}>{formatDistance(Math.round(step.distanceM / 10) * 10)}</Text>
              <Text size={14} style={{ color: "rgba(255,255,255,0.85)" }}>{step.instruction}</Text>
            </View>
            <Button kind="onDark" small title={voice ? "Mute" : "Unmute"} onPress={() => { setVoice((v) => !v); void Speech.stop(); }} />
          </View>
        )}

        {/* Faster route because of traffic */}
        {offer && offer.stopId === navStopId && route?.status === "in_progress" && (
          <View accessibilityLiveRegion="assertive" style={{ backgroundColor: colors.white, borderColor: colors.blue, borderWidth: 2, borderRadius: 10, padding: 12 }}>
            <Text weight="semibold">Faster route found</Text>
            <Text muted size={14} style={{ marginTop: 2 }}>Traffic on your way. Another road saves about {Math.max(1, Math.round(offer.savesS / 60))} min to {next?.location.name ?? "the next stop"}.</Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
              <Button title="Take faster route" style={{ flex: 1 }} onPress={() => { setNav(offer.nav); setOffer(null); }} />
              <Button kind="secondary" title="Keep my route" style={{ flex: 1 }} onPress={() => setOffer(null)} />
            </View>
          </View>
        )}
        {!offer && nav && nav.stopId === navStopId && nav.delayS >= 120 && route?.status === "in_progress" && (
          <Notice tone="plain">Traffic adds about {Math.round(nav.delayS / 60)} min. This is still the fastest way.</Notice>
        )}

        {/* Road alert coming up, or the one tapped on the map */}
        {shownAlert && (
          <AlertBanner
            alert={shownAlert}
            distanceM={fix ? haversine(fix.position, [shownAlert.lon, shownAlert.lat]) : null}
            timeZone={timeZone}
            busy={busy === "vote"}
            onVote={(still) => void voteAlert(shownAlert.id, still)}
            onClose={opened ? () => setOpenAlert(null) : undefined}
          />
        )}

        {/* Map */}
        {(route || fix) && (
          <View>
            <MapView
              markers={markers}
              lines={lines}
              follow={followAt}
              fitKey={`${route?.id ?? "none"}-${follow}`}
              height={340}
              label={route ? "Map of today's run" : "Map of where you are"}
              onMarker={(id) => id.startsWith("road-") && setOpenAlert(id.slice(5))}
            />
            {fix && (
              <View style={{ position: "absolute", left: 10, top: 10, flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Button kind="secondary" small title={follow ? (route ? "Show whole run" : "Stop following") : "Follow me"} onPress={() => setFollow((f) => !f)} />
                <View style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: over ? colors.danger : colors.line, backgroundColor: colors.white }}>
                  <Text weight="medium" size={14} style={{ color: over ? colors.danger : colors.text }}>{gpsLive ? `${Math.round(fix.kmh)} km/h` : "No GPS"}</Text>
                </View>
                {limit != null && <LimitSign kmh={limit} over={over} />}
              </View>
            )}
          </View>
        )}

        {/* Report something on the road */}
        {roadAlerts && (reporting ? (
          <ReportPanel canReport={!!fix && gpsLive && fix.accuracy <= 100} busy={busy === "report"} onReport={(kind) => void reportAlert(kind)} onCancel={() => setReporting(false)} />
        ) : reported ? (
          <Card style={{ gap: 8 }}>
            <Text size={14}><Text weight="medium" size={14}>{ROAD_ALERT_LABEL[reported.kind]} reported.</Text> Other drivers are warned as they come near.</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button kind="secondary" small title="Undo" style={{ flex: 1 }} disabled={busy === "vote"} onPress={() => void voteAlert(reported.id, false)} />
              <Button kind="secondary" small title="Done" style={{ flex: 1 }} onPress={() => setReported(null)} />
            </View>
          </Card>
        ) : (
          <Button kind="secondary" title="Report on the road" onPress={() => setReporting(true)} />
        ))}

        {/* Today's run */}
        {routes === null ? (
          <Card><Text muted>Loading today&apos;s run.</Text></Card>
        ) : !route ? (
          <Card style={{ gap: 4 }}>
            <Text weight="semibold">No route for today</Text>
            <Text muted size={14}>When your dispatcher sends you a route, it appears here.</Text>
            <Button kind="secondary" title="Refresh today's run" style={{ marginTop: 8 }} onPress={() => void load()} />
          </Card>
        ) : (
          <>
            <Card>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                <Text weight="semibold" style={{ flexShrink: 1 }}>{route.name ?? "Today's run"}</Text>
                <Text muted size={14}>{done} of {stops.length} stops done</Text>
              </View>
              {route.status === "sent" && (
                <Button title="Start route" busy={busy === "start"} disabled={!!busy} style={{ marginTop: 12 }} onPress={() => void act("start", () => supabase.rpc("start_route", { p_route_id: route.id }))} />
              )}
              {route.status === "completed" && <Text muted size={14} style={{ marginTop: 8 }}>Route finished. Head back to {route.depot.name}.</Text>}
            </Card>

            {next && route.status === "in_progress" && (
              next.status === "arrived" ? (
                <ProofForm
                  key={next.id}
                  stop={next}
                  tenantId={tenantId}
                  fix={fix}
                  loadUnit={loadUnit}
                  onOpenInvoice={(p) => void openInvoice(p)}
                  onDone={async () => { await load(); }}
                  onSigning={setSigning}
                />
              ) : (
                <Card>
                  <Text style={styles.eyebrow}>Next stop</Text>
                  <Text weight="semibold" size={18} style={{ marginTop: 4 }}>{next.sequence}. {next.location.name}</Text>
                  {next.order && <Text muted size={14}>{next.order.reference}, {next.order.customer_name}, {next.order.cartons} {loadUnit}</Text>}
                  <Text muted size={14}>
                    {next.planned_eta ? `Planned ${formatTime(next.planned_eta, timeZone)}` : ""}
                    {toNext != null ? `${next.planned_eta ? ". " : ""}${formatDistance(toNext)} away in a straight line` : ""}
                  </Text>
                  {next.location.landmark_directions && (
                    <View style={{ marginTop: 8, backgroundColor: colors.page, borderRadius: 8, padding: 8 }}>
                      <Text size={14}>{next.location.landmark_directions}</Text>
                    </View>
                  )}
                  <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
                    <Button
                      title="Arrived"
                      style={{ flex: 1 }}
                      busy={busy === "arrive"}
                      disabled={!!busy}
                      onPress={() => void act("arrive", () => supabase.rpc("arrive_stop", { p_stop_id: next.id, p_lon: fix?.position[0] ?? null, p_lat: fix?.position[1] ?? null }))}
                    />
                    {next.order?.invoice_pdf_path ? (
                      <Button kind="secondary" title="Open invoice" style={{ flex: 1 }} onPress={() => void openInvoice(next.order!.invoice_pdf_path!)} />
                    ) : next.order?.customer?.phone ? (
                      <Button kind="secondary" title="Call shop" style={{ flex: 1 }} onPress={() => void Linking.openURL(`tel:${next.order!.customer!.phone}`)} />
                    ) : <View style={{ flex: 1 }} />}
                  </View>
                  {after && <Text muted size={14} style={{ marginTop: 8 }}>Then: {after.location.name}</Text>}
                </Card>
              )
            )}

            <Card style={{ padding: 0 }}>
              <Text weight="semibold" size={14} style={{ paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.line }}>All stops</Text>
              {stops.map((s, i) => {
                const open = OPEN.includes(s.status);
                const chip = open ? { bg: colors.chip, fg: colors.chipText } : s.status === "failed" ? { bg: colors.dangerBg, fg: colors.danger } : { bg: colors.okBg, fg: colors.okText };
                return (
                  <View key={s.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: i === stops.length - 1 ? 0 : 1, borderBottomColor: colors.line }}>
                    <View style={{ flexShrink: 1 }}>
                      <Text numberOfLines={1}>{s.sequence}. {s.location.name}</Text>
                      <Text muted size={12} numberOfLines={1}>{[s.order?.reference, s.planned_eta ? `Planned ${formatTime(s.planned_eta, timeZone)}` : null].filter(Boolean).join(", ")}</Text>
                    </View>
                    <View style={{ backgroundColor: chip.bg, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                      <Text weight="semibold" size={12} style={{ color: chip.fg }}>{label(s.status)}</Text>
                    </View>
                  </View>
                );
              })}
            </Card>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function label(status: string) {
  return ({ scheduled: "To do", arrived: "Arrived", delivered: "Delivered", partially_delivered: "Part delivered", failed: "Not delivered", skipped: "Skipped" } as Record<string, string>)[status] ?? status;
}

/** The warning shown as the driver comes up to an alert, with "Still there" and "Not there". */
function AlertBanner({ alert, distanceM, timeZone, busy, onVote, onClose }: {
  alert: RoadAlert; distanceM: number | null; timeZone: string; busy: boolean;
  onVote: (stillThere: boolean) => void; onClose?: () => void;
}) {
  const tone = ROAD_ALERT_TONE[alert.kind];
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: tone.bg, borderRadius: 10, padding: 12, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <KindIcon kind={alert.kind} color={tone.fg} />
        <View style={{ flex: 1 }}>
          <Text weight="semibold" style={{ color: tone.fg }}>
            {ROAD_ALERT_LABEL[alert.kind]}{distanceM != null ? `, ${formatDistance(Math.max(10, Math.round(distanceM / 10) * 10))} away` : ""}
          </Text>
          <Text size={14} style={{ color: tone.fg }}>
            {alert.mine ? "You reported this" : "Reported"} at {formatTime(alert.reported_at, timeZone)}
            {alert.confirmations > 0 ? `, confirmed by ${alert.confirmations} ${alert.confirmations === 1 ? "driver" : "drivers"}` : ""}
          </Text>
        </View>
        {onClose && <Button kind="secondary" small title="Close" onPress={onClose} />}
      </View>
      {alert.mine ? (
        <Button kind="secondary" title="Remove my report" disabled={busy} onPress={() => onVote(false)} />
      ) : alert.voted ? (
        <Text size={14} style={{ color: tone.fg }}>Your answer is saved.</Text>
      ) : (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button kind="secondary" title="Still there" style={{ flex: 1 }} disabled={busy} onPress={() => onVote(true)} />
          <Button kind="secondary" title="Not there" style={{ flex: 1 }} disabled={busy} onPress={() => onVote(false)} />
        </View>
      )}
    </View>
  );
}

/** The three report buttons. Two taps: "Report on the road", then what it is. */
function ReportPanel({ canReport, busy, onReport, onCancel }: { canReport: boolean; busy: boolean; onReport: (kind: RoadAlertKind) => void; onCancel: () => void }) {
  return (
    <Card style={{ gap: 12 }}>
      <View>
        <Text weight="semibold">What is on the road here?</Text>
        <Text muted size={14} style={{ marginTop: 4 }}>
          {canReport ? "It is pinned where you are now, and other drivers are warned as they come near." : "Waiting for a good GPS position before you can report."}
        </Text>
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {ROAD_ALERT_KINDS.map((kind) => {
          const tone = ROAD_ALERT_TONE[kind];
          const off = !canReport || busy;
          return (
            <Pressable
              key={kind}
              accessibilityRole="button"
              accessibilityState={{ disabled: off }}
              disabled={off}
              onPress={() => onReport(kind)}
              style={{ flex: 1, minHeight: 96, borderRadius: 8, backgroundColor: tone.bg, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 4, opacity: off ? 0.5 : 1 }}
            >
              <KindIcon kind={kind} color={tone.fg} />
              <Text weight="medium" size={14} style={{ color: tone.fg, textAlign: "center" }}>{ROAD_ALERT_LABEL[kind]}</Text>
            </Pressable>
          );
        })}
      </View>
      <Button kind="secondary" title="Cancel" onPress={onCancel} />
    </Card>
  );
}
