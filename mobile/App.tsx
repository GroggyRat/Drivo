import { IBMPlexSans_400Regular } from "@expo-google-fonts/ibm-plex-sans/400Regular";
import { IBMPlexSans_500Medium } from "@expo-google-fonts/ibm-plex-sans/500Medium";
import { IBMPlexSans_600SemiBold } from "@expo-google-fonts/ibm-plex-sans/600SemiBold";
import { useFonts } from "expo-font";
import type { Session } from "@supabase/supabase-js";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DriverScreen, type Driver } from "./src/DriverScreen";
import { SignIn } from "./src/SignIn";
import { supabase } from "./src/supabase";
import { colors } from "./src/theme";
import { Button, Card, Text } from "./src/ui";

type Membership = { tenant_id: string; full_name: string; tenant: { name: string; time_zone: string; road_alerts_enabled: boolean } | null };

export default function App() {
  const [fontsLoaded] = useFonts({ IBMPlexSans_400Regular, IBMPlexSans_500Medium, IBMPlexSans_600SemiBold });
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [driver, setDriver] = useState<Driver | null | "none" | "error">(null);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  const loadDriver = useCallback(async () => {
    if (!userId) return;
    setDriver(null);
    // The driver's company. A driver in more than one company works in the first one listed.
    const { data, error } = await supabase
      .from("memberships")
      .select("tenant_id, full_name, tenant:tenants(name, time_zone, road_alerts_enabled)")
      .eq("user_id", userId)
      .eq("role", "driver")
      .eq("active", true);
    if (error) return setDriver("error");
    const m = ((data ?? []) as unknown as Membership[]).find((x) => x.tenant);
    if (!m || !m.tenant) return setDriver("none");
    const settings = await supabase.from("tenant_settings").select("load_unit").eq("tenant_id", m.tenant_id).maybeSingle();
    setDriver({
      userId,
      tenantId: m.tenant_id,
      tenantName: m.tenant.name,
      driverName: m.full_name,
      timeZone: m.tenant.time_zone || "Pacific/Fiji",
      roadAlerts: m.tenant.road_alerts_enabled,
      loadUnit: (settings.data as { load_unit?: string } | null)?.load_unit ?? "cartons",
    });
  }, [userId]);

  useEffect(() => {
    // Loading the driver's company when the session changes; the state updates are async.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadDriver();
  }, [loadDriver]);

  let body;
  if (!fontsLoaded || session === undefined || (session && driver === null)) {
    body = <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.page }}><ActivityIndicator color={colors.navy} /></View>;
  } else if (!session) {
    body = <SignIn />;
  } else if (driver === "none" || driver === "error") {
    body = (
      <View style={{ flex: 1, justifyContent: "center", padding: 20, backgroundColor: colors.page }}>
        <Card style={{ gap: 8 }}>
          <Text weight="semibold">{driver === "none" ? "This account is not a driver" : "Could not load your company"}</Text>
          <Text muted size={14}>
            {driver === "none"
              ? "The Drivo app is for drivers. Managers plan routes on drivo.kaitechfj.com. Ask your company's admin to add you as a driver."
              : "Check your signal and try again."}
          </Text>
          {driver === "error" && <Button title="Try again" onPress={() => void loadDriver()} />}
          <Button kind="secondary" title="Sign out" onPress={() => void supabase.auth.signOut()} />
        </Card>
      </View>
    );
  } else if (driver && typeof driver === "object") {
    body = <DriverScreen key={driver.tenantId} driver={driver} onSignOut={() => setDriver(null)} />;
  }

  return (
    <SafeAreaProvider>
      <StatusBar style={session && typeof driver === "object" && driver ? "light" : "dark"} />
      {body}
    </SafeAreaProvider>
  );
}
