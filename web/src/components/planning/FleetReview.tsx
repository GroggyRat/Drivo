"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import MapView, { type MapLine, type MapMarker } from "@/components/MapView";
import { Badge, Card, Notice } from "@/components/ui";
import { formatDistance, formatDuration, formatLitres, formatMoney, formatTime } from "@/lib/format";
import type { LngLat } from "@/lib/geo";
import { OBJECTIVE_LABEL, type Objective } from "@/lib/routing/types";
import { saveRoute } from "@/app/(app)/routes/actions";
import type { OptionClient, StopMetaClient } from "./RouteReview";

/** Route colours on the map, far enough apart to tell trucks apart. */
const COLOURS = ["#2563EB", "#B54708", "#067647", "#6941C6", "#C11574", "#0E7090", "#344054", "#A15C07"];

export type FleetRouteClient = { vehicleId: string; option: OptionClient };
type Vehicle = { id: string; plate: string; model: string | null; capacity: number | null; capacityKg: number | null };

export function FleetReview({
  depot,
  stops,
  routes,
  unassigned,
  vehicles,
  drivers,
  objective,
  routeDate,
  departureAt,
  namePrefix,
  timeZone,
  loadUnit,
  trafficNote,
}: {
  depot: { id: string; name: string; position: LngLat };
  stops: StopMetaClient[];
  routes: FleetRouteClient[];
  unassigned: string[];
  vehicles: Vehicle[];
  drivers: { id: string; name: string }[];
  objective: Objective;
  routeDate: string;
  departureAt: string;
  namePrefix: string;
  timeZone: string;
  loadUnit: string;
  trafficNote: string | null;
}) {
  const router = useRouter();
  const meta = useMemo(() => new Map(stops.map((s) => [s.key, s])), [stops]);
  const vehicleById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const [drivers_, setDrivers] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const colour = (i: number) => COLOURS[i % COLOURS.length];
  const isEstimate = routes.some((r) => r.option.source === "estimate");
  const lastBack = routes.reduce((m, r) => (r.option.returnAt > m ? r.option.returnAt : m), "");
  const totalM = routes.reduce((s, r) => s + r.option.distanceM, 0);
  const totalL = routes.reduce((s, r) => s + (r.option.fuel?.litres ?? 0), 0);
  const totalCost = routes.reduce((s, r) => s + (r.option.fuel?.cost ?? 0), 0);
  const currency = routes.find((r) => r.option.fuel)?.option.fuel?.currency ?? "FJD";
  const chosenDrivers = Object.values(drivers_).filter(Boolean);
  const duplicateDriver = new Set(chosenDrivers).size !== chosenDrivers.length;
  const allAssigned = routes.every((r) => drivers_[r.vehicleId]);

  const load = (r: FleetRouteClient) => {
    let units = 0, kg = 0;
    for (const k of r.option.order) { units += meta.get(k)?.cartons ?? 0; kg += meta.get(k)?.weightKg ?? 0; }
    return { units, kg };
  };

  const lines: MapLine[] = routes.flatMap((r, i) => {
    const dim = focus != null && focus !== r.vehicleId;
    const out: MapLine[] = [];
    if (r.option.returnGeometry && r.option.returnGeometry.length > 1) {
      out.push({ id: `${r.vehicleId}-back`, coordinates: r.option.returnGeometry, color: colour(i), dashed: true, width: 2, opacity: dim ? 0.12 : 0.45 });
    }
    out.push({ id: r.vehicleId, coordinates: r.option.geometry, color: colour(i), width: focus === r.vehicleId ? 6 : 4, opacity: dim ? 0.2 : 0.9 });
    return out;
  });
  const markers: MapMarker[] = [
    { id: "depot", position: depot.position, kind: "depot", text: "D", label: `Depot: ${depot.name}` },
    ...routes.flatMap((r, i) =>
      r.option.order.map((k, j) => ({
        id: `${r.vehicleId}-${k}`,
        position: meta.get(k)!.position,
        kind: "stop" as const,
        text: String(j + 1),
        color: colour(i),
        label: `${vehicleById.get(r.vehicleId)?.plate ?? "Vehicle"}, stop ${j + 1}: ${meta.get(k)!.name}`,
      })),
    ),
  ];

  async function saveAll(send: boolean) {
    if (send && !allAssigned) return setError("Choose a driver for every vehicle before sending.");
    if (duplicateDriver) return setError("Each driver can take one of these routes. Choose a different driver for each vehicle.");
    setBusy(send ? "send" : "save");
    setError(null);
    const saved: string[] = [];
    for (const r of routes) {
      const v = vehicleById.get(r.vehicleId);
      const result = await saveRoute({
        id: null,
        name: `${namePrefix}, ${v?.plate ?? "vehicle"}`,
        routeDate,
        depotId: depot.id,
        optimiseFor: objective,
        departureAt,
        driverId: drivers_[r.vehicleId] || null,
        vehicleId: r.vehicleId,
        distanceM: r.option.distanceM,
        durationS: r.option.durationS,
        fuelLitres: r.option.fuel?.litres ?? null,
        geometry: r.option.geometry.length > 1 ? r.option.geometry : [depot.position, depot.position],
        returnGeometry: r.option.returnGeometry ?? null,
        stops: r.option.order.map((k, i) => ({ locationId: meta.get(k)!.locationId, orderId: meta.get(k)!.orderId, eta: r.option.etas[i] })),
        send,
      });
      if (result.error && !result.id) {
        setBusy(null);
        return setError(`${v?.plate ?? "A vehicle"}: ${result.error}${saved.length ? ` (${saved.length} route${saved.length === 1 ? "" : "s"} before it were saved)` : ""}`);
      }
      if (result.id) saved.push(result.id);
    }
    setBusy(null);
    router.push(`/routes?date=${routeDate}&saved=${send ? "sent" : "draft"}&count=${saved.length}`);
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {isEstimate && <Notice tone="amber">Estimated with straight-line distances: road data is not available. Times and distances are approximate.</Notice>}
      {error && <Notice tone="red">{error}</Notice>}
      {unassigned.length > 0 && (
        <Notice tone="amber">
          {unassigned.length} invoice{unassigned.length === 1 ? " does" : "s do"} not fit on these vehicles and {unassigned.length === 1 ? "is" : "are"} left for another run:{" "}
          {unassigned.map((k) => meta.get(k)?.reference ?? meta.get(k)?.name).filter(Boolean).join(", ")}. Add a vehicle or plan a second run.
        </Notice>
      )}

      <section aria-label="Plan summary" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Vehicles", `${routes.length} of ${vehicles.length}`],
          ["Everyone back by", formatTime(lastBack, timeZone)],
          ["Total distance", formatDistance(totalM)],
          ["Fuel", totalL ? `${formatLitres(totalL)}${totalCost ? `, about ${formatMoney(totalCost, currency)}` : ""}` : "None"],
        ].map(([k, v]) => (
          <div key={k} className="card p-3"><p className="text-xs text-muted">{k}</p><p className="font-semibold">{v}</p></div>
        ))}
      </section>
      <p className="text-sm text-muted">
        {OBJECTIVE_LABEL[objective]}, split so every vehicle is back as early as the work allows.{trafficNote ? ` ${trafficNote}` : ""}
      </p>

      <div className="grid gap-5 xl:grid-cols-[1fr_460px] [&>*]:min-w-0">
        <Card title="Map" bodyClassName="p-0" className="self-start xl:sticky xl:top-4">
          <MapView markers={markers} lines={lines} height={560} fitKey={routes.map((r) => r.option.order.join()).join("|")} ariaLabel="Map of every vehicle's route" />
          <p className="border-t border-line px-4 py-2 text-xs text-muted">Solid lines are the way out; dashed lines are the way back to the depot.</p>
        </Card>

        <div className="space-y-3">
          {routes.map((r, i) => {
            const v = vehicleById.get(r.vehicleId);
            const l = load(r);
            const over = (v?.capacity != null && l.units > v.capacity) || (v?.capacityKg != null && l.kg > v.capacityKg);
            return (
              <Card
                key={r.vehicleId}
                title={
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="inline-block size-3 rounded-full" style={{ background: colour(i) }} />
                    <span>{v?.plate ?? "Vehicle"}{v?.model ? <span className="font-normal text-muted">, {v.model}</span> : null}</span>
                  </span>
                }
                actions={
                  <button type="button" className="btn-secondary btn-sm" aria-pressed={focus === r.vehicleId} onClick={() => setFocus(focus === r.vehicleId ? null : r.vehicleId)}>
                    {focus === r.vehicleId ? "Show all" : "Show on map"}
                  </button>
                }
              >
                <dl className="grid grid-cols-4 gap-2 text-sm">
                  <div><dt className="text-xs text-muted">Stops</dt><dd className="font-semibold">{r.option.order.length}</dd></div>
                  <div><dt className="text-xs text-muted">Time</dt><dd className="font-semibold">{formatDuration(r.option.durationS)}</dd></div>
                  <div><dt className="text-xs text-muted">Distance</dt><dd className="font-semibold">{formatDistance(r.option.distanceM)}</dd></div>
                  <div><dt className="text-xs text-muted">Back</dt><dd className="font-semibold">{formatTime(r.option.returnAt, timeZone)}</dd></div>
                </dl>
                <p className="mt-2 text-sm">
                  Load: {l.units} {loadUnit}{v?.capacity != null ? ` of ${v.capacity}` : ""}
                  {l.kg > 0 || v?.capacityKg != null ? `, ${Math.round(l.kg)} kg${v?.capacityKg != null ? ` of ${Math.round(v.capacityKg)} kg` : ""}` : ""}
                  {over && <span className="ml-2"><Badge tone="red">Over capacity</Badge></span>}
                </p>
                <ol className="mt-2 space-y-1 text-sm">
                  {r.option.order.map((k, j) => (
                    <li key={k} className="flex gap-2">
                      <span className="w-5 shrink-0 text-right font-semibold tabular-nums" style={{ color: colour(i) }}>{j + 1}</span>
                      <span className="min-w-0 flex-1 truncate">{meta.get(k)?.name}{meta.get(k)?.reference ? <span className="text-muted">, {meta.get(k)?.reference}</span> : null}</span>
                      <span className="tabular-nums text-muted">{formatTime(r.option.etas[j], timeZone)}</span>
                    </li>
                  ))}
                </ol>
                <label className="mt-3 block">
                  <span className="field-label">Driver</span>
                  <select className="input" value={drivers_[r.vehicleId] ?? ""} onChange={(e) => setDrivers({ ...drivers_, [r.vehicleId]: e.target.value })}>
                    <option value="">Choose a driver</option>
                    {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
              </Card>
            );
          })}
          <div className="card flex flex-wrap justify-end gap-2 p-3">
            <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => void saveAll(false)}>{busy === "save" ? "Saving" : "Save all as drafts"}</button>
            <button type="button" className="btn-primary" disabled={!!busy || !allAssigned} onClick={() => void saveAll(true)}>{busy === "send" ? "Sending" : `Send ${routes.length} routes to drivers`}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
