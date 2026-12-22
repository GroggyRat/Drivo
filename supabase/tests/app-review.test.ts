import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./helpers";

const SETUP = readFileSync(fileURLToPath(new URL("../app-review-setup.sql", import.meta.url)), "utf8");
const SEED = readFileSync(fileURLToPath(new URL("../seed/app-review.sql", import.meta.url)), "utf8");
const KARTIK = "f2000000-0000-4000-8000-000000000001";
const REVIEWER = "f2000000-0000-4000-8000-0000000000a1";

let db: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.client.query("insert into auth.users (id, email) values ($1, 'kartik@kaitechfj.com'), ($2, 'reviewer@kaitechfj.com')", [KARTIK, REVIEWER]);
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe("app store review company seed", () => {
  it("adds the sample company once, with four made-up shops on one route", async () => {
    await db.client.query(SEED);
    await db.client.query(SEED);
    const { rows: tenants } = await db.client.query("select id, name, road_alerts_enabled from public.tenants where slug = 'drivo-review'");
    expect(tenants).toHaveLength(1);
    expect(tenants[0]).toMatchObject({ name: "Drivo Sample Deliveries", road_alerts_enabled: true });
    const { rows: [n] } = await db.client.query(
      "select (select count(*) from public.route_stops where tenant_id = $1)::int as stops, (select count(*) from public.orders where tenant_id = $1)::int as orders", [tenants[0].id]);
    expect(n).toEqual({ stops: 4, orders: 4 });
  });

  it("waits for a driver, then gives that driver today's route", async () => {
    const { rows: [t] } = await db.client.query("select id from public.tenants where slug = 'drivo-review'");
    const reset = async () => (await db.client.query("select app.reset_review_tenant($1) as r", [t.id])).rows[0].r;
    expect(await reset()).toBe("no driver yet");
    await db.client.query("insert into public.memberships (tenant_id, user_id, role, full_name, email) values ($1, $2, 'driver', 'App Reviewer', 'reviewer@kaitechfj.com')", [t.id, REVIEWER]);
    expect(await reset()).toMatch(/^route reset for /);
    const { rows: [route] } = await db.client.query(
      "select status, driver_id, route_date = (now() at time zone 'Pacific/Fiji')::date as today from public.routes where tenant_id = $1", [t.id]);
    expect(route).toEqual({ status: "sent", driver_id: REVIEWER, today: true });
  });

  it("has a one-paste setup file that runs cleanly on top", async () => {
    await db.client.query(SETUP);
    const { rows: [n] } = await db.client.query("select count(*)::int as n from public.tenants where slug = 'drivo-review'");
    expect(n.n).toBe(1);
  });
});
