import "server-only";
import { serverEnv } from "@/lib/server-env";
import { EstimateRoutingProvider } from "./estimate";
import { loadRoadGraph } from "./graph";
import { loadTraffic } from "./traffic";
import { RoadGraphRoutingProvider } from "./roadGraph";
import { RoutingServerProvider } from "./server";
import type { RoutingProvider } from "./types";

/**
 * A separate routing server when one is configured; otherwise Drivo's own
 * road graph (runs on Vercel); straight-line estimates only if the graph
 * file is missing.
 */
/**
 * Traffic for planning a company's routes leaving at `departureAt`, when
 * routes come from Drivo's own road graph. The routing server does not use it.
 */
export async function trafficFor(tenant: { id: string; time_zone: string }, departureAt: string) {
  if (serverEnv.routingApiUrl && serverEnv.routingApiKey) return null;
  const graph = loadRoadGraph();
  if (!graph) return null;
  const at = new Date(departureAt).getTime();
  return loadTraffic(graph, tenant.id, tenant.time_zone, Number.isFinite(at) ? at : Date.now());
}

export function getRoutingProvider(): RoutingProvider {
  if (serverEnv.routingApiUrl && serverEnv.routingApiKey) {
    return new RoutingServerProvider(serverEnv.routingApiUrl, serverEnv.routingApiKey);
  }
  return RoadGraphRoutingProvider.load() ?? new EstimateRoutingProvider();
}
