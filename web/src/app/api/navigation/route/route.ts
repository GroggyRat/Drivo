import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import type { LngLat } from "@/lib/geo";
import { serverEnv } from "@/lib/server-env";
import { loadRoadGraph, type Path, type PathPart } from "@/lib/routing/graph";
import { osrmResponse } from "@/lib/routing/osrm";
import { loadTraffic } from "@/lib/routing/traffic";
import { delaySeconds } from "@/lib/routing/traffic-core";

// Turn-by-turn for the driver app (Ferrostar's Valhalla adapter). The
// driver's Supabase token is checked here. The route comes from Drivo's own
// road graph, or from a separate routing server (with the server-side key,
// which phones never see) when one is configured.
//
// On the road graph, routes use traffic seen by the company's own vehicles
// (lib/routing/traffic.ts). The browser driver app also sends `drivo.compare`,
// the route it is following; the answer then says whether the new route is
// faster, so the driver can be offered it.
export async function POST(request: Request) {
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const supabase = createClient(publicEnv.supabaseUrl, publicEnv.supabaseKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: user } = await supabase.auth.getUser(token);
  if (!user.user) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { data: driver } = await supabase.from("memberships").select("tenant_id, tenant:tenants(time_zone)").eq("user_id", user.user.id).eq("role", "driver").eq("active", true).limit(1);
  if (!driver?.length) return NextResponse.json({ error: "Drivers only" }, { status: 403 });
  const body = await request.text();
  if (body.length > 200_000) return NextResponse.json({ error: "Request too large" }, { status: 413 });
  const tenant = driver[0] as unknown as { tenant_id: string; tenant: { time_zone: string } | null };
  if (!serverEnv.routingApiUrl || !serverEnv.routingApiKey) return fromRoadGraph(body, tenant.tenant_id, tenant.tenant?.time_zone ?? "Pacific/Fiji");
  const upstream = await fetch(`${serverEnv.routingApiUrl.replace(/\/$/, "")}/v1/navigation/route`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${serverEnv.routingApiKey}` },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  return new Response(await upstream.arrayBuffer(), { status: upstream.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

const noStore = { "Cache-Control": "no-store" };

/** A path as [edge, fromM, toM] triples, small enough to send back and forth. */
type WireParts = [number, number, number][];
const toWire = (paths: Path[]): WireParts => paths.flatMap((p) => p.parts.map((q) => [q.edge, Math.round(q.fromM * 10) / 10, Math.round(q.toM * 10) / 10] as [number, number, number]));

/** Seconds left on a route the driver is following, from where they are, or null if they are not on it. */
function secondsLeft(graph: NonNullable<ReturnType<typeof loadRoadGraph>>, wire: WireParts, at: { edge: number; along: number }, traffic: Parameters<typeof graph.edgeSeconds>[2]) {
  const parts: PathPart[] = wire.filter((w) => Array.isArray(w) && w.length === 3 && w.every(Number.isFinite) && w[0] >= 0 && w[0] < graph.edgeCount).map(([edge, fromM, toM]) => ({ edge, fromM, toM }));
  const i = parts.findIndex((p) => p.edge === at.edge && at.along >= Math.min(p.fromM, p.toM) - 1 && at.along <= Math.max(p.fromM, p.toM) + 1);
  if (i < 0) return null;
  const rest = [{ ...parts[i], fromM: at.along }, ...parts.slice(i + 1)];
  return rest.reduce((s, p) => s + graph.edgeSeconds(p.edge, Math.abs(p.toM - p.fromM), traffic), 0);
}

/** Answers Ferrostar's Valhalla request ({ locations: [{ lat, lon }, ...] }) from the road graph. */
async function fromRoadGraph(body: string, tenantId: string, timeZone: string) {
  const graph = loadRoadGraph();
  if (!graph) return NextResponse.json({ code: "NoRoute", message: "Road data is not available" }, { status: 503, headers: noStore });
  let locations: LngLat[];
  let compare: WireParts | null = null;
  let wantsDrivo = false;
  try {
    const parsed = JSON.parse(body) as { locations?: { lat: number; lon: number }[]; drivo?: { compare?: WireParts } };
    locations = (parsed.locations ?? []).map((l) => [Number(l.lon), Number(l.lat)] as LngLat);
    wantsDrivo = typeof parsed.drivo === "object" && parsed.drivo !== null;
    compare = Array.isArray(parsed.drivo?.compare) ? parsed.drivo.compare.slice(0, 5000) : null;
  } catch {
    return NextResponse.json({ code: "InvalidInput", message: "Send a Valhalla route request" }, { status: 400, headers: noStore });
  }
  if (locations.length < 2 || locations.length > 25 || locations.some(([lon, lat]) => !Number.isFinite(lon) || !Number.isFinite(lat))) {
    return NextResponse.json({ code: "InvalidInput", message: "Send between 2 and 25 locations" }, { status: 400, headers: noStore });
  }
  // The driver may be in a yard or car park, so allow a longer way to the road at the start.
  const snaps = locations.map((p, i) => graph.snap(p, i === 0 ? 5000 : 2000));
  if (snaps.some((s) => !s)) {
    return NextResponse.json({ code: "NoSegment", message: "A location is too far from any road" }, { status: 400, headers: noStore });
  }
  const { traffic, liveRoads } = await loadTraffic(graph, tenantId, timeZone);
  const paths: Path[] = [];
  for (let i = 1; i < snaps.length; i++) {
    const p = graph.finish(graph.search(snaps[i - 1]!, "time", 15, traffic), snaps[i]!);
    if (!p) return NextResponse.json({ code: "NoRoute", message: "There is no road to this stop from here" }, { status: 400, headers: noStore });
    paths.push(p);
  }
  const response = osrmResponse(graph, paths, snaps.map((s) => s!.point), traffic);
  if (!wantsDrivo) return NextResponse.json(response, { headers: noStore });

  // For the browser driver app: the route as edges, the delay from traffic on
  // it, and whether it beats the route the driver is on by enough to offer.
  const newS = paths.reduce((s, p) => s + p.durationS, 0);
  const currentS = compare ? secondsLeft(graph, compare, snaps[0]!, traffic) : null;
  const wire = toWire(paths);
  const sameRoad = (a: WireParts, b: WireParts) => {
    const set = new Set(b.map((w) => w[0]));
    const shared = a.filter((w) => set.has(w[0])).length;
    return shared / Math.max(a.length, 1) > 0.9;
  };
  const savesS = currentS != null && compare && !sameRoad(wire, compare) ? Math.round(currentS - newS) : 0;
  return NextResponse.json({
    ...response,
    drivo: {
      parts: wire,
      delayS: Math.round(paths.reduce((s, p) => s + delaySeconds(graph, p.parts, traffic), 0)),
      liveRoads,
      currentS: currentS == null ? null : Math.round(currentS),
      // Worth a change of plan: two minutes and a tenth of the time left.
      faster: currentS != null && savesS >= 120 && savesS >= currentS * 0.1 ? { savesS } : null,
    },
  }, { headers: noStore });
}
