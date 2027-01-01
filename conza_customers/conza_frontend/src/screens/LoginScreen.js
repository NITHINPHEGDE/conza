import React, { useState, useCallback } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, Image,
  ActivityIndicator, ScrollView, StatusBar, KeyboardAvoidingView, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  useFonts, OpenSans_400Regular, OpenSans_700Bold, OpenSans_800ExtraBold,
} from '@expo-google-fonts/open-sans';
import { useAuth } from '../hooks/useAuth';
import { Icon, HeroSwooshUnderline } from '../components/SignupArtwork';

const ART = require('../../assets/images/login_art.png');
const LOGO = require('../../assets/images/login_logo.png');
const BG = '#FBFAF5';

const LoginScreen = ({ navigation }) => {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const { login, loading, error } = useAuth();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [fontsLoaded, fontError] = useFonts({
    OpenSans_400Regular, OpenSans_700Bold, OpenSans_800ExtraBold,
  });

  const handleLogin = useCallback(async () => { await login(phone, password); }, [login, phone, password]);
  const handleGoSignup = useCallback(() => navigation.navigate('Signup'), [navigation]);

  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: BG }} />;

  // All sizes are pixels of the 767px-wide reference
  const s = Math.min(width, 430) / 767;
  const p = (n) => n * s;
  const colW = p(767);
  const topPad = Math.max(p(147), insets.top + 4);

  const T = ({ size, weight = '400Regular', color = '#1F1D1A', line = size * 1.4, style, children, ...rest }) => (
    <Text
      allowFontScaling={false}
      style={[{ fontFamily: `OpenSans_${weight}`, fontSize: p(size), lineHeight: p(line), color, includeFontPadding: false }, style]}
      {...rest}
    >
      {children}
    </Text>
  );

  const pill = {
    flexDirection: 'row', alignItems: 'center', height: p(84), borderRadius: p(42),
    borderWidth: p(2), borderColor: '#E2DED3', backgroundColor: '#FFF',
    paddingLeft: p(25), paddingRight: p(24), marginTop: p(9),
    shadowColor: '#000', shadowOpacity: 0.07, shadowRadius: p(10),
    shadowOffset: { width: 0, height: p(5) }, elevation: 2,
  };
  const input = {
    flex: 1, minWidth: 0, height: '100%', padding: 0,
    fontFamily: 'OpenSans_400Regular', fontSize: p(25), color: '#1F1D1A',
  };
  const slop = { top: 12, bottom: 12, left: 12, right: 12 };

  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
          contentContainerStyle={{ flexGrow: 1, paddingTop: topPad, paddingBottom: Math.max(insets.bottom, p(30)) }}
        >
          <Image
            source={ART}
            style={{ position: 'absolute', left: (width - colW) / 2, top: topPad - p(147), width: colW, height: p(1302) }}
          />

          <View style={{ width: colW, alignSelf: 'center', paddingLeft: p(43), paddingRight: p(43) }}>
            <View style={{ flexDirection: 'row', height: p(102) }}>
              <Image source={LOGO} style={{ width: p(102), height: p(102) }} />
              <View style={{ marginLeft: p(22), paddingTop: p(11) }}>
                <T size={51} weight="700Bold" line={58}>CONZA</T>
                <T size={20} color="#55524A" line={28} style={{ letterSpacing: p(2.5), marginTop: p(-5) }}>CONSTRUCTION</T>
              </View>
            </View>

            <T size={62} weight="800ExtraBold" line={76} style={{ marginTop: p(60) }}>Welcome</T>
            <T size={62} weight="800ExtraBold" line={76} color="#F3AC25" style={{ marginTop: p(-1) }}>Back!</T>
            <View style={{ marginTop: p(-8), alignSelf: 'flex-start' }}>
              <HeroSwooshUnderline width={p(183)} height={p(20)} />
            </View>
            <T size={24} line={34} color="#55524A" style={{ marginTop: p(16) }}>
              {'Good to see you again.\nSign in to your workspace.'}
            </T>

            {error ? (
              <T size={24} color="#DC2626" style={{ marginTop: p(12), textAlign: 'center' }}>{error}</T>
            ) : null}

            <T size={22} weight="700Bold" line={32} color="#5F5A4E" style={{ marginTop: p(51) }}>Phone Number</T>
            <View style={pill}>
              <Icon name="phone" size={p(37)} />
              <View style={{ width: p(37), height: p(26), marginLeft: p(13) }}>
                <View style={{ flex: 1, backgroundColor: '#FF9933' }} />
                <View style={{ flex: 1, backgroundColor: '#FFF', alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{ width: p(7), height: p(7), borderRadius: p(4), borderWidth: 1, borderColor: '#000080' }} />
                </View>
                <View style={{ flex: 1, backgroundColor: '#138808' }} />
              </View>
              <View style={{ marginLeft: p(12), borderLeftWidth: p(7), borderRightWidth: p(7), borderTopWidth: p(9), borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: '#4A473F' }} />
              <TextInput
                style={[input, { marginLeft: p(22) }]}
                allowFontScaling={false}
                value={phone}
                onChangeText={setPhone}
                placeholder="+91 9876543210"
                placeholderTextColor="#9A978F"
                keyboardType="phone-pad"
              />
            </View>

            <T size={22} weight="700Bold" line={32} color="#5F5A4E" style={{ marginTop: p(30) }}>Password</T>
            <View style={pill}>
              <Icon name="lock" size={p(37)} />
              <TextInput
                style={[input, { marginLeft: p(15) }]}
                allowFontScaling={false}
                value={password}
                onChangeText={setPassword}
                placeholder="Enter your password"
                placeholderTextColor="#9A978F"
                secureTextEntry={!showPassword}
                autoCapitalize="none"
              />
              <TouchableOpacity
                onPress={() => setShowPassword((v) => !v)}
                hitSlop={slop}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={p(40)} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity onPress={() => setShowHelp(true)} hitSlop={slop} style={{ alignSelf: 'flex-end', marginTop: p(15) }}>
              <T size={23.5} line={34} color="#EAB030">Forgot Password?</T>
            </TouchableOpacity>
            {showHelp ? (
              <T size={20} color="#55524A" style={{ textAlign: 'right' }}>
                Password reset isn’t available yet. Please contact support.
              </T>
            ) : null}

            <TouchableOpacity onPress={handleLogin} disabled={loading} activeOpacity={0.85} style={{ marginTop: p(48) }}>
              <LinearGradient
                colors={['#F8C93E', '#F3A900']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ height: p(95), borderRadius: p(48), alignItems: 'center', justifyContent: 'center' }}
              >
                {loading ? (
                  <ActivityIndicator color="#1F1D1A" />
                ) : (
                  <T size={30} weight="800ExtraBold">Login →</T>
                )}
              </LinearGradient>
            </TouchableOpacity>

            <TouchableOpacity onPress={handleGoSignup} activeOpacity={0.7} style={{ alignSelf: 'center', marginTop: p(43) }}>
              <T size={24.5} line={36} color="#55524A">
                Don't have an account?{' '}
                <Text style={{ fontFamily: 'OpenSans_700Bold', color: '#F3AC25', textDecorationLine: 'underline' }}>Sign Up</Text>
              </T>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

export default LoginScreen;
