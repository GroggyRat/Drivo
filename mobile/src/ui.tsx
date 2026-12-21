import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text as RNText, type StyleProp, type TextProps, View, type ViewStyle } from "react-native";
import { colors, fonts, radius } from "./theme";

export function Text({ style, weight = "regular", muted, size = 16, ...rest }: TextProps & { weight?: keyof typeof fonts; muted?: boolean; size?: number }) {
  return (
    <RNText
      {...rest}
      style={[{ fontFamily: fonts[weight], fontSize: size, color: muted ? colors.muted : colors.text, fontVariant: ["tabular-nums"] }, style]}
    />
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

type ButtonProps = {
  title: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "onDark";
  disabled?: boolean;
  busy?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

/** Black primary, white secondary with a 1px border. 44pt tall at least. */
export function Button({ title, onPress, kind = "primary", disabled, busy, small, style, accessibilityLabel }: ButtonProps) {
  const off = disabled || busy;
  const fg = kind === "primary" || kind === "onDark" ? colors.white : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        small && styles.small,
        kind === "primary" && { backgroundColor: colors.black, borderColor: colors.black },
        kind === "secondary" && { backgroundColor: colors.white, borderColor: colors.line },
        kind === "onDark" && { backgroundColor: "transparent", borderColor: "rgba(255,255,255,0.4)" },
        (pressed || off) && { opacity: off ? 0.5 : 0.8 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text weight="medium" size={small ? 14 : 16} style={{ color: fg, textAlign: "center" }}>{title}</Text>}
    </Pressable>
  );
}

export function Notice({ tone, children }: { tone: "error" | "warn" | "plain"; children: ReactNode }) {
  const bg = tone === "error" ? colors.dangerBg : tone === "warn" ? colors.warnBg : colors.white;
  const fg = tone === "error" ? colors.danger : tone === "warn" ? colors.warnText : colors.text;
  return (
    <View accessibilityRole={tone === "error" ? "alert" : undefined} style={[styles.notice, { backgroundColor: bg }, tone === "plain" && { borderWidth: 1, borderColor: colors.line }]}>
      <Text size={14} style={{ color: fg }}>{children}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: radius, padding: 12 },
  button: { minHeight: 48, paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  small: { minHeight: 44, paddingHorizontal: 12 },
  notice: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingHorizontal: 12, fontFamily: fonts.regular, fontSize: 16, color: colors.text, backgroundColor: colors.white },
  label: { fontFamily: fonts.medium, fontSize: 14, color: colors.text, marginBottom: 4 },
  eyebrow: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 0.6, textTransform: "uppercase", color: colors.muted },
});
