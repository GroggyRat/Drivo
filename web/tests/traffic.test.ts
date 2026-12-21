import { describe, expect, it } from "vitest";
import { loadRoadGraph } from "@/lib/routing/graph";
import { buildTraffic, delaySeconds, readings, speedRows, weekdayHour, type Fix } from "@/lib/routing/traffic-core";

const graph = loadRoadGraph()!;

/** A truck driving along one road's line at a set speed, a fix every 4 seconds. */
function drive(kmh: number, startMs = Date.UTC(2027, 0, 4, 20, 0)): Fix[] {
  const from = graph.snap([178.4745, -18.0745])!;
  const to = graph.snap([178.5005, -18.056])!;
  const path = graph.finish(graph.search(from, "time"), to)!;
  const line = graph.line(path);
  return line.map((p, i) => [startMs + i * 4000, p[0], p[1], 8, kmh / 3.6, null]);
}

describe("traffic from GPS fixes", () => {
  it("turns a slow drive into slow roads", () => {
    const r = readings(graph, drive(12));
    expect(r.length).toBeGreaterThan(3);
    expect(r.every((x) => Math.abs(x.kmh - 12) < 0.01)).toBe(true);
  });

  it("ignores parked vehicles and rough fixes", () => {
    const parked = drive(0.5);
    const rough = drive(30).map((f) => [f[0], f[1], f[2], 80, f[4], f[5]] as Fix);
    expect(readings(graph, parked)).toEqual([]);
    expect(readings(graph, rough)).toEqual([]);
  });

  it("slows the route by the traffic seen, and says how much", () => {
    const r = readings(graph, drive(10));
    const traffic = buildTraffic(graph, r);
    const from = graph.snap([178.4745, -18.0745])!;
    const to = graph.snap([178.5005, -18.056])!;
    const free = graph.finish(graph.search(from, "time"), to)!;
    expect(delaySeconds(graph, free.parts, traffic)).toBeGreaterThan(60);
  });

  it("never plans a road much faster than its normal speed", () => {
    const r = readings(graph, drive(140));
    const traffic = buildTraffic(graph, r);
    for (const [e, kmh] of traffic.kmh) expect(kmh).toBeLessThanOrEqual(graph.edgeSpeed(e) * 1.2 + 1e-9);
  });

  it("groups a day's readings by road, weekday and hour in Fiji time", () => {
    // 20:00 UTC on Monday 4 January is 08:00 on Tuesday in Fiji.
    expect(weekdayHour(Date.UTC(2027, 0, 4, 20, 0), "Pacific/Fiji")).toEqual({ weekday: 2, hour: 8 });
    const rows = speedRows(readings(graph, drive(20)), "Pacific/Fiji");
    expect(rows.every((r) => r.weekday === 2 && r.hour === 8 && r.samples >= 1)).toBe(true);
  });
});
