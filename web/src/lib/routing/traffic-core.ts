import type { RoadGraph, Traffic } from "./graph";

// Traffic from the company's own vehicles. Every truck on the road is a
// probe: its GPS fixes are matched to Drivo's road graph, and the speeds seen
// on each road replace the road's normal speed when routes are planned.
//
// Pure functions here (tested in tests/traffic.test.ts); loading from the
// database is in traffic.ts.

/** An uploaded fix: [epoch_ms, lon, lat, accuracy_m, speed_mps, heading_deg]. */
export type Fix = [number, number, number, number, number, number | null];

/** Readings worse than this are not trusted for speed. */
const MAX_ACCURACY_M = 30;
/** Fixes further than this from a road are not on it (car parks, yards). */
const SNAP_M = 25;
/** Below this the vehicle is parked or delivering, not in traffic. */
const PARKED_KMH = 2;
/** Fixes closer together than this from one vehicle are thinned out. */
const THIN_MS = 10_000;

/** Identifies the road graph file, so stored speeds are only used with the graph they were made on. */
export const graphVersion = (graph: RoadGraph) => `g${graph.nodeCount}.${graph.edgeCount}`;

/** ISO weekday (1 = Monday) and hour of a moment in a time zone. */
export function weekdayHour(epochMs: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(epochMs))
      .map((p) => [p.type, p.value]),
  );
  return { weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday) + 1, hour: Number(parts.hour) };
}

export type Reading = { edge: number; kmh: number; at: number };

/**
 * One reading per stretch of road a vehicle drove: consecutive fixes on the
 * same edge are averaged, so a truck stuck for ten minutes counts once, not
 * a hundred times. `fixes` are one vehicle's, in time order.
 */
export function readings(graph: RoadGraph, fixes: Fix[]): Reading[] {
  const out: Reading[] = [];
  let lastAt = -Infinity;
  let run: { edge: number; sum: number; n: number; at: number } | null = null;
  const flush = () => {
    if (run) out.push({ edge: run.edge, kmh: run.sum / run.n, at: run.at });
    run = null;
  };
  for (const f of fixes) {
    const [at, lon, lat, accuracy, mps] = f;
    if (at - lastAt < THIN_MS) continue;
    if (!(accuracy <= MAX_ACCURACY_M) || !Number.isFinite(mps)) continue;
    const kmh = mps * 3.6;
    if (kmh < PARKED_KMH || kmh > 150) { flush(); continue; }
    lastAt = at;
    const snap = graph.snap([lon, lat], SNAP_M);
    if (!snap) { flush(); continue; }
    if (run && (run as { edge: number }).edge === snap.edge) {
      (run as { sum: number }).sum += kmh;
      (run as { n: number }).n += 1;
    } else {
      flush();
      run = { edge: snap.edge, sum: kmh, n: 1, at };
    }
  }
  flush();
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Traffic for routing. Live readings (the last minutes) win; otherwise the
 * usual speed for this hour. A road is never planned faster than 20% over
 * its normal speed, and never under 3 km/h.
 */
export function buildTraffic(
  graph: RoadGraph,
  live: Reading[],
  usual: { edge: number; kmh: number }[] = [],
): Traffic {
  const kmh = new Map<number, number>();
  const clamp = (e: number, v: number) => Math.min(Math.max(v, 3), graph.edgeSpeed(e) * 1.2);
  for (const u of usual) if (u.edge < graph.edgeCount) kmh.set(u.edge, clamp(u.edge, u.kmh));
  const byEdge = new Map<number, number[]>();
  for (const r of live) {
    if (r.edge >= graph.edgeCount) continue;
    const list = byEdge.get(r.edge) ?? [];
    list.push(r.kmh);
    byEdge.set(r.edge, list);
  }
  for (const [e, list] of byEdge) kmh.set(e, clamp(e, median(list)));
  return { kmh };
}

export type SpeedRow = { edge: number; weekday: number; hour: number; samples: number; sum_kmh: number };

/** A day's readings grouped by road, weekday and hour, ready for add_road_speeds. */
export function speedRows(all: Reading[], timeZone: string): SpeedRow[] {
  const rows = new Map<string, SpeedRow>();
  for (const r of all) {
    const { weekday, hour } = weekdayHour(r.at, timeZone);
    const key = `${r.edge}:${weekday}:${hour}`;
    const row = rows.get(key) ?? { edge: r.edge, weekday, hour, samples: 0, sum_kmh: 0 };
    row.samples += 1;
    row.sum_kmh += r.kmh;
    rows.set(key, row);
  }
  return [...rows.values()].map((r) => ({ ...r, sum_kmh: Math.round(r.sum_kmh * 10) / 10 }));
}

/**
 * How much slower than normal a route is right now, for the driver: the
 * extra seconds the traffic adds on this path.
 */
export function delaySeconds(graph: RoadGraph, parts: { edge: number; fromM: number; toM: number }[], traffic: Traffic) {
  let extra = 0;
  for (const p of parts) {
    const m = Math.abs(p.toM - p.fromM);
    extra += graph.edgeSeconds(p.edge, m, traffic) - graph.edgeSeconds(p.edge, m);
  }
  return Math.max(0, extra);
}
