import { useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WEB_URL } from "./config";
import { LogoMark } from "./icons";
import { supabase } from "./supabase";
import { colors } from "./theme";
import { Button, Card, Notice, styles, Text } from "./ui";

export function SignIn() {
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (e) setError(e.message === "Invalid login credentials" ? "That email and password do not match." : "Could not sign in. Check your signal and try again.");
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.page }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 20, paddingTop: insets.top + 20 }}>
        <View style={{ alignItems: "center", marginBottom: 24, gap: 12 }}>
          <LogoMark size={56} />
          <Text weight="semibold" size={24} style={{ color: colors.navy }}>Drivo</Text>
          <Text muted size={14}>Sign in with the account your company gave you.</Text>
        </View>
        <Card style={{ gap: 16 }}>
          <View>
            <Text style={styles.label}>Email</Text>
            <TextInput style={styles.input} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="username" />
          </View>
          <View>
            <Text style={styles.label}>Password</Text>
            <TextInput style={styles.input} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={() => void submit()} />
          </View>
          {error && <Notice tone="error">{error}</Notice>}
          <Button title="Sign in" busy={busy} disabled={!email.trim() || !password} onPress={() => void submit()} />
          <Pressable accessibilityRole="link" hitSlop={12} onPress={() => void Linking.openURL(`${WEB_URL}/forgot-password`)} style={{ alignSelf: "center", minHeight: 44, justifyContent: "center" }}>
            <Text size={14} style={{ color: colors.blue, textDecorationLine: "underline" }}>Forgot password</Text>
          </Pressable>
          <View style={{ flexDirection: "row", justifyContent: "center", gap: 24 }}>
            <Pressable accessibilityRole="link" hitSlop={12} onPress={() => void Linking.openURL(`${WEB_URL}/privacy`)} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text size={14} muted style={{ textDecorationLine: "underline" }}>Privacy policy</Text>
            </Pressable>
            <Pressable accessibilityRole="link" hitSlop={12} onPress={() => void Linking.openURL(`${WEB_URL}/support`)} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text size={14} muted style={{ textDecorationLine: "underline" }}>Support</Text>
            </Pressable>
          </View>
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
