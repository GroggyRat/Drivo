import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { loadRoadGraph } from "@/lib/routing/graph";
import { groupFixes } from "@/lib/routing/traffic";
import { graphVersion, readings, speedRows } from "@/lib/routing/traffic-core";
import { serverEnv } from "@/lib/server-env";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/** UTC bounds of a local calendar day. */
function dayBounds(day: string, timeZone: string) {
  const at = (d: string) => {
    const guess = new Date(`${d}T00:00:00Z`);
    const local = new Date(guess.toLocaleString("en-US", { timeZone }));
    const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
    return new Date(guess.getTime() - (local.getTime() - utc.getTime()));
  };
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { from: at(day), to: at(next.toISOString().slice(0, 10)) };
}

/** A local date, `daysAgo` days before today, as YYYY-MM-DD. */
function localDate(timeZone: string, daysAgo: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - daysAgo * 86_400_000));
}

// Nightly (vercel.json): learns each company's usual road speeds from the
// last two days of its vehicles' GPS fixes, for traffic-aware routes. A day is
// added once (add_road_speeds keeps a list), so reruns are harmless.
export async function GET(request: Request) {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${serverEnv.cronSecret}`);
  if (!serverEnv.cronSecret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const graph = loadRoadGraph();
  if (!graph) return NextResponse.json({ error: "Road data is not available" }, { status: 503 });
  const admin = createAdminClient();
  const version = graphVersion(graph);
  const { data: tenants, error } = await admin.from("tenants").select("id, time_zone").eq("status", "active");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const started = Date.now();
  const done: { tenant: string; day: string; readings: number; added: boolean }[] = [];
  for (const t of tenants ?? []) {
    for (const daysAgo of [2, 1]) {
      if (Date.now() - started > 45_000) break;
      const day = localDate(t.time_zone, daysAgo);
      const { from, to } = dayBounds(day, t.time_zone);
      const seen = await admin.from("road_speed_days").select("day").eq("tenant_id", t.id).eq("graph_version", version).eq("day", day).maybeSingle();
      if (seen.data) continue;
      const batches: { driver_id: string; points: unknown }[] = [];
      for (let page = 0; page < 40; page++) {
        const { data } = await admin
          .from("gps_batches")
          .select("driver_id, points")
          .eq("tenant_id", t.id)
          .gte("recorded_from", from.toISOString())
          .lt("recorded_from", to.toISOString())
          .order("recorded_from")
          .range(page * 500, page * 500 + 499);
        batches.push(...(data ?? []));
        if (!data || data.length < 500) break;
      }
      if (!batches.length) continue;
      const all = groupFixes(batches, from.getTime()).flatMap((fixes) => readings(graph, fixes));
      const rows = speedRows(all, t.time_zone);
      const { data: added } = await admin.rpc("add_road_speeds", { p_tenant_id: t.id, p_graph_version: version, p_day: day, p_rows: rows });
      done.push({ tenant: t.id, day, readings: all.length, added: Boolean(added) });
    }
  }
  return NextResponse.json({ graph: version, done });
}
