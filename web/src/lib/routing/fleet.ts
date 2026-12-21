import type { LngLat } from "@/lib/geo";
import { bestOrder } from "./order";

// Splits a day's stops across several vehicles. Pure functions on cost
// matrices, so every routing provider can use it and it is easy to test.
//
// 1. Sweep: stops sorted by direction from the depot are dealt out in runs,
//    so each vehicle starts with one part of town and a fair share of work.
// 2. Each vehicle's stops are put in their best order.
// 3. Moving single stops between vehicles, while the loads still fit, until
//    no move helps. A move helps when it lowers the total cost plus the time
//    of the longest run: every vehicle should be back as early as possible,
//    without sending one truck on long detours to spare another.

export type FleetProblem = {
  /** Travel seconds between points; index 0 is the depot, 1..n the stops. */
  time: number[][];
  /** Cost for the chosen objective (seconds, metres or fuel), same indices. */
  cost: number[][];
  /** Seconds at each stop (index 0, the depot, is ignored). */
  serviceS: number[];
  cartons: number[];
  kg: number[];
  positions: LngLat[];
  vehicles: { capacityCartons: number | null; capacityKg: number | null }[];
};

export type FleetSolution = {
  /** Stop indices (1..n) in visiting order, one list per vehicle, in the vehicles' order. */
  routes: number[][];
  /** Stops that fit on no vehicle. */
  unassigned: number[];
};

type Load = { cartons: number; kg: number };

function fits(load: Load, v: FleetProblem["vehicles"][number]) {
  return (v.capacityCartons == null || load.cartons <= v.capacityCartons) && (v.capacityKg == null || load.kg <= v.capacityKg + 1e-9);
}

function loadOf(p: FleetProblem, stops: number[]): Load {
  let cartons = 0, kg = 0;
  for (const i of stops) { cartons += p.cartons[i] ?? 0; kg += p.kg[i] ?? 0; }
  return { cartons, kg };
}

/** Cost of a round trip from the depot through `order`. */
export function tourCost(m: number[][], order: number[]) {
  if (!order.length) return 0;
  let total = 0, prev = 0;
  for (const i of order) { total += m[prev][i]; prev = i; }
  return total + m[prev][0];
}

/** Seconds from leaving the depot to getting back, with time at each stop. */
export function tourSeconds(p: FleetProblem, order: number[]) {
  return tourCost(p.time, order) + order.reduce((s, i) => s + (p.serviceS[i] ?? 0), 0);
}

/** Best visiting order for a subset of stops, using the full matrix. */
function orderSubset(m: number[][], stops: number[]) {
  if (stops.length <= 1) return [...stops];
  const ids = [0, ...stops];
  const sub = ids.map((a) => ids.map((b) => m[a][b]));
  return bestOrder(sub).map((k) => ids[k]);
}

/** Cheapest place to put `stop` into `order`, and the extra cost. */
function cheapestInsert(m: number[][], order: number[], stop: number) {
  let bestAt = 0, bestExtra = Infinity;
  for (let k = 0; k <= order.length; k++) {
    const a = k === 0 ? 0 : order[k - 1];
    const b = k === order.length ? 0 : order[k];
    const extra = m[a][stop] + m[stop][b] - m[a][b];
    if (extra < bestExtra) { bestExtra = extra; bestAt = k; }
  }
  return { at: bestAt, extra: bestExtra };
}

/** Bearing of a point from the depot, in radians, with the 180 degree meridian unwrapped. */
function bearing(depot: LngLat, p: LngLat) {
  const unwrap = (lon: number) => (lon < 0 ? lon + 360 : lon);
  const dx = (unwrap(p[0]) - unwrap(depot[0])) * Math.cos((depot[1] * Math.PI) / 180);
  return Math.atan2(p[1] - depot[1], dx);
}

export function splitStops(p: FleetProblem): FleetSolution {
  const n = p.time.length - 1;
  const k = p.vehicles.length;
  const unassigned: number[] = [];
  if (k === 0) return { routes: [], unassigned: Array.from({ length: n }, (_, i) => i + 1) };

  // Stops too big for every vehicle on their own can never be placed.
  const placeable: number[] = [];
  for (let i = 1; i <= n; i++) {
    const own = { cartons: p.cartons[i] ?? 0, kg: p.kg[i] ?? 0 };
    if (p.vehicles.some((v) => fits(own, v))) placeable.push(i);
    else unassigned.push(i);
  }

  // ---- 1. Sweep around the depot, starting after the widest empty direction. ----
  const angle = new Map(placeable.map((i) => [i, bearing(p.positions[0], p.positions[i])]));
  const sorted = [...placeable].sort((a, b) => angle.get(a)! - angle.get(b)!);
  if (sorted.length > 1) {
    let gapAt = 0, gap = -1;
    for (let j = 0; j < sorted.length; j++) {
      const a = angle.get(sorted[j])!;
      const b = j + 1 < sorted.length ? angle.get(sorted[j + 1])! : angle.get(sorted[0])! + 2 * Math.PI;
      if (b - a > gap) { gap = b - a; gapAt = j + 1; }
    }
    sorted.push(...sorted.splice(0, gapAt % sorted.length));
  }
  // Work per stop: there and back from the depot, shared out, plus time at the stop.
  const work = (i: number) => (p.time[0][i] + p.time[i][0]) / 2 + (p.serviceS[i] ?? 0);
  const totalWork = sorted.reduce((s, i) => s + work(i), 0);
  const target = totalWork / k;
  const routes: number[][] = p.vehicles.map(() => []);
  let v = 0, done = 0;
  for (const i of sorted) {
    while (v < k - 1 && routes[v].length && (done >= target * (v + 1) || !fits(loadOf(p, [...routes[v], i]), p.vehicles[v]))) v++;
    if (fits(loadOf(p, [...routes[v], i]), p.vehicles[v])) {
      routes[v].push(i);
    } else {
      // The last vehicle is full: any vehicle with room, at the cheapest place.
      let best = -1, bestExtra = Infinity;
      for (let w = 0; w < k; w++) {
        if (!fits(loadOf(p, [...routes[w], i]), p.vehicles[w])) continue;
        const { extra } = cheapestInsert(p.cost, routes[w], i);
        if (extra < bestExtra) { bestExtra = extra; best = w; }
      }
      if (best < 0) { unassigned.push(i); continue; }
      routes[best].push(i);
    }
    done += work(i);
  }

  // ---- 2. Order each vehicle's stops. ----
  for (let w = 0; w < k; w++) routes[w] = orderSubset(p.cost, routes[w]);

  // ---- 3. Move stops between vehicles while it helps. ----
  // Seconds of the longest run are weighed in the objective's own units.
  let costSum = 0, timeSum = 0;
  for (let i = 1; i <= n; i++) { costSum += p.cost[0][i]; timeSum += p.time[0][i]; }
  const perSecond = timeSum > 0 ? costSum / timeSum : 1;
  const score = (rs: number[][]) => {
    let total = 0, longest = 0;
    for (const r of rs) { total += tourCost(p.cost, r); longest = Math.max(longest, tourSeconds(p, r)); }
    return total + longest * perSecond;
  };
  let current = score(routes);
  for (let pass = 0; pass < 40; pass++) {
    let improved = false;
    for (let a = 0; a < k; a++) {
      for (let idx = 0; idx < routes[a].length; idx++) {
        const stop = routes[a][idx];
        const without = routes[a].filter((_, j) => j !== idx);
        let bestRoutes: number[][] | null = null, bestScore = current;
        for (let b = 0; b < k; b++) {
          if (b === a || !fits(loadOf(p, [...routes[b], stop]), p.vehicles[b])) continue;
          const { at } = cheapestInsert(p.cost, routes[b], stop);
          const into = [...routes[b].slice(0, at), stop, ...routes[b].slice(at)];
          const candidate = routes.map((r, w) => (w === a ? without : w === b ? into : r));
          const s = score(candidate);
          if (s + 1e-6 < bestScore) { bestScore = s; bestRoutes = candidate; }
        }
        if (bestRoutes) {
          routes.splice(0, k, ...bestRoutes);
          current = bestScore;
          improved = true;
          idx--; // the next stop moved into this position
        }
      }
    }
    // Swap one stop for another between two vehicles: frees room when loads are tight.
    for (let a = 0; a < k; a++) {
      for (let b = a + 1; b < k; b++) {
        for (let ia = 0; ia < routes[a].length; ia++) {
          for (let ib = 0; ib < routes[b].length; ib++) {
            const x = routes[a][ia], y = routes[b][ib];
            const ra = [...routes[a]], rb = [...routes[b]];
            ra[ia] = y; rb[ib] = x;
            if (!fits(loadOf(p, ra), p.vehicles[a]) || !fits(loadOf(p, rb), p.vehicles[b])) continue;
            const candidate = routes.map((r, w) => (w === a ? ra : w === b ? rb : r));
            const s = score(candidate);
            if (s + 1e-6 < current) {
              routes.splice(0, k, ...candidate);
              current = s;
              improved = true;
            }
          }
        }
      }
    }
    // Re-order the changed runs; a better order can open new moves.
    for (let w = 0; w < k; w++) routes[w] = orderSubset(p.cost, routes[w]);
    const after = score(routes);
    if (after < current) current = after;
    if (!improved) break;
  }

  return { routes, unassigned: unassigned.sort((x, y) => x - y) };
}
