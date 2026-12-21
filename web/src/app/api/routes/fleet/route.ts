import { NextResponse } from "next/server";
import { z } from "zod";
import { loadPlanInputs, toFleetRequest, withFuel } from "@/lib/planning";
import { getRoutingProvider, trafficFor } from "@/lib/routing";
import { getContext } from "@/lib/tenant";

export const maxDuration = 60;

const body = z.object({
  orderIds: z.array(z.string().uuid()).min(1).max(150),
  depotId: z.string().uuid(),
  vehicleIds: z.array(z.string().uuid()).min(2).max(20),
  departureAt: z.string().datetime({ offset: true }),
  objective: z.enum(["lowest_fuel", "fastest", "shortest"]),
});

// Splits the selected invoices across several vehicles: one route each, every
// vehicle within its load, and everyone back as early as the work allows.
export async function POST(request: Request) {
  const ctx = await getContext();
  if (!ctx.isManager || !ctx.tenant) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const parsed = body.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "Choose invoices, a depot, two or more vehicles and a departure time" }, { status: 400 });
  const d = parsed.data;
  try {
    const inputs = await loadPlanInputs(ctx.supabase, ctx.tenant, { orderIds: d.orderIds, depotId: d.depotId, vehicleIds: d.vehicleIds });
    const provider = getRoutingProvider();
    const traffic = await trafficFor(ctx.tenant, d.departureAt);
    const plan = await provider.planFleet({ ...toFleetRequest(inputs, d.departureAt, d.objective), traffic: traffic?.traffic });
    const byId = new Map(inputs.vehicles.map((v) => [v.id, v]));
    return NextResponse.json({
      source: provider.source,
      depot: inputs.depot,
      stops: inputs.stops,
      routes: plan.routes.map((r) => ({ vehicleId: r.vehicleId, option: withFuel(r.option, inputs, byId.get(r.vehicleId) ?? null) })),
      unassigned: plan.unassigned,
      traffic: traffic ? { liveRoads: traffic.liveRoads, usualRoads: traffic.usualRoads } : null,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 422 });
  }
}
