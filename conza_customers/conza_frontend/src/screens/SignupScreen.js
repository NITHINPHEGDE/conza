import React, { useState, useCallback, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, Image,
  ActivityIndicator, ScrollView, StatusBar, KeyboardAvoidingView, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  useFonts, OpenSans_400Regular, OpenSans_600SemiBold,
  OpenSans_700Bold, OpenSans_800ExtraBold,
} from '@expo-google-fonts/open-sans';
import { useAuth } from '../hooks/useAuth';
import {
  Icon, ConzaBrandMark, HeroSwooshUnderline,
} from '../components/SignupArtwork';

const FIELDS = [
  { key: 'fullName', label: 'Full Name', placeholder: 'Ravi Kumar', keyboard: 'default', icon: 'user' },
  { key: 'phone', label: 'Phone Number', placeholder: '+91 9876543210', keyboard: 'phone-pad', icon: 'phone' },
  { key: 'email', label: 'Email (optional)', placeholder: 'ravi@email.com', keyboard: 'email-address', icon: 'mail' },
  { key: 'password', label: 'Password', placeholder: 'Min 6 characters', keyboard: 'default', icon: 'lock', secure: true },
];

const SignupScreen = ({ navigation }) => {
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const { signup, loading, error } = useAuth();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef(null);
  const fieldY = useRef({});
  const [fontsLoaded, fontError] = useFonts({
    OpenSans_400Regular, OpenSans_600SemiBold, OpenSans_700Bold, OpenSans_800ExtraBold,
  });

  const update = useCallback((key, val) => setForm((f) => ({ ...f, [key]: val })), []);
  const handleSignup = useCallback(async () => { await signup(form); }, [signup, form]);
  const handleGoLogin = useCallback(() => navigation.navigate('Login'), [navigation]);

  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#FFF' }} />;

  // All sizes below are pixels of the 672-wide reference, scaled by s
  const s = Math.min(width, 430) / 672;
  const p = (n) => n * s;
  const colW = p(672);
  const topPad = insets.top + p(8);

  const type = (size, weight = '400Regular', color = '#121417', line = size * 1.36) => ({
    fontFamily: `OpenSans_${weight}`,
    fontSize: p(size),
    lineHeight: p(line),
    color,
    includeFontPadding: false,
  });
  // Font sizes below are measured for Open Sans, so no auto-shrink is needed

  return (
    <View style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
      <StatusBar barStyle="dark-content" />
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden', alignItems: 'center' }}>
        <Image
          source={require('../../assets/images/signup_art.png')}
          style={{ width: colW, height: p(1532), marginTop: topPad - p(105) }}
          resizeMode="contain"
        />
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
          contentContainerStyle={{ flexGrow: 1, paddingTop: topPad, paddingBottom: Math.max(insets.bottom, p(16)) }}
        >
          <View style={{ width: colW, flex: 1, alignSelf: 'center', paddingLeft: p(51), paddingRight: p(51), justifyContent: 'space-between' }}>
            <View>
              <View style={{ flexDirection: 'row', marginLeft: p(-11), height: p(104) }}>
                <ConzaBrandMark width={p(91)} height={p(104)} />
                <View style={{ marginLeft: p(14), paddingTop: p(20) }}>
                  <Text allowFontScaling={false} style={type(50, '700Bold', '#1D2024', 52)}>CONZA</Text>
                  <Text allowFontScaling={false} style={[type(20, '600SemiBold', '#1D2024', 26), { marginTop: p(-5), letterSpacing: p(2.2) }]}>CONSTRUCTION</Text>
                </View>
              </View>

              <Text allowFontScaling={false} style={[type(50, '800ExtraBold', '#121417', 60), { marginTop: p(16) }]}>Help us to</Text>
              <Text allowFontScaling={false} style={[type(49, '800ExtraBold', '#E4A01B', 58), { marginTop: p(-2) }]}>know about you</Text>
              <View style={{ marginTop: p(-8), marginLeft: p(150) }}>
                <HeroSwooshUnderline width={p(260)} height={p(28)} />
              </View>
            </View>

            {error ? (
              <Text style={[type(22, '600SemiBold', '#DC2626'), { backgroundColor: '#FEE2E2', padding: p(12), borderRadius: p(16), textAlign: 'center' }]}>
                {error}
              </Text>
            ) : null}

            {FIELDS.map((f) => (
              <View
                key={f.key}
                onLayout={(e) => { fieldY.current[f.key] = e.nativeEvent.layout.y; }}
              >
                <Text allowFontScaling={false} style={[type(23, '600SemiBold', '#121417', 28), { marginBottom: p(8) }]}>{f.label}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', height: p(74), borderRadius: p(37), borderWidth: p(2), borderColor: '#CFCCC4', backgroundColor: '#FFF', paddingLeft: p(26), paddingRight: p(26) }}>
                  <Icon name={f.icon} size={p(35)} />
                  <TextInput
                    style={[type(25), { lineHeight: undefined, flex: 1, height: '100%', padding: 0, marginLeft: p(14) }]}
                    allowFontScaling={false}
                    placeholder={f.placeholder}
                    placeholderTextColor="#6D6D6D"
                    keyboardType={f.keyboard}
                    secureTextEntry={Boolean(f.secure && !showPassword)}
                    value={form[f.key]}
                    onChangeText={(v) => update(f.key, v)}
                    autoCapitalize={f.key === 'email' || f.key === 'password' ? 'none' : 'words'}
                    onFocus={() => scrollRef.current?.scrollTo({ y: Math.max(0, fieldY.current[f.key] - p(60)), animated: true })}
                  />
                  {f.secure && (
                    <TouchableOpacity
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                      accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <Icon name={showPassword ? 'eye' : 'eyeOff'} size={p(38)} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))}

            <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: p(16), borderWidth: p(2), borderColor: '#FBE3A0', borderLeftWidth: p(9), borderLeftColor: '#FDB71B', backgroundColor: '#FEF8E4', paddingVertical: p(14), paddingHorizontal: p(18) }}>
              <Icon name="pin" size={p(34)} />
              <Text allowFontScaling={false} style={[type(22.5, '600SemiBold', '#121417', 31), { marginLeft: p(12), flex: 1 }]}>
                {'We’ll ask for location permission to\nfind nearby workers'}
              </Text>
            </View>

            <View style={{ borderRadius: p(41), shadowColor: '#FDAE05', shadowOpacity: 0.3, shadowRadius: p(16), shadowOffset: { width: 0, height: p(8) }, elevation: 5, backgroundColor: '#FDB918' }}>
              <TouchableOpacity onPress={handleSignup} disabled={loading} activeOpacity={0.85}>
                <LinearGradient
                  colors={['#FECB2A', '#FDAE05']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ height: p(82), borderRadius: p(41), flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                >
                  {loading ? (
                    <ActivityIndicator color="#121417" />
                  ) : (
                    <>
                      <Text allowFontScaling={false} style={[type(29, '700Bold'), { marginRight: p(12) }]}>Create Account</Text>
                      <Icon name="arrow" size={p(32)} />
                    </>
                  )}
                </LinearGradient>
              </TouchableOpacity>
            </View>

            <TouchableOpacity onPress={handleGoLogin} activeOpacity={0.7} style={{ alignSelf: 'center' }}>
              <Text allowFontScaling={false} style={type(23, '400Regular', '#121417', 32)}>
                Already have an account?{' '}
                <Text style={{ fontFamily: 'OpenSans_600SemiBold', color: '#E6A21A', textDecorationLine: 'underline' }}>Log in</Text>
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

export default SignupScreen;
