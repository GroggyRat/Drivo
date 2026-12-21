import { type ComponentType, type Ref, useEffect, useMemo, useRef } from "react";
import { View } from "react-native";
import { WebView as RNWebView, type WebViewMessageEvent } from "react-native-webview";
import { MAP_STYLE_URL } from "./config";
import { FIJI_CENTRE, type LngLat } from "./geo";
import { mapHtml } from "./mapHtml";
import { colors, radius } from "./theme";

// react-native-webview's props type is an intersection of every platform's
// props, which the React Native 0.88 types reduce to never. Type just what we use.
type WebViewHandle = { injectJavaScript: (script: string) => void };
const WebView = RNWebView as unknown as ComponentType<{
  ref?: Ref<WebViewHandle>;
  originWhitelist: string[];
  source: { html: string; baseUrl: string };
  onMessage: (e: WebViewMessageEvent) => void;
  javaScriptEnabled: boolean;
  scrollEnabled: boolean;
  bounces: boolean;
  overScrollMode: "never";
  setSupportMultipleWindows: boolean;
  style: { backgroundColor: string };
}>;

export type MapMarker = {
  id: string;
  position: LngLat;
  text?: string;
  kind?: "stop" | "done" | "depot" | "vehicle" | "selected" | "alert_hazard" | "alert_police" | "alert_camera";
  heading?: number | null;
  clickable?: boolean;
};
export type MapLine = { id: string; coordinates: LngLat[]; color?: string; width?: number; dashed?: boolean; opacity?: number };

/**
 * MapProvider for the phone: MapLibre in a WebView, drawing our own tiles.
 * `follow` keeps the map on the driver; `fitKey` refits to everything when it changes.
 */
export function MapView({ markers, lines, follow, fitKey, height, onMarker, label }: {
  markers: MapMarker[];
  lines: MapLine[];
  follow: LngLat | null;
  fitKey: string;
  height: number;
  onMarker?: (id: string) => void;
  label: string;
}) {
  const web = useRef<WebViewHandle>(null);
  const ready = useRef(false);
  const html = useMemo(() => mapHtml(MAP_STYLE_URL, FIJI_CENTRE), []);
  const payload = JSON.stringify({ markers, lines, follow, fitKey });
  const latest = useRef(payload);

  useEffect(() => {
    latest.current = payload;
    if (ready.current) web.current?.injectJavaScript(`window.drivo && window.drivo.update(${payload}); true;`);
  }, [payload]);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: { type: string; id?: string };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === "boot") {
      ready.current = true;
      web.current?.injectJavaScript(`window.drivo && window.drivo.update(${latest.current}); true;`);
    }
    if (msg.type === "marker" && msg.id) onMarker?.(msg.id);
  };

  return (
    <View accessibilityLabel={label} style={{ height, borderRadius: radius, overflow: "hidden", borderWidth: 1, borderColor: colors.line, backgroundColor: "#dbe7f3" }}>
      <WebView
        ref={web}
        originWhitelist={["*"]}
        source={{ html, baseUrl: "https://drivo.kaitechfj.com" }}
        onMessage={onMessage}
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        setSupportMultipleWindows={false}
        style={{ backgroundColor: "transparent" }}
      />
    </View>
  );
}
