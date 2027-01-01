import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { authAPI } from '../api/authAPI';

const NativeWebView = Platform.OS !== 'web' ? require('react-native-webview').WebView : null;

const DEFAULT_LAT = 12.9716;
const DEFAULT_LNG = 77.5946;

const buildMapHtml = (lat, lng) => `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #f3f4f6; }
    .leaflet-control-attribution { font-size: 9px !important; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    (function () {
      var startLat = ${Number(lat)};
      var startLng = ${Number(lng)};
      var map = L.map('map', { zoomControl: true }).setView([startLat, startLng], 16);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);

      var marker = L.marker([startLat, startLng], { draggable: true }).addTo(map);

      function notify(la, ln) {
        var payload = JSON.stringify({ type: 'pin_moved', lat: la, lng: ln });
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(payload);
        } else if (window.parent && window.parent !== window) {
          window.parent.postMessage(payload, '*');
        }
      }

      marker.on('dragend', function () {
        var pos = marker.getLatLng();
        notify(pos.lat, pos.lng);
      });

      map.on('click', function (e) {
        marker.setLatLng(e.latlng);
        notify(e.latlng.lat, e.latlng.lng);
      });
    })();
  </script>
</body>
</html>`;

const MapPickerModal = ({ visible, initialLat, initialLng, onClose, onConfirm }) => {
  const startLat = initialLat != null ? initialLat : DEFAULT_LAT;
  const startLng = initialLng != null ? initialLng : DEFAULT_LNG;

  const [coords, setCoords] = useState({ latitude: startLat, longitude: startLng });
  const [previewAddr, setPreviewAddr] = useState('');
  const [addrData, setAddrData] = useState(null);
  const [loadingAddr, setLoadingAddr] = useState(false);
  const reqIdRef = useRef(0);

  // Reset starting coordinates whenever modal opens
  useEffect(() => {
    if (visible) {
      setCoords({ latitude: startLat, longitude: startLng });
      setPreviewAddr('');
      setAddrData(null);
    }
  }, [visible, startLat, startLng]);

  // Reverse-geocode selected coordinates with debounce
  useEffect(() => {
    if (!visible) return undefined;
    const reqId = ++reqIdRef.current;
    const timer = setTimeout(async () => {
      setLoadingAddr(true);
      try {
        const data = await authAPI.reverseGeocode(coords.latitude, coords.longitude);
        if (reqId !== reqIdRef.current) return;
        if (data?.success && data?.address) {
          setAddrData(data.address);
          setPreviewAddr(data.address.fullAddress || data.locationText || '');
        } else {
          setAddrData(null);
          setPreviewAddr('');
        }
      } catch (_) {
        if (reqId === reqIdRef.current) {
          setAddrData(null);
          setPreviewAddr('');
        }
      } finally {
        if (reqId === reqIdRef.current) setLoadingAddr(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [visible, coords.latitude, coords.longitude]);

  const handleMessagePayload = useCallback((raw) => {
    try {
      const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (msg?.type === 'pin_moved' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
        setCoords({ latitude: msg.lat, longitude: msg.lng });
      }
    } catch (_) {}
  }, []);

  // Web iframe postMessage listener
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return undefined;
    const onMsg = (event) => handleMessagePayload(event.data);
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [visible, handleMessagePayload]);

  const mapHtml = useMemo(
    () => buildMapHtml(startLat, startLng),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, startLat, startLng]
  );

  const handleConfirm = useCallback(() => {
    onConfirm?.({
      latitude: coords.latitude,
      longitude: coords.longitude,
      addressData: addrData,
      formattedAddress: previewAddr,
    });
  }, [coords, addrData, previewAddr, onConfirm]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
            <MaterialCommunityIcons name="close" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Select from Maps</Text>
            <Text style={styles.subtitle}>Tap anywhere or drag the pin to adjust</Text>
          </View>
        </View>

        {/* Map */}
        <View style={styles.mapWrap}>
          {visible && Platform.OS === 'web' ? (
            <iframe
              title="Select location on map"
              srcDoc={mapHtml}
              style={{ width: '100%', height: '100%', border: 'none' }}
            />
          ) : visible && NativeWebView ? (
            <NativeWebView
              originWhitelist={['*']}
              source={{ html: mapHtml }}
              onMessage={(e) => handleMessagePayload(e.nativeEvent.data)}
              javaScriptEnabled
              domStorageEnabled
              style={{ flex: 1 }}
            />
          ) : null}
        </View>

        {/* Bottom confirmation card */}
        <View style={styles.footer}>
          <View style={styles.addrRow}>
            <MaterialCommunityIcons
              name="map-marker"
              size={22}
              color={colors.accentAmber}
              style={{ marginTop: 2 }}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.addrLabel}>Selected Location</Text>
              {loadingAddr ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator size="small" color={colors.accentAmber} />
                  <Text style={styles.loadingText}>Fetching address…</Text>
                </View>
              ) : (
                <Text style={styles.addrText} numberOfLines={2}>
                  {previewAddr || `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`}
                </Text>
              )}
            </View>
          </View>

          <LinearGradient
            colors={[colors.gradientStart, colors.gradientEnd]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.confirmBtn}
          >
            <TouchableOpacity
              style={styles.confirmBtnTouch}
              onPress={handleConfirm}
              activeOpacity={0.85}
            >
              <Text style={styles.confirmBtnText}>Confirm Location</Text>
            </TouchableOpacity>
          </LinearGradient>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 54 : 16,
    paddingBottom: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  mapWrap: {
    flex: 1,
    backgroundColor: colors.surfaceElevated,
  },
  footer: {
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: Platform.OS === 'ios' ? 28 : 18,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 12,
  },
  addrRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  addrLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 3,
  },
  addrText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    lineHeight: 19,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    color: colors.textMuted,
  },
  confirmBtn: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  confirmBtnTouch: {
    paddingVertical: 15,
    alignItems: 'center',
  },
  confirmBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
    letterSpacing: 0.3,
  },
});

export default MapPickerModal;
