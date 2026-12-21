import { describe, expect, it } from "vitest";
import type { LngLat } from "@/lib/geo";
import { splitStops, tourSeconds, type FleetProblem } from "@/lib/routing/fleet";
import { loadRoadGraph, type Traffic } from "@/lib/routing/graph";
import { RoadGraphRoutingProvider } from "@/lib/routing/roadGraph";
import { EstimateRoutingProvider } from "@/lib/routing/estimate";
import type { FleetRequest } from "@/lib/routing/types";

const graph = loadRoadGraph()!;
const provider = new RoadGraphRoutingProvider(graph);

const WALU_BAY: LngLat = [178.4335, -18.1262];
// Shops around greater Suva, out to Nausori and Lami.
const SHOPS: LngLat[] = [
  [178.4446, -18.1386], [178.4469, -18.1182], [178.4592, -18.1104], [178.4683, -18.0951],
  [178.4785, -18.0790], [178.4890, -18.0670], [178.5005, -18.0560], [178.5250, -18.0470],
  [178.5603, -18.0313], [178.5450, -18.0400], [178.4150, -18.1170], [178.3980, -18.1100],
  [178.3850, -18.1080], [178.4550, -18.1450], [178.4620, -18.1520], [178.4720, -18.1450],
];

const fleetRequest = (vehicles: FleetRequest["vehicles"], overrides: Partial<FleetRequest> = {}): FleetRequest => ({
  depot: WALU_BAY,
  stops: SHOPS.map((position, i) => ({ id: `s${i + 1}`, position, serviceS: 600, cartons: 10, weightKg: 150 })),
  departureAt: "2027-01-05T08:00:00+12:00",
  vehicles,
  objective: "fastest",
  ...overrides,
});

const truck = (id: string, capacityCartons: number | null = null, capacityKg: number | null = null) => ({ id, capacityCartons, capacityKg, litresPer100Km: 14 });

describe("splitting stops across vehicles", () => {
  it("visits every stop exactly once", async () => {
    const plan = await provider.planFleet(fleetRequest([truck("a"), truck("b"), truck("c")]));
    const all = plan.routes.flatMap((r) => r.option.order).sort();
    expect(all).toEqual(SHOPS.map((_, i) => `s${i + 1}`).sort());
    expect(plan.unassigned).toEqual([]);
  });

  it("uses more trucks to get everyone back sooner", async () => {
    const one = await provider.planFleet(fleetRequest([truck("a")]));
    const three = await provider.planFleet(fleetRequest([truck("a"), truck("b"), truck("c")]));
    const longest = (p: typeof one) => Math.max(...p.routes.map((r) => r.option.durationS));
    expect(three.routes.length).toBe(3);
    expect(longest(three)).toBeLessThan(longest(one) * 0.6);
  });

  it("keeps each truck within its cartons and kilograms", async () => {
    const plan = await provider.planFleet(fleetRequest([truck("small", 40, 900), truck("big", 200, 2000)]));
    for (const r of plan.routes) {
      const stops = r.option.order.length;
      if (r.vehicleId === "small") {
        expect(stops * 10).toBeLessThanOrEqual(40);
        expect(stops * 150).toBeLessThanOrEqual(900);
      }
    }
    expect(plan.unassigned).toEqual([]);
  });

  it("leaves out stops that do not fit, rather than overloading", async () => {
    const plan = await provider.planFleet(fleetRequest([truck("a", 30), truck("b", 30)]));
    expect(plan.routes.flatMap((r) => r.option.order)).toHaveLength(6);
    expect(plan.unassigned).toHaveLength(10);
  });

  it("works on straight-line estimates too", async () => {
    const plan = await new EstimateRoutingProvider().planFleet(fleetRequest([truck("a"), truck("b")]));
    expect(plan.routes.flatMap((r) => r.option.order)).toHaveLength(SHOPS.length);
  });

  it("balances a symmetric problem", () => {
    // Four stops north, four south, all equally far: two trucks take one side each.
    const pts: LngLat[] = [[0, 0], [0, 1], [0.1, 1], [-0.1, 1], [0, 1.1], [0, -1], [0.1, -1], [-0.1, -1], [0, -1.1]];
    const d = (a: LngLat, b: LngLat) => Math.hypot(a[0] - b[0], a[1] - b[1]) * 1000;
    const m = pts.map((a) => pts.map((b) => d(a, b)));
    const p: FleetProblem = { time: m, cost: m, serviceS: pts.map(() => 60), cartons: pts.map(() => 1), kg: pts.map(() => 0), positions: pts, vehicles: [{ capacityCartons: null, capacityKg: null }, { capacityCartons: null, capacityKg: null }] };
    const s = splitStops(p);
    const sides = s.routes.map((r) => new Set(r.map((i) => Math.sign(pts[i][1]))));
    expect(sides.every((x) => x.size === 1)).toBe(true);
    expect(Math.abs(tourSeconds(p, s.routes[0]) - tourSeconds(p, s.routes[1]))).toBeLessThan(1);
  });
});

describe("the way back to the depot", () => {
  it("is a separate line from the way out", async () => {
    const plan = await provider.sequence({ depot: WALU_BAY, stops: [{ id: "laqere", position: [178.5005, -18.056], serviceS: 600 }], departureAt: "2027-01-05T08:00:00+12:00" }, "fastest");
    expect(plan.geometry.length).toBeGreaterThan(10);
    expect(plan.returnGeometry.length).toBeGreaterThan(10);
    // The way out ends where the way back starts: at the stop.
    expect(plan.returnGeometry[0]).toEqual(plan.geometry[plan.geometry.length - 1]);
  });
});

describe("traffic from the company's own vehicles", () => {
  it("routes around a slow road", () => {
    const from = graph.snap([178.4745, -18.0745])!;
    const to = graph.snap([178.5005, -18.056])!;
    const free = graph.finish(graph.search(from, "time"), to)!;
    // Every edge of the free-flow route crawls at 5 km/h.
    const jam: Traffic = { kmh: new Map(free.parts.map((p) => [p.edge, 5])) };
    const around = graph.finish(graph.search(from, "time", 15, jam), to)!;
    expect(graph.pathSeconds(free, jam)).toBeGreaterThan(around.durationS + 120);
    const shared = around.parts.filter((p) => free.parts.some((q) => q.edge === p.edge)).length;
    expect(shared / around.parts.length).toBeLessThan(0.5);
  });
});
