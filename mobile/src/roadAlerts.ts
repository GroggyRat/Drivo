import { useCallback, useEffect, useRef, useState } from "react";
import { haversine, type LngLat } from "./geo";
import { supabase } from "./supabase";

// Road alerts: an add-on the platform turns on per company. Reports stay
// inside the company and drivers do not see who made them.

export type RoadAlertKind = "hazard" | "police" | "speed_camera";
export type RoadAlert = { id: string; kind: RoadAlertKind; lon: number; lat: number; reported_at: string; confirmations: number; mine: boolean; voted: boolean };

export const ROAD_ALERT_KINDS: RoadAlertKind[] = ["hazard", "police", "speed_camera"];
export const ROAD_ALERT_LABEL: Record<RoadAlertKind, string> = { hazard: "Hazard", police: "Police checkpoint", speed_camera: "Speed camera" };
export const ROAD_ALERT_TONE: Record<RoadAlertKind, { bg: string; fg: string }> = {
  hazard: { bg: "#FEF0C7", fg: "#93370D" },
  police: { bg: "#DBEAFE", fg: "#1E40AF" },
  speed_camera: { bg: "#EEF1F5", fg: "#344054" },
};
export const ROAD_ALERT_MARKER: Record<RoadAlertKind, "alert_hazard" | "alert_police" | "alert_camera"> = {
  hazard: "alert_hazard",
  police: "alert_police",
  speed_camera: "alert_camera",
};

/** Warn about an alert from this far away. */
const WARN_M = 600;

/** Loads the open alerts around the driver, and reports, confirms and clears them. */
export function useRoadAlerts(enabled: boolean, tenantId: string, position: LngLat | null) {
  const [alerts, setAlerts] = useState<RoadAlert[]>([]);
  const positionRef = useRef(position);
  useEffect(() => {
    positionRef.current = position;
  }, [position]);

  const load = useCallback(async () => {
    const p = positionRef.current;
    if (!enabled || !p) return;
    const { data, error } = await supabase.rpc("road_alerts_near", { p_lon: p[0], p_lat: p[1], p_radius_m: 30000, p_tenant_id: tenantId });
    if (!error) setAlerts((data ?? []) as RoadAlert[]);
  }, [enabled, tenantId]);

  const located = Boolean(position);
  useEffect(() => {
    if (!enabled || !located) return;
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [enabled, located, load]);

  const report = useCallback(async (kind: RoadAlertKind, at: LngLat) => {
    const { data, error } = await supabase.rpc("report_road_alert", { p_kind: kind, p_lon: at[0], p_lat: at[1], p_tenant_id: tenantId });
    await load();
    return error ? { error: error.message } : { alert: data as RoadAlert };
  }, [tenantId, load]);

  const vote = useCallback(async (id: string, stillThere: boolean) => {
    const { error } = await supabase.rpc("vote_road_alert", { p_alert_id: id, p_still_there: stillThere, p_tenant_id: tenantId });
    await load();
    return error ? { error: error.message } : {};
  }, [tenantId, load]);

  return { alerts, report, vote };
}

/** The nearest alert within warning distance that someone else reported. */
export function nearestAhead(alerts: RoadAlert[], position: LngLat | null) {
  if (!position) return null;
  let best: { alert: RoadAlert; distanceM: number } | null = null;
  for (const a of alerts) {
    if (a.mine) continue;
    const d = haversine(position, [a.lon, a.lat]);
    if (d <= WARN_M && (!best || d < best.distanceM)) best = { alert: a, distanceM: d };
  }
  return best;
}
