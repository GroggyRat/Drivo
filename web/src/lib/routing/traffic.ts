import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { RoadGraph, Traffic } from "./graph";
import { buildTraffic, graphVersion, readings, weekdayHour, type Fix, type Reading } from "./traffic-core";

// Loads traffic for one company: what its vehicles saw in the last minutes,
// and the usual speed for the hour of travel. GPS rows are read with the
// service role because drivers cannot see each other's fixes; every query is
// filtered to the one company asking.

/** Live readings older than this no longer describe the road. */
export const LIVE_WINDOW_MS = 15 * 60_000;
/** Usual speeds need this many readings before they are trusted. */
const MIN_SAMPLES = 3;

type Cached = { at: number; traffic: Traffic; liveRoads: number; usualRoads: number };
const cache = new Map<string, Cached>();

export type TrafficInfo = { traffic: Traffic; liveRoads: number; usualRoads: number };

/** Fixes per vehicle (driver), in time order. */
export function groupFixes(batches: { driver_id: string; points: unknown }[], since: number): Fix[][] {
  const byDriver = new Map<string, Fix[]>();
  for (const b of batches) {
    const list = byDriver.get(b.driver_id) ?? [];
    for (const p of (Array.isArray(b.points) ? b.points : []) as Fix[]) if (Array.isArray(p) && p[0] >= since) list.push(p);
    byDriver.set(b.driver_id, list);
  }
  return [...byDriver.values()].map((l) => l.sort((a, b) => a[0] - b[0]));
}

/**
 * Traffic for a company at a moment. Live readings are used only when the
 * moment is close to now (planning tomorrow's run uses the usual speeds).
 * Never throws: without data, or if the database is unreachable, routes use
 * the roads' normal speeds.
 */
export async function loadTraffic(graph: RoadGraph, tenantId: string, timeZone: string, at = Date.now()): Promise<TrafficInfo> {
  const now = Date.now();
  const useLive = Math.abs(at - now) < 45 * 60_000;
  const { weekday, hour } = weekdayHour(at, timeZone);
  const key = `${tenantId}:${weekday}:${hour}:${useLive}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < 60_000) return hit;
  try {
    const admin = createAdminClient();
    const version = graphVersion(graph);
    const [{ data: usualRows }, live] = await Promise.all([
      admin
        .from("road_speeds")
        .select("edge, samples, sum_kmh")
        .eq("tenant_id", tenantId)
        .eq("graph_version", version)
        .eq("weekday", weekday)
        .eq("hour", hour)
        .gte("samples", MIN_SAMPLES)
        .limit(50_000),
      useLive
        ? admin
            .from("gps_batches")
            .select("driver_id, points")
            .eq("tenant_id", tenantId)
            .gte("recorded_to", new Date(now - LIVE_WINDOW_MS).toISOString())
            .limit(2_000)
        : Promise.resolve({ data: [] as { driver_id: string; points: unknown }[] }),
    ]);
    const liveReadings: Reading[] = groupFixes(live.data ?? [], now - LIVE_WINDOW_MS).flatMap((fixes) => readings(graph, fixes));
    const usual = ((usualRows ?? []) as { edge: number; samples: number; sum_kmh: number }[]).map((r) => ({ edge: r.edge, kmh: r.sum_kmh / r.samples }));
    const traffic = buildTraffic(graph, liveReadings, usual);
    const result = { at: now, traffic, liveRoads: new Set(liveReadings.map((r) => r.edge)).size, usualRoads: usual.length };
    cache.set(key, result);
    return result;
  } catch {
    return { traffic: { kmh: new Map() }, liveRoads: 0, usualRoads: 0 };
  }
}
