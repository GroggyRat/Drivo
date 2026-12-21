"use client";

import MapView from "@/components/MapView";
import { routeLines } from "@/components/planning/RouteReview";

export function RouteMap({ depot, stops, line, returnLine = [] }: {
  depot: { name: string; position: [number, number] };
  stops: { id: string; sequence: number; name: string; position: [number, number]; done: boolean }[];
  line: [number, number][];
  /** The way back to the depot, drawn dashed. */
  returnLine?: [number, number][];
}) {
  return (
    <MapView
      height={460}
      fitKey="route"
      ariaLabel="Route map"
      markers={[
        { id: "depot", position: depot.position, kind: "depot", text: "D", label: `Depot: ${depot.name}` },
        ...stops.map((s) => ({ id: s.id, position: s.position, kind: s.done ? ("done" as const) : ("stop" as const), text: String(s.sequence), label: `${s.sequence}. ${s.name}` })),
      ]}
      lines={routeLines(line, returnLine)}
    />
  );
}
