import React, { useState, useCallback, useMemo } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ActivityIndicator, ScrollView, StatusBar, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import {
  ConzaBrandMark,
  HeroSwooshUnderline,
  SignupBackgroundArtwork,
} from '../components/SignupArtwork';

const BG_GRAD     = ['#FFFFFF', '#FFFFFF'];
const BTN_GRAD    = ['#FFC524', '#F8A800'];
const GRAD_START  = { x: 0, y: 0 };
const GRAD_END    = { x: 1, y: 0 };

const FIELDS = [
  { key: 'fullName', label: 'Full Name',        placeholder: 'Ravi Kumar',       keyboard: 'default',       icon: 'account-outline' },
  { key: 'phone',    label: 'Phone Number',     placeholder: '+91 9876543210',   keyboard: 'phone-pad',     icon: 'phone-outline' },
  { key: 'email',    label: 'Email (optional)', placeholder: 'ravi@email.com',   keyboard: 'email-address', icon: 'email-outline' },
  { key: 'password', label: 'Password',         placeholder: 'Min 6 characters', keyboard: 'default',       icon: 'lock-outline', secure: true },
];

const SignupScreen = ({ navigation }) => {
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const { signup, loading, error } = useAuth();

  const update = useCallback((key, val) => setForm((f) => ({ ...f, [key]: val })), []);
  const handleSignup  = useCallback(async () => { await signup(form); }, [signup, form]);
  const handleGoLogin = useCallback(() => navigation.navigate('Login'), [navigation]);

  const fieldHandlers = useMemo(
    () => Object.fromEntries(FIELDS.map((f) => [f.key, (v) => update(f.key, v)])),
    [update]
  );

  return (
    <LinearGradient colors={BG_GRAD} style={styles.root}>
      <StatusBar barStyle="dark-content" />
      <SignupBackgroundArtwork />

      <SafeAreaView style={styles.safe}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Brand Header */}
            <View style={styles.brandRow}>
              <ConzaBrandMark width={56} height={52} />
              <View style={styles.brandTextWrap}>
                <Text style={styles.brandTitle}>CONZA</Text>
                <Text style={styles.brandSub}>CONSTRUCTION</Text>
              </View>
            </View>

            {/* Hero Title */}
            <View style={styles.heroWrap}>
              <Text style={styles.heroTop}>Help us to</Text>
              <View style={styles.heroHighlightWrap}>
                <Text style={styles.heroBottom}>know about you</Text>
                <HeroSwooshUnderline width={246} />
              </View>
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            {/* Form Fields */}
            {FIELDS.map((f) => (
              <View key={f.key} style={styles.inputGroup}>
                <Text style={styles.label}>{f.label}</Text>
                <View style={styles.inputPill}>
                  <MaterialCommunityIcons
                    name={f.icon}
                    size={20}
                    color="#1A1814"
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder={f.placeholder}
                    keyboardType={f.keyboard}
                    secureTextEntry={Boolean(f.secure && !showPassword)}
                    value={form[f.key]}
                    onChangeText={fieldHandlers[f.key]}
                    placeholderTextColor="#6E6B64"
                    autoCapitalize={f.key === 'email' || f.key === 'password' ? 'none' : 'words'}
                  />
                  {f.secure && (
                    <TouchableOpacity
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      activeOpacity={0.7}
                    >
                      <MaterialCommunityIcons
                        name={showPassword ? 'eye-outline' : 'eye-off-outline'}
                        size={21}
                        color="#1A1814"
                      />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))}

            {/* Location Permission Note */}
            <View style={styles.locationNote}>
              <MaterialCommunityIcons
                name="map-marker-outline"
                size={20}
                color="#1A1814"
                style={styles.locationIcon}
              />
              <Text style={styles.locationNoteText}>
                We'll ask for location permission to find nearby workers
              </Text>
            </View>

            {/* CTA Button */}
            <LinearGradient colors={BTN_GRAD} style={styles.btn} start={GRAD_START} end={GRAD_END}>
              <TouchableOpacity
                style={styles.btnTouch}
                onPress={handleSignup}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#1A1814" />
                ) : (
                  <View style={styles.btnInner}>
                    <Text style={styles.btnText}>Create Account</Text>
                    <MaterialCommunityIcons name="arrow-right" size={20} color="#1A1814" />
                  </View>
                )}
              </TouchableOpacity>
            </LinearGradient>

            {/* Login Link */}
            <TouchableOpacity onPress={handleGoLogin} activeOpacity={0.7} style={styles.switchWrap}>
              <Text style={styles.switchText}>
                Already have an account? <Text style={styles.switchLink}>Log in</Text>
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safe: {
    flex: 1,
    zIndex: 1,
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 6,
    paddingBottom: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
  },
  brandTextWrap: {
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 25,
    fontWeight: '900',
    color: '#1A1814',
    letterSpacing: 1.4,
    lineHeight: 27,
  },
  brandSub: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#1A1814',
    letterSpacing: 2.5,
    marginTop: 1,
  },
  heroWrap: {
    marginBottom: 12,
  },
  heroTop: {
    fontSize: 33,
    fontWeight: '900',
    color: '#1A1814',
    lineHeight: 38,
    letterSpacing: -0.6,
  },
  heroHighlightWrap: {
    alignSelf: 'flex-start',
  },
  heroBottom: {
    fontSize: 33,
    fontWeight: '900',
    color: '#E19E1A',
    lineHeight: 38,
    letterSpacing: -0.6,
  },
  error: {
    backgroundColor: '#FEE2E2',
    color: '#DC2626',
    padding: 12,
    borderRadius: 14,
    marginBottom: 14,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  inputGroup: {
    marginBottom: 8,
  },
  label: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#1A1814',
    marginBottom: 4,
    marginLeft: 2,
  },
  inputPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#C8C5BE',
    paddingHorizontal: 18,
    height: 44,
  },
  inputIcon: {
    marginRight: 12,
  },
  input: {
    flex: 1,
    fontSize: 15,
    color: '#1A1814',
    paddingVertical: 8,
  },
  locationNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FDF6DF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#EFE4C3',
    borderLeftWidth: 4.5,
    borderLeftColor: '#F5AD18',
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginTop: 4,
    marginBottom: 12,
    gap: 12,
  },
  locationIcon: {
    marginTop: 1,
  },
  locationNoteText: {
    flex: 1,
    fontSize: 13.5,
    color: '#1A1814',
    fontWeight: '500',
    lineHeight: 19,
  },
  btn: {
    borderRadius: 999,
    overflow: 'hidden',
    marginBottom: 12,
    shadowColor: '#F5AD18',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 4,
  },
  btnTouch: {
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  btnText: {
    fontSize: 17,
    fontWeight: '800',
    color: '#1A1814',
  },
  switchWrap: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  switchText: {
    textAlign: 'center',
    color: '#2E2C26',
    fontSize: 14,
    fontWeight: '500',
  },
  switchLink: {
    color: '#D89614',
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
});

export default SignupScreen;
