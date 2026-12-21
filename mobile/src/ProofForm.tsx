import { randomUUID } from "expo-crypto";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { type ComponentRef, useRef, useState } from "react";
import { Image, PanResponder, Pressable, TextInput, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { captureRef } from "react-native-view-shot";
import type { LngLat } from "./geo";
import { supabase } from "./supabase";
import { colors } from "./theme";
import { Button, Card, Notice, styles, Text } from "./ui";

type Stop = {
  id: string;
  location: { name: string };
  order: { reference: string; customer_name: string; cartons: number; invoice_pdf_path: string | null } | null;
};
type Outcome = "delivered" | "partially_delivered" | "failed";

const OUTCOMES: [Outcome, string][] = [
  ["delivered", "Delivered in full"],
  ["partially_delivered", "Part delivered"],
  ["failed", "Report a problem: not delivered"],
];

async function bytes(uri: string): Promise<ArrayBuffer> {
  const res = await fetch(uri);
  return res.arrayBuffer();
}

/** A photo from the camera, made smaller so it uploads quickly on a weak signal. */
async function shrink(uri: string, width: number): Promise<string> {
  try {
    const ctx = ImageManipulator.manipulate(uri);
    if (width > 1600) ctx.resize({ width: 1600 });
    const image = await ctx.renderAsync();
    const out = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
    return out.uri;
  } catch {
    return uri;
  }
}

/** Proof of delivery: outcome, who received it, a photo and a signature. */
export function ProofForm({ stop, tenantId, fix, loadUnit, onOpenInvoice, onDone, onSigning }: {
  stop: Stop;
  tenantId: string;
  fix: { position: LngLat; accuracy: number } | null;
  loadUnit: string;
  onOpenInvoice: (path: string) => void;
  onDone: () => Promise<void>;
  /** Signing has started or stopped, so the page can stop scrolling under the finger. */
  onSigning?: (on: boolean) => void;
}) {

  const [outcome, setOutcome] = useState<Outcome>("delivered");
  const [receivedBy, setReceivedBy] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<{ uri: string; width: number } | null>(null);
  const [strokes, setStrokes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pad = useRef<ComponentRef<typeof View>>(null);
  // The stroke being drawn now, as an SVG path.
  const [current, setCurrent] = useState("");

  // One responder for the pad's lifetime; the stroke in progress lives in its closure.
  const [responder] = useState(() => {
    let path = "";
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const { locationX: x, locationY: y } = e.nativeEvent;
        path = `M${x.toFixed(1)},${y.toFixed(1)}`;
        setCurrent(path);
      },
      onPanResponderMove: (e) => {
        const { locationX: x, locationY: y } = e.nativeEvent;
        path += ` L${x.toFixed(1)},${y.toFixed(1)}`;
        setCurrent(path);
      },
      onPanResponderRelease: () => {
        const d = path;
        path = "";
        setCurrent("");
        if (d.includes("L")) setStrokes((s) => [...s, d]);
      },
    });
  });
  const signed = strokes.length > 0;

  const needsNotes = outcome !== "delivered";
  const needsReceiver = outcome !== "failed";
  const ready = (!needsNotes || notes.trim()) && (!needsReceiver || receivedBy.trim());

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setError("Camera is off for Drivo. Turn it on in Settings to add a photo.");
      return;
    }
    const res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 });
    const a = res.canceled ? null : res.assets[0];
    if (a) setPhoto({ uri: a.uri, width: a.width });
  };

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const id = randomUUID();
      let photoPath: string | null = null;
      let signaturePath: string | null = null;
      if (photo) {
        photoPath = `${tenantId}/${stop.id}/photo-${id}.jpg`;
        const { error: e } = await supabase.storage.from("delivery-proofs").upload(photoPath, await bytes(await shrink(photo.uri, photo.width)), { contentType: "image/jpeg" });
        if (e) throw new Error("Could not upload the photo. Check your signal and try again.");
      }
      if (signed && pad.current && outcome !== "failed") {
        const uri = await captureRef(pad, { format: "png", quality: 1, result: "tmpfile" });
        signaturePath = `${tenantId}/${stop.id}/signature-${id}.png`;
        const { error: e } = await supabase.storage.from("delivery-proofs").upload(signaturePath, await bytes(uri), { contentType: "image/png" });
        if (e) throw new Error("Could not upload the signature. Check your signal and try again.");
      }
      const { error: e } = await supabase.rpc("complete_stop", {
        p_stop_id: stop.id,
        p_proof: {
          id,
          outcome,
          received_by: needsReceiver ? receivedBy.trim() : null,
          partial_notes: needsNotes ? notes.trim() : null,
          photo_path: photoPath,
          signature_path: signaturePath,
          lon: fix?.position[0] ?? null,
          lat: fix?.position[1] ?? null,
          accuracy_m: fix ? Math.round(fix.accuracy) : null,
          captured_at: new Date().toISOString(),
        },
      });
      if (e) throw new Error(e.message);
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card style={{ gap: 16 }}>
      <View>
        <Text style={styles.eyebrow}>Proof of delivery</Text>
        <Text weight="semibold" size={18} style={{ marginTop: 4 }}>You are at {stop.location.name}</Text>
        {stop.order && <Text muted size={14}>{stop.order.reference}, {stop.order.customer_name}, {stop.order.cartons} {loadUnit}</Text>}
        {stop.order?.invoice_pdf_path && <Button kind="secondary" title="Open invoice" style={{ marginTop: 12 }} onPress={() => onOpenInvoice(stop.order!.invoice_pdf_path!)} />}
      </View>

      <View accessibilityRole="radiogroup" accessibilityLabel="What happened" style={{ gap: 8 }}>
        <Text style={styles.label}>What happened</Text>
        {OUTCOMES.map(([value, text]) => {
          const on = outcome === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => setOutcome(value)}
              style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: on ? colors.blue : colors.line, backgroundColor: on ? colors.selectBg : colors.white }}
            >
              <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: on ? colors.blue : colors.muted, alignItems: "center", justifyContent: "center" }}>
                {on && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.blue }} />}
              </View>
              <Text>{text}</Text>
            </Pressable>
          );
        })}
      </View>

      {needsNotes && (
        <View>
          <Text style={styles.label}>{outcome === "failed" ? "What happened" : "What was short or returned"}</Text>
          <TextInput style={[styles.input, { minHeight: 80, paddingTop: 10, textAlignVertical: "top" }]} multiline value={notes} onChangeText={setNotes} />
        </View>
      )}
      {needsReceiver && (
        <View>
          <Text style={styles.label}>Received by</Text>
          <TextInput style={styles.input} value={receivedBy} onChangeText={setReceivedBy} autoComplete="off" autoCorrect={false} />
        </View>
      )}

      <View>
        <Text style={styles.label}>Photo</Text>
        <Button kind="secondary" title={photo ? "Take again" : "Take photo"} onPress={() => void takePhoto()} />
        {photo && <Image source={{ uri: photo.uri }} accessibilityLabel="Photo of the delivery" style={{ marginTop: 8, height: 180, borderRadius: 8, borderWidth: 1, borderColor: colors.line }} resizeMode="cover" />}
      </View>

      {outcome !== "failed" && (
        <View>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.label}>Signature</Text>
            {signed && (
              <Pressable accessibilityRole="button" hitSlop={12} onPress={() => setStrokes([])}>
                <Text size={14} style={{ color: colors.blue, textDecorationLine: "underline" }}>Clear signature</Text>
              </Pressable>
            )}
          </View>
          <View
            ref={pad}
            collapsable={false}
            accessibilityLabel="Signature pad. Ask the customer to sign with a finger."
            style={{ height: 160, borderRadius: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white }}
            onTouchStart={() => onSigning?.(true)}
            onTouchEnd={() => onSigning?.(false)}
            onTouchCancel={() => onSigning?.(false)}
            {...responder.panHandlers}
          >
            <Svg width="100%" height="100%" pointerEvents="none">
              {[...strokes, current].filter(Boolean).map((d, i) => (
                <Path key={i} d={d} stroke={colors.text} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              ))}
            </Svg>
          </View>
        </View>
      )}

      {error && <Notice tone="error">{error}</Notice>}
      <Button title="Complete delivery" busy={saving} disabled={!ready} onPress={() => void submit()} />
      {!ready && <Text muted size={14}>{needsNotes && !notes.trim() ? "Say what happened." : "Enter who received the goods."}</Text>}
    </Card>
  );
}
