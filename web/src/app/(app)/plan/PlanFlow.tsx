"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { FleetReview, type FleetRouteClient } from "@/components/planning/FleetReview";
import { RouteReview, type OptionClient, type StopMetaClient } from "@/components/planning/RouteReview";
import { Badge, Card, EmptyState, Field, Notice, TableWrap } from "@/components/ui";
import { formatDate, formatMoney } from "@/lib/format";
import { OBJECTIVE_LABEL, OBJECTIVES, type Objective } from "@/lib/routing/types";

export type PlanOrder = {
  id: string;
  reference: string;
  source: string;
  customer: string;
  cartons: number;
  weightKg: number;
  total: string | null;
  currency: string;
  status: string;
  confirmedAt: string | null;
  located: boolean;
  locationName: string | null;
};

type Step = "select" | "review" | "assign";
const STEPS: { key: Step; label: string }[] = [
  { key: "select", label: "Select invoices" },
  { key: "review", label: "Review route" },
  { key: "assign", label: "Assign and send" },
];

/** ISO time for a local date and HH:MM in a time zone. */
function zonedIso(date: string, time: string, timeZone: string) {
  const guess = new Date(`${date}T${time}:00Z`);
  const local = new Date(guess.toLocaleString("en-US", { timeZone }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (local.getTime() - utc.getTime())).toISOString();
}

type TrafficInfo = { liveRoads: number; usualRoads: number } | null;

/** One sentence on what speeds the plan used. */
function trafficNote(t: TrafficInfo) {
  if (!t) return null;
  if (t.liveRoads > 0) return `Live traffic from your vehicles on ${t.liveRoads} road${t.liveRoads === 1 ? "" : "s"} is included.`;
  if (t.usualRoads > 0) return `Usual traffic for this time is included, learned from your vehicles on ${t.usualRoads} road${t.usualRoads === 1 ? "" : "s"}.`;
  return "Normal road speeds: Drivo learns your traffic as your vehicles drive.";
}

const capital = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export function PlanFlow({ orders, depots, vehicles, drivers, today, tomorrow, timeZone, billzilla = false, loadUnit = "cartons" }: {
  billzilla?: boolean;
  loadUnit?: string;
  orders: PlanOrder[];
  depots: { id: string; name: string; position: [number, number] }[];
  vehicles: { id: string; plate: string; model: string | null; fuel: number; capacity: number | null; capacityKg: number | null }[];
  drivers: { id: string; name: string }[];
  today: string;
  tomorrow: string;
  timeZone: string;
}) {
  const [step, setStep] = useState<Step>("select");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [settings, setSettings] = useState({
    date: tomorrow,
    time: "08:00",
    depotId: depots[0]?.id ?? "",
    vehicleIds: vehicles[0] ? [vehicles[0].id] : ([] as string[]),
    objective: "lowest_fuel" as Objective,
  });
  const [plan, setPlan] = useState<{ depot: { id: string; name: string; position: [number, number] }; stops: StopMetaClient[]; options: OptionClient[]; traffic: TrafficInfo } | null>(null);
  const [fleet, setFleet] = useState<{ depot: { id: string; name: string; position: [number, number] }; stops: StopMetaClient[]; routes: FleetRouteClient[]; unassigned: string[]; traffic: TrafficInfo } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return orders.filter((o) => !q || o.customer.toLowerCase().includes(q) || o.reference.toLowerCase().includes(q));
  }, [orders, filter]);
  const chosen = orders.filter((o) => selected.has(o.id));
  const cartons = chosen.reduce((s, o) => s + o.cartons, 0);
  const kg = chosen.reduce((s, o) => s + o.weightKg, 0);
  const picked = vehicles.filter((v) => settings.vehicleIds.includes(v.id));
  const isFleet = picked.length > 1;
  // Capacity over the chosen vehicles together; a vehicle without a limit takes anything.
  const sum = (xs: (number | null)[]) => (xs.some((x) => x == null) ? null : xs.reduce<number>((s, x) => s + (x ?? 0), 0));
  const capUnits = picked.length ? sum(picked.map((v) => v.capacity)) : null;
  const capKg = picked.length ? sum(picked.map((v) => v.capacityKg)) : null;
  const overCapacity = (capUnits != null && cartons > capUnits) || (capKg != null && kg > capKg);
  const showWeight = orders.some((o) => o.weightKg > 0) || vehicles.some((v) => v.capacityKg != null);
  const needsPin = orders.filter((o) => !o.located).length;

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  function toggleVehicle(id: string) {
    const ids = settings.vehicleIds.includes(id) ? settings.vehicleIds.filter((x) => x !== id) : [...settings.vehicleIds, id];
    setSettings({ ...settings, vehicleIds: vehicles.map((v) => v.id).filter((x) => ids.includes(x)) });
  }

  async function review() {
    setBusy(true);
    setError(null);
    const departureAt = zonedIso(settings.date, settings.time, timeZone);
    const res = isFleet
      ? await fetch("/api/routes/fleet", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderIds: [...selected], depotId: settings.depotId, vehicleIds: settings.vehicleIds, departureAt, objective: settings.objective }),
        })
      : await fetch("/api/routes/plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderIds: [...selected], depotId: settings.depotId, vehicleId: settings.vehicleIds[0] ?? null, departureAt }),
        });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) return setError(json.error ?? "Could not plan the route");
    if (isFleet) {
      setFleet(json);
      setPlan(null);
    } else {
      setPlan(json);
      setFleet(null);
    }
    setStep("review");
  }

  return (
    <div className="space-y-5">
      <ol className="flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((s, i) => {
          const index = STEPS.findIndex((x) => x.key === step);
          const state = i < index ? "done" : i === index ? "current" : "todo";
          return (
            <li key={s.key} aria-current={state === "current" ? "step" : undefined}
              className={`flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${state === "current" ? "border-accent bg-info-bg font-medium text-info" : state === "done" ? "border-line bg-white text-ink" : "border-line bg-white text-muted"}`}>
              <span className="font-semibold">{i + 1}</span> {s.label}
            </li>
          );
        })}
      </ol>
      {error && <Notice tone="red">{error}</Notice>}

      {step === "select" && (
        <div className="grid gap-5 xl:grid-cols-[1fr_340px] [&>*]:min-w-0 [&>*]:min-w-0">
          <Card
            title="Invoices ready for delivery"
            actions={<input aria-label="Search invoices" placeholder="Search customer or invoice" className="input min-h-9 w-full sm:w-56" value={filter} onChange={(e) => setFilter(e.target.value)} />}
            bodyClassName="p-0"
          >
            {needsPin > 0 && (
              <div className="border-b border-line px-4 py-2.5 text-sm">
                <Badge tone="amber" icon>Needs a pin</Badge> {needsPin} invoice{needsPin === 1 ? "" : "s"} cannot be added until the customer has an approved location.{" "}
                <Link href="/locations" className="link">Review pins</Link>
              </div>
            )}
            {visible.length === 0 ? (
              <EmptyState title="No invoices ready for delivery">
                {billzilla
                  ? "Confirmed invoices from BillZilla, and deliveries added in Drivo, appear here."
                  : "Add each delivery with its place and invoice PDF, then plan the route here."}
                <div className="mt-4">
                  <Link href="/orders?tab=add" className={billzilla ? "btn-secondary" : "btn-primary"}>Add delivery</Link>
                </div>
              </EmptyState>
            ) : (
              <TableWrap>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col" className="w-10">
                        <input
                          type="checkbox"
                          aria-label="Select all invoices with a location"
                          className="size-4"
                          checked={visible.filter((o) => o.located).every((o) => selected.has(o.id)) && visible.some((o) => o.located)}
                          onChange={(e) => {
                            const next = new Set(selected);
                            visible.filter((o) => o.located).forEach((o) => (e.target.checked ? next.add(o.id) : next.delete(o.id)));
                            setSelected(next);
                          }}
                        />
                      </th>
                      <th scope="col">Invoice</th>
                      <th scope="col">Customer</th>
                      <th scope="col">{capital(loadUnit)}</th>
                      {showWeight && <th scope="col">Weight</th>}
                      <th scope="col">Value</th>
                      <th scope="col">Confirmed</th>
                      <th scope="col">Location</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((o) => (
                      <tr key={o.id} className={selected.has(o.id) ? "bg-info-bg/40" : undefined}>
                        <td>
                          <input type="checkbox" className="size-4" aria-label={`Select ${o.reference}, ${o.customer}`} disabled={!o.located} checked={selected.has(o.id)} onChange={() => toggle(o.id)} />
                        </td>
                        <td className="font-medium">{o.reference}{o.status === "failed" && <span className="ml-2"><Badge tone="red">Retry</Badge></span>}</td>
                        <td>{o.customer}</td>
                        <td>{o.cartons}</td>
                        {showWeight && <td>{o.weightKg ? `${Math.round(o.weightKg)} kg` : ""}</td>}
                        <td>{formatMoney(o.total, o.currency)}</td>
                        <td>{formatDate(o.confirmedAt, timeZone)}</td>
                        <td>{o.located ? <Badge tone="green" icon>Located</Badge> : <Badge tone="amber" icon>Needs a pin</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>

          <Card title="Route settings">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
                <Field label="Date" htmlFor="date">
                  <input id="date" type="date" className="input" min={today} value={settings.date} onChange={(e) => setSettings({ ...settings, date: e.target.value })} />
                </Field>
                <Field label="Leave depot at" htmlFor="time">
                  <input id="time" type="time" className="input" value={settings.time} onChange={(e) => setSettings({ ...settings, time: e.target.value })} />
                </Field>
              </div>
              <Field label="Depot" htmlFor="depot">
                <select id="depot" className="input" value={settings.depotId} onChange={(e) => setSettings({ ...settings, depotId: e.target.value })}>
                  {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
              <fieldset>
                <legend className="field-label">Vehicles</legend>
                <p className="mb-2 text-xs text-muted">One vehicle plans one route. Pick several and Drivo splits the invoices between them.</p>
                {vehicles.length === 0 ? (
                  <p className="text-sm text-muted">No vehicles yet. <Link href="/settings" className="link">Add vehicles</Link>.</p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto">
                    {vehicles.map((v) => (
                      <label key={v.id} className="flex min-h-9 items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4" checked={settings.vehicleIds.includes(v.id)} onChange={() => toggleVehicle(v.id)} />
                        <span className="font-medium">{v.plate}</span>
                        <span className="truncate text-muted">
                          {[v.model, v.capacity != null ? `${v.capacity} ${loadUnit}` : null, v.capacityKg != null ? `${Math.round(v.capacityKg)} kg` : null].filter(Boolean).join(", ")}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                {picked.length === 0 && vehicles.length > 0 && <p className="mt-1 text-xs text-muted">No vehicle: plan one route and choose the vehicle later.</p>}
              </fieldset>
              <fieldset>
                <legend className="field-label">Optimise for</legend>
                <div className="space-y-1.5">
                  {OBJECTIVES.map((o) => (
                    <label key={o} className="flex items-center gap-2 text-sm">
                      <input type="radio" name="objective" className="size-4" checked={settings.objective === o} onChange={() => setSettings({ ...settings, objective: o })} />
                      {OBJECTIVE_LABEL[o]}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-muted">{isFleet ? "Used to split and order the stops." : "All three options are shown for comparison; this one is selected first."}</p>
              </fieldset>
              <div className="rounded-[var(--radius-control)] bg-page p-3 text-sm">
                <p>
                  <span className="font-semibold">{chosen.length}</span> invoices, <span className="font-semibold">{cartons}</span> {loadUnit}
                  {kg > 0 && <>, <span className="font-semibold">{Math.round(kg)}</span> kg</>}
                </p>
                {picked.length > 0 && (capUnits != null || capKg != null) && (
                  <p className="mt-1 text-muted">
                    {isFleet ? `${picked.length} vehicles carry` : "This vehicle carries"} up to {[capUnits != null ? `${capUnits} ${loadUnit}` : null, capKg != null ? `${Math.round(capKg)} kg` : null].filter(Boolean).join(" and ")}
                  </p>
                )}
                {overCapacity && <p className="mt-1 text-bad">{isFleet ? "More than these vehicles carry together. Some invoices will be left for another run." : "More than this vehicle carries."}</p>}
              </div>
              <button type="button" className="btn-primary w-full" disabled={!chosen.length || !settings.depotId || busy} onClick={review}>
                {busy ? "Planning" : isFleet ? `Next: split across ${picked.length} vehicles` : "Next: review route"}
              </button>
            </div>
          </Card>
        </div>
      )}

      {step !== "select" && fleet && (
        <>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setStep("select")}>Change invoices or vehicles</button>
          <FleetReview
            depot={fleet.depot}
            stops={fleet.stops}
            routes={fleet.routes}
            unassigned={fleet.unassigned}
            vehicles={picked}
            drivers={drivers}
            objective={settings.objective}
            routeDate={settings.date}
            departureAt={zonedIso(settings.date, settings.time, timeZone)}
            namePrefix={`${depots.find((d) => d.id === settings.depotId)?.name ?? "Route"} run, ${formatDate(settings.date)}`}
            timeZone={timeZone}
            loadUnit={loadUnit}
            trafficNote={trafficNote(fleet.traffic)}
          />
        </>
      )}

      {step !== "select" && plan && (
        <>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setStep("select")}>Change invoices</button>
          {trafficNote(plan.traffic) && <p className="text-sm text-muted">{trafficNote(plan.traffic)}</p>}
          <RouteReview
            loadUnit={loadUnit}
            depot={plan.depot}
            stops={plan.stops}
            options={plan.options}
            initialObjective={settings.objective}
            drivers={drivers}
            vehicles={vehicles}
            timeZone={timeZone}
            step={step}
            onStepChange={setStep}
            defaults={{
              name: `${depots.find((d) => d.id === settings.depotId)?.name ?? "Route"} run, ${formatDate(settings.date)}`,
              routeDate: settings.date,
              departureAt: zonedIso(settings.date, settings.time, timeZone),
              driverId: null,
              vehicleId: settings.vehicleIds[0] ?? null,
            }}
          />
        </>
      )}
    </div>
  );
}
