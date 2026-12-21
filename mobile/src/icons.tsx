import { View } from "react-native";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import type { RoadAlertKind } from "./roadAlerts";
import { colors } from "./theme";
import { Text } from "./ui";

/** The Drivo mark: a delivery route ending at a pin. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <Svg viewBox="0 0 512 512" width={size} height={size} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Rect width="512" height="512" rx="112" fill="#0B1F44" />
      <G transform="translate(-6 -18) scale(1.04)">
        <Path d="M124 390 H300 C334 390 352 372 352 338 V318" fill="none" stroke="#2563EB" strokeWidth="58" strokeLinecap="round" strokeLinejoin="round" />
        <Circle cx="124" cy="390" r="38" fill="#2563EB" />
        <Circle cx="124" cy="390" r="15" fill="#0B1F44" />
        <Path d="M352 282 C326 252 286 226 286 186 A66 66 0 0 1 418 186 C418 226 378 252 352 282 Z" fill="#fff" />
        <Circle cx="352" cy="186" r="24" fill="#2563EB" />
      </G>
    </Svg>
  );
}

/** The arrow for the next turn, or a pin on arrival. */
export function TurnIcon({ type, modifier }: { type: string; modifier: string | null }) {
  const rotate = type === "arrive" ? 0 : modifier?.includes("left") ? (modifier.includes("slight") ? -40 : modifier.includes("sharp") ? -130 : -90) : modifier?.includes("right") ? (modifier.includes("slight") ? 40 : modifier.includes("sharp") ? 130 : 90) : modifier === "uturn" ? 180 : 0;
  return (
    <Svg width={44} height={44} viewBox="0 0 44 44">
      {type === "arrive" ? (
        <Path d="M22 6c-6 0-11 5-11 11 0 9 11 21 11 21s11-12 11-21c0-6-5-11-11-11zm0 15a4 4 0 1 1 0-8 4 4 0 0 1 0 8z" fill="#fff" />
      ) : (
        <G transform={`rotate(${rotate} 22 22)`}>
          <Path d="M22 38V10" stroke="#fff" strokeWidth={5} strokeLinecap="round" />
          <Path d="M12 18l10-10 10 10" fill="none" stroke="#fff" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
        </G>
      )}
    </Svg>
  );
}

export function KindIcon({ kind, color }: { kind: RoadAlertKind; color: string }) {
  return (
    <Svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      {kind === "hazard" && <><Path d="M12 4 21 20H3z" /><Path d="M12 10v5" /><Circle cx="12" cy="17.6" r="0.6" /></>}
      {kind === "police" && <><Path d="M12 3 5 6v5c0 4.6 3 8.3 7 10 4-1.7 7-5.4 7-10V6z" /><Path d="m9 12 2.2 2.2L15 10.4" /></>}
      {kind === "speed_camera" && <><Rect x="3" y="7" width="18" height="13" rx="2.5" /><Path d="M8.5 7 10 4.5h4L15.5 7" /><Circle cx="12" cy="13.5" r="3.2" /></>}
    </Svg>
  );
}

/** A round speed limit sign, as on the road. */
export function LimitSign({ kmh, over }: { kmh: number; over: boolean }) {
  return (
    <View
      accessible
      accessibilityLabel={`Speed limit ${kmh} kilometres an hour`}
      style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 4, borderColor: colors.danger, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" }}
    >
      <Text weight="semibold" size={15} style={{ color: over ? colors.danger : colors.text }}>{kmh}</Text>
    </View>
  );
}
