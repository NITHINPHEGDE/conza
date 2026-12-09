import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as Location from 'expo-location';
import { workerAPI  } from '../api/workerAPI';
import { bookingAPI } from '../api/bookingAPI';
import { authAPI    } from '../api/authAPI';
import { walletAPI  } from '../api/walletAPI';
import { productAPI } from '../api/productAPI';
import { projectAPI } from '../api/projectAPI';
import { fetchCustomerBanners } from '../api/bannerAPI';

import { socket, connectSocket } from '../utils/socket';

export const EMPTY_ARRAY = [];
const EMPTY_OBJ   = {};

const liveKmToMinutes = (km) => {
  const base = km * 1.5;
  const extra = Math.floor(km / 5) * 3;
  return Math.max(1, Math.round(base + extra));
};

const computeLiveDistance = (location, userLat, userLng) => {
  const coords = location && location.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return {};
  if (userLat == null || userLng == null) return {};

  const wLng = Number(coords[0]);
  const wLat = Number(coords[1]);
  const uLat = Number(userLat);
  const uLng = Number(userLng);
  if (![wLng, wLat, uLat, uLng].every(Number.isFinite)) return {};
  if (wLat === 0 && wLng === 0) return {};

  const R = 6371;
  const dLat = ((wLat - uLat) * Math.PI) / 180;
  const dLng = ((wLng - uLng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((uLat * Math.PI) / 180) * Math.cos((wLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  const distKm = parseFloat((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));

  return { distance: `${liveKmToMinutes(distKm)} min away`, distanceKm: distKm };
};

// A socket event is only acted on when a customer is logged in AND the event
// (if it carries an owner) belongs to that customer. Prevents another
// customer's booking events from raising popups or mutating local state.
const isOwnSocketEvent = (get, data) => {
  const myId = get().userProfile?._id?.toString();
  if (!myId) return false;
  const owner = data?.customerId?.toString();
  return !owner || owner === myId;
};

// Strict variant used for every event that raises a popup / toast / banner.
// It never fails open: the event must either carry this customer's id, or
// (when it carries no owner) reference a booking this customer already owns.
const isOwnBookingPopupEvent = (get, data) => {
  const myId = get().userProfile?._id?.toString();
  if (!myId) return false;

  const owner = data?.customerId?.toString();
  if (owner) return owner === myId;

  const bookingId = data?.bookingId?.toString();
  if (!bookingId) return false;

  const s = get();
  const sameId = (b) => b?._id?.toString() === bookingId;
  return (
    s.activeBookingId?.toString() === bookingId ||
    sameId(s.activeBooking) ||
    (s.activeBookings || []).some(sameId) ||
    (s.labourBookings || []).some(sameId)
  );
};
import api from '../api/axiosInstance';

// In-flight request deduplication promise for canonical bookings fetch
let inFlightMyBookingsPromise = null;

// Search request sequence counters for stale response protection
let materialSearchSeq = 0;
let rentalSearchSeq   = 0;

const normalizeMaterialProduct = (p) => {
  const mrp = (p.mrp !== undefined && p.mrp !== null && Number(p.mrp) > Number(p.price)) ? Number(p.mrp) : null;
  const discountPercent = mrp ? Math.round(((mrp - p.price) / mrp) * 100) : 0;
  return {
    id:          p._id?.toString() || p.id,
    name:        p.title,
    price:       p.price,
    mrp,
    discountPercent,
    seller:      p.seller?.shopName || p.seller?.name || 'Vendor',
    unit:        `per ${p.unit || 'piece'}`,
    distance:    '—',
    image:       p.images?.[0] || null,
    images:      Array.isArray(p.images) && p.images.length ? p.images : (p.images?.[0] ? [p.images[0]] : []),
    inStock:     (p.stock > 0) && p.isAvailable,
    rating:      4.5,
    returnable:  false,
    replaceable: false,
    returnPolicy: 'Contact seller for return policy.',
    replacementPolicy: 'Contact seller for replacement policy.',
    sellerId:    p.seller?._id?.toString(),
    sellerPhone: p.seller?.phone,
    sellerCity:  p.seller?.city,
    category:    p.category,
    brand:       p.brand || '',
    description: p.description || '',
  };
};

const normalizeRentalProduct = (p) => {
  const pricePerDay = p.rentalPrice || p.price;
  const mrp = (p.mrp !== undefined && p.mrp !== null && Number(p.mrp) > Number(pricePerDay)) ? Number(p.mrp) : null;
  const discountPercent = mrp ? Math.round(((mrp - pricePerDay) / mrp) * 100) : 0;
  return {
    id:          p._id?.toString() || p.id,
    name:        p.title,
    category:    (p.category || 'Other').toLowerCase().replace(/\s+/g, '_'),
    emoji:       '🏗️',
    pricePerDay,
    mrp,
    discountPercent,
    distance:    '—',
    image:       p.images?.[0] || null,
    images:      Array.isArray(p.images) && p.images.length ? p.images : (p.images?.[0] ? [p.images[0]] : []),
    available:   p.isAvailable && (p.stock > 0),
    rating:      4.5,
    seller:      p.seller?.shopName || p.seller?.name || 'Vendor',
    sellerId:    p.seller?._id?.toString(),
    sellerPhone: p.seller?.phone,
    sellerCity:  p.seller?.city,
    description: p.description || '',
    deposit:     p.deposit || 0,
    minDays:     p.minRentalDays || 1,
    features:    [],
    specs:       [],
  };
};

// Atomically updates all booking collections and derived counts from a socket event
const updateBookingInCollections = (s, bookingId, status, bookingSnapshot) => {
  const idStr = bookingId?.toString();
  const patch = (b) => {
    if (b._id?.toString() !== idStr) return b;
    return bookingSnapshot ? { ...b, ...bookingSnapshot, status } : { ...b, status };
  };
  const myBookings = (s.myBookings || []).map(patch);
  const labourBookings = (s.labourBookings || []).map(patch);
  const activeBookings = myBookings.filter(
    (b) => !['completed', 'cancelled'].includes(b.status)
  );
  const completedOrders = myBookings.filter(
    (b) => b.status === 'completed'
  );
  const activeBooking =
    s.activeBooking?._id?.toString() === idStr
      ? (bookingSnapshot
          ? { ...s.activeBooking, ...bookingSnapshot, status }
          : { ...s.activeBooking, status })
      : s.activeBooking;

  return {
    myBookings,
    labourBookings,
    activeBookings,
    completedOrders,
    derivedCompletedCount: completedOrders.length,
    derivedActiveSitesCount: activeBookings.length,
    activeBooking,
  };
};

// Normalizes a category title into the id format used by the filter chips

// ("Earth Movers" → "earth_movers"), matching how rental items already
// normalize Product.category in fetchRentalData.
const toCategoryId = (name) => (name || '').toLowerCase().trim().replace(/\s+/g, '_');

// Builds the filter-chip category list shown in the customer app. Prefers the
// admin-managed categories fetched from the backend; when none are available
// (offline / not created yet) it derives them from the loaded items so the
// existing filter keeps working exactly as before.
const buildCategoryList = (apiCategories, items, { allEmoji = '🏗️', fallbackEmoji = '📦' } = {}) => {
  const all = [{ id: 'all', label: 'All', emoji: allEmoji, image: null }];

  if (Array.isArray(apiCategories) && apiCategories.length) {
    return [
      ...all,
      ...apiCategories.map((c) => ({
        id:    toCategoryId(c.name),
        label: c.name,
        image: c.image || null,
        emoji: fallbackEmoji,
      })),
    ];
  }

  const seen = new Set();
  const derived = [];
  (items || []).forEach((item) => {
    const raw = (item.category || '').trim();
    if (!raw) return;
    const id = toCategoryId(raw);
    if (seen.has(id)) return;
    seen.add(id);
    derived.push({
      id,
      label: raw.charAt(0).toUpperCase() + raw.slice(1).replace(/_/g, ' '),
      image: null,
      emoji: fallbackEmoji,
    });
  });
  return [...all, ...derived];
};

const useAppStore = create((set, get) => ({

  // ── App init ────────────────────────────────────────────────────────────────
  initialized: false,

  // Location is mandatory for the customer app. App.js reads this to block
  // every screen behind LocationRequiredScreen until it's 'granted'.
  // 'unknown' | 'checking' | 'granted' | 'denied' | 'services_off'
  locationStatus: 'unknown',

  checkLocationPermission: async () => {
    set({ locationStatus: 'checking' });
    try {
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        set({ locationStatus: 'services_off' });
        return false;
      }
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== 'granted') {
        set({ locationStatus: 'denied' });
        return false;
      }
      set({ locationStatus: 'granted' });
      await get().fetchAndSetDeviceLocation();
      return true;
    } catch (e) {
      set({ locationStatus: 'denied' });
      return false;
    }
  },

  requestLocationPermission: async () => {
    try {
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        set({ locationStatus: 'services_off' });
        return false;
      }
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        set({ locationStatus: 'denied' });
        return false;
      }
      set({ locationStatus: 'granted' });
      await get().fetchAndSetDeviceLocation();
      return true;
    } catch (e) {
      set({ locationStatus: 'denied' });
      return false;
    }
  },

  fetchAndSetDeviceLocation: async () => {
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });

      let locationText = '';
      try {
        const [place] = await Location.reverseGeocodeAsync({
          latitude: pos.coords.latitude, longitude: pos.coords.longitude,
        });
        locationText = [place.city, place.region].filter(Boolean).join(', ');
      } catch {
        const data = await authAPI.reverseGeocode(pos.coords.latitude, pos.coords.longitude);
        locationText = data.locationText;
      }

      get().setUserLocation({
        latitude:  pos.coords.latitude,
        longitude: pos.coords.longitude,
        locationText,
      });
      await get().fetchLabourData();
    } catch (e) {
      console.warn('Could not fetch device location:', e.message);
    }
  },

  initApp: async () => {
    // 1. Connect Socket
    connectSocket();
    get().initSocketHandlers();

    // 2. Location gate FIRST — everything else can load in the background,
    // but App.js will show LocationRequiredScreen and block all real
    // screens until this resolves to 'granted'.
    await get().checkLocationPermission();

    // 3. Fetch data that doesn't strictly depend on location
    await Promise.all([
      get().loadPersistedCart(),
      get().fetchMaterials(),
      get().fetchRentalData(),
      get().fetchUserProfile(),
      get().fetchWalletBalance(),
      get().fetchBanners(),
    ]);

    // Guarantee join_customer after both socket and profile are ready
    const userId = get().userProfile?._id;
    if (userId) {
      socket.emit('join_customer', userId.toString());
    }

    // 4. Check for active booking in storage
    const activeId = await AsyncStorage.getItem('activeBookingId');
    if (activeId) {
      set({ activeBookingId: activeId });
      get().fetchActiveBooking(activeId);
    }

    set({ initialized: true });
  },

  // ── Wallet ───────────────────────────────────────────────────────────────────
  walletBalance:        0,
  walletLoading:        false,

  fetchWalletBalance: async () => {
    try {
      set({ walletLoading: true });
      const data = await walletAPI.getBalance();
      set({ walletBalance: data.balance ?? 0 });
    } catch {
      // ignore
    } finally {
      set({ walletLoading: false });
    }
  },

  // ── User / Auth ─────────────────────────────────────────────────────────────
  userProfile:    null,
  profileLoading: false,

  setUserProfile: (user) => {
    const newState = { userProfile: user };
    // Only fall back to the saved profile/account location when we don't
    // already have a live GPS fix — fetchAndSetDeviceLocation() runs before
    // fetchUserProfile() in initApp, so if userLat/userLng are already set
    // they came from the device's actual current position and must NOT be
    // clobbered by a stale saved address. This was why nearby-worker
    // distances showed wrong even when standing right next to a worker.
    const { userLat, userLng } = get();
    if (user?.location?.coordinates && (userLat == null || userLng == null)) {
      const [lng, lat] = user.location.coordinates;
      newState.userLat = lat;
      newState.userLng = lng;
      newState.userLocationText = user.locationText || '';
    }
    // Sync savedAddresses into the dedicated slice whenever profile changes
    if (user?.savedAddresses) {
      newState.savedAddresses = user.savedAddresses;
    }
    set(newState);
    if (user?._id) {
      socket.emit('join_customer', user._id.toString());
    }
  },

  fetchUserProfile: async () => {
    try {
      set({ profileLoading: true });
      const data = await authAPI.getMe();
      get().setUserProfile(data.user);
    } catch {
      // Not logged in — ignore
    } finally {
      set({ profileLoading: false });
    }
  },

  // ── Location ────────────────────────────────────────────────────────────────
  userLat: null,
  userLng: null,
  userLocationText: '',

  setUserLocation: ({ latitude, longitude, locationText }) => {
    set({ userLat: latitude, userLng: longitude, userLocationText: locationText || '' });
  },

  // ── Saved Addresses ─────────────────────────────────────────────────────────
  savedAddresses:        [],
  savedAddressesLoading: false,
  savedAddressesError:   null,

  fetchSavedAddresses: async () => {
    // If we already loaded from profile on boot, skip a redundant network call
    // unless addresses list is explicitly empty and profile is loaded
    const { userProfile, savedAddressesLoading } = get();
    if (savedAddressesLoading) return;

    try {
      set({ savedAddressesLoading: true, savedAddressesError: null });
      const data = await authAPI.getSavedAddresses();
      set({ savedAddresses: data.addresses || [] });
    } catch (err) {
      set({ savedAddressesError: err.message });
    } finally {
      set({ savedAddressesLoading: false });
    }
  },

  addSavedAddress: async ({ label, address, latitude, longitude, landmark, houseNo, building, street, area, city, district, state, pincode }) => {
    try {
      set({ savedAddressesLoading: true, savedAddressesError: null });
      const data = await authAPI.addSavedAddress({ label, address, latitude, longitude, landmark, houseNo, building, street, area, city, district, state, pincode });
      set({ savedAddresses: data.addresses || [] });
      return { success: true, address: data.address };
    } catch (err) {
      set({ savedAddressesError: err.message });
      return { success: false, error: err.message };
    } finally {
      set({ savedAddressesLoading: false });
    }
  },

  updateSavedAddress: async (addressId, fields) => {
    // Optimistic update
    const prev = get().savedAddresses;
    set({
      savedAddresses: prev.map((a) =>
        (a._id === addressId || a._id?.toString() === addressId)
          ? { ...a, ...fields }
          : a
      ),
    });
    try {
      const data = await authAPI.updateSavedAddress(addressId, fields);
      set({ savedAddresses: data.addresses || [] });
      return { success: true };
    } catch (err) {
      // Rollback
      set({ savedAddresses: prev, savedAddressesError: err.message });
      return { success: false, error: err.message };
    }
  },

  deleteSavedAddress: async (addressId) => {
    // Optimistic update
    const prev = get().savedAddresses;
    set({
      savedAddresses: prev.filter(
        (a) => a._id !== addressId && a._id?.toString() !== addressId
      ),
    });
    try {
      const data = await authAPI.deleteSavedAddress(addressId);
      set({ savedAddresses: data.addresses || [] });
      return { success: true };
    } catch (err) {
      // Rollback
      set({ savedAddresses: prev, savedAddressesError: err.message });
      return { success: false, error: err.message };
    }
  },

  // ── Labour / Workers ────────────────────────────────────────────────────────
  labourCategories:         [],
  workersByCategory:        {},
  workersLoadingByCategory: {},
  allWorkers:               [],
  labourLoading:            true,
  labourError:              null,

  fetchLabourData: async () => {
    const { userLat, userLng } = get();
    try {
      set({ labourLoading: true, labourError: null });
      const data = await workerAPI.getCategories({ lat: userLat, lng: userLng });
      set({ labourCategories: data.categories || EMPTY_ARRAY });
    } catch (err) {
      set({ labourError: err.message });
    } finally {
      set({ labourLoading: false });
    }
  },

  // ── Home Banners (Content → Banner, Customer app) ───────────────────────────
  banners:        [],
  bannersLoading: false,
  bannersError:   null,

  fetchBanners: async () => {
    try {
      set({ bannersLoading: true, bannersError: null });
      const data = await fetchCustomerBanners();
      set({ banners: data.banners || EMPTY_ARRAY });
    } catch (err) {
      set({ bannersError: err.message });
    } finally {
      set({ bannersLoading: false });
    }
  },

  fetchWorkersByCategory: async (category, silent = false) => {
    if (!category) return;
    const catKey = (category || '').trim().toLowerCase();
    const { userLat, userLng } = get();
    try {
      if (!silent) {
        set((state) => ({
          workersLoadingByCategory: { ...state.workersLoadingByCategory, [catKey]: true },
          labourError: null,
        }));
      }
      // No radius passed — the backend resolves it from this category's own
      // admin-configured "Service Radius (km)" (ServiceCategory.radius).
      const data = await workerAPI.getNearbyWorkers({
        category,
        lat:    userLat,
        lng:    userLng,
      });
      set((state) => ({
        workersByCategory: { ...state.workersByCategory, [category]: data.workers || EMPTY_ARRAY },
      }));
    } catch (err) {
      if (!silent) set({ labourError: err.message });
    } finally {
      if (silent) return;
      set((state) => {
        const nextMap = { ...state.workersLoadingByCategory, [catKey]: false };
        const anyLoading = Object.values(nextMap).some(Boolean);
        return {
          workersLoadingByCategory: nextMap,
          labourLoading: anyLoading,
        };
      });
    }
  },

  getWorkersByCategory: (category) => get().workersByCategory[category] || EMPTY_ARRAY,

  searchWorkers: async (query) => {
    const { userLat, userLng } = get();
    if (!query || query.trim() === '') return [];
    try {
      const data = await workerAPI.searchWorkers({ q: query, lat: userLat, lng: userLng });
      return data.workers || [];
    } catch {
      return EMPTY_ARRAY;
    }
  },

  // ── Materials ─────────────────────────────────────────────────────────────
  materials:                [],
  materialCategories:       [],
  materialsPage:            1,
  materialsHasMore:         true,
  // Starts `true` (not `false`) so the very first render — which can happen
  // before initApp()'s fetchMaterials() call has had a chance to flip this
  // flag — shows the loading skeleton instead of an empty FlatList hitting
  // its "No materials found" ListEmptyComponent.
  materialsLoading:         true,
  materialsLoadingMore:     false,
  materialsError:           null,
  materialsFetched:         false,
  serverSearchedMaterials:  null,
  materialsSearching:       false,

  fetchMaterials: async (options = {}) => {
    const { page = 1 } = options;
    const catsPromise = productAPI.getMaterialCategories()
      .then((d) => (Array.isArray(d?.categories) ? d.categories : null))
      .catch(() => null);

    try {
      set({ materialsLoading: true, materialsError: null });
      const res  = await api.get(`/products/public?type=material&page=${page}&limit=20`);
      const data = res.data;
      const apiCategories = await catsPromise;

      if (data.success && data.products?.length) {
        const normalized = data.products.map(normalizeMaterialProduct);
        set({
          materials: normalized,
          materialsPage: page,
          materialsHasMore: Boolean(data.hasMore ?? (data.products.length >= 20)),
          materialCategories: buildCategoryList(apiCategories, normalized, { allEmoji: '🧱' }),
        });
      } else {
        set({
          materials: [],
          materialsPage: 1,
          materialsHasMore: false,
          materialCategories: buildCategoryList(apiCategories, [], { allEmoji: '🧱' }),
        });
      }
    } catch (err) {
      console.warn('[Materials] API error:', err.message);
      const apiCategories = await catsPromise;
      set({
        materials: [],
        materialsPage: 1,
        materialsHasMore: false,
        materialCategories: buildCategoryList(apiCategories, [], { allEmoji: '🧱' }),
        materialsError: err.message,
      });
    } finally {
      set({ materialsLoading: false, materialsFetched: true });
    }
  },

  fetchMoreMaterials: async () => {
    const { materialsLoading, materialsLoadingMore, materialsHasMore, materialsPage } = get();
    if (materialsLoading || materialsLoadingMore || !materialsHasMore) return;
    set({ materialsLoadingMore: true });
    try {
      const nextPage = materialsPage + 1;
      const res = await api.get(`/products/public?type=material&page=${nextPage}&limit=20`);
      const data = res.data;
      if (data.success && data.products?.length) {
        const normalized = data.products.map(normalizeMaterialProduct);
        set((state) => {
          const existingIds = new Set(state.materials.map((m) => m.id));
          const newItems = normalized.filter((m) => !existingIds.has(m.id));
          return {
            materials: [...state.materials, ...newItems],
            materialsPage: nextPage,
            materialsHasMore: Boolean(data.hasMore ?? (data.products.length >= 20)),
          };
        });
      } else {
        set({ materialsHasMore: false });
      }
    } catch (err) {
      console.warn('[Materials] fetchMore error:', err.message);
    } finally {
      set({ materialsLoadingMore: false });
    }
  },

  searchMaterialsServer: async (query, category = 'all') => {
    const currentSeq = ++materialSearchSeq;
    if (!query || query.trim().length < 2) {
      set({ serverSearchedMaterials: null, materialsSearching: false });
      return;
    }
    set({ materialsSearching: true });
    try {
      let url = `/products/public?type=material&search=${encodeURIComponent(query.trim())}&page=1&limit=20`;
      if (category && category !== 'all') {
        url += `&category=${encodeURIComponent(category)}`;
      }
      const res = await api.get(url);
      if (currentSeq !== materialSearchSeq) return; // Stale-response guard
      if (res.data.success && Array.isArray(res.data.products)) {
        const normalized = res.data.products.map(normalizeMaterialProduct);
        set({ serverSearchedMaterials: normalized });
      }
    } catch (err) {
      if (currentSeq === materialSearchSeq) {
        console.warn('[Materials] search error:', err.message);
      }
    } finally {
      if (currentSeq === materialSearchSeq) {
        set({ materialsSearching: false });
      }
    }
  },

  clearMaterialServerSearch: () => {
    materialSearchSeq++;
    set({ serverSearchedMaterials: null, materialsSearching: false });
  },

  searchMaterials: (query) => {
    if (!query || query.trim() === '') return get().materials;
    const q = query.toLowerCase();
    return get().materials.filter(
      (m) =>
        (m.name  || '').toLowerCase().includes(q) ||
        (m.seller|| '').toLowerCase().includes(q) ||
        (m.category || '').toLowerCase().includes(q)
    );
  },

  filterMaterials: (category = 'all', query = '') => {
    const q = query.trim().toLowerCase();
    return get().materials.filter((item) => {
      const matchCat   = category === 'all' || toCategoryId(item.category) === category;
      const matchQuery = q === '' ||
        (item.name     || '').toLowerCase().includes(q) ||
        (item.seller   || '').toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q);
      return matchCat && matchQuery;
    });
  },

  // ── Rental ──────────────────────────────────────────────────────────────
  rentalItems:              [],
  rentalCategories:         [],
  rentalPage:               1,
  rentalHasMore:            true,
  rentalLoading:            true,
  rentalLoadingMore:        false,
  rentalError:              null,
  serverSearchedRentals:    null,
  rentalSearching:          false,

  fetchRentalData: async (options = {}) => {
    const { page = 1 } = options;
    const catsPromise = productAPI.getRentalCategories()
      .then((d) => (Array.isArray(d?.categories) ? d.categories : null))
      .catch(() => null);

    try {
      set({ rentalLoading: true, rentalError: null });
      const res  = await api.get(`/products/public?type=rental&page=${page}&limit=20`);
      const data = res.data;
      const apiCategories = await catsPromise;

      if (data.success && data.products?.length) {
        const normalized = data.products.map(normalizeRentalProduct);
        set({
          rentalItems: normalized,
          rentalPage: page,
          rentalHasMore: Boolean(data.hasMore ?? (data.products.length >= 20)),
          rentalCategories: buildCategoryList(apiCategories, normalized, { allEmoji: '🏗️', fallbackEmoji: '📦' }),
        });
      } else {
        set({
          rentalItems: [],
          rentalPage: 1,
          rentalHasMore: false,
          rentalCategories: buildCategoryList(apiCategories, [], { allEmoji: '🏗️', fallbackEmoji: '📦' }),
        });
      }
    } catch (err) {
      console.warn('[Rentals] API error:', err.message);
      set({ rentalItems: [], rentalPage: 1, rentalHasMore: false, rentalCategories: [], rentalError: err.message });
    } finally {
      set({ rentalLoading: false });
    }
  },

  fetchMoreRentals: async () => {
    const { rentalLoading, rentalLoadingMore, rentalHasMore, rentalPage } = get();
    if (rentalLoading || rentalLoadingMore || !rentalHasMore) return;
    set({ rentalLoadingMore: true });
    try {
      const nextPage = rentalPage + 1;
      const res = await api.get(`/products/public?type=rental&page=${nextPage}&limit=20`);
      const data = res.data;
      if (data.success && data.products?.length) {
        const normalized = data.products.map(normalizeRentalProduct);
        set((state) => {
          const existingIds = new Set(state.rentalItems.map((r) => r.id));
          const newItems = normalized.filter((r) => !existingIds.has(r.id));
          return {
            rentalItems: [...state.rentalItems, ...newItems],
            rentalPage: nextPage,
            rentalHasMore: Boolean(data.hasMore ?? (data.products.length >= 20)),
          };
        });
      } else {
        set({ rentalHasMore: false });
      }
    } catch (err) {
      console.warn('[Rentals] fetchMore error:', err.message);
    } finally {
      set({ rentalLoadingMore: false });
    }
  },

  searchRentalsServer: async (query, category = 'all') => {
    const currentSeq = ++rentalSearchSeq;
    if (!query || query.trim().length < 2) {
      set({ serverSearchedRentals: null, rentalSearching: false });
      return;
    }
    set({ rentalSearching: true });
    try {
      let url = `/products/public?type=rental&search=${encodeURIComponent(query.trim())}&page=1&limit=20`;
      if (category && category !== 'all') {
        url += `&category=${encodeURIComponent(category)}`;
      }
      const res = await api.get(url);
      if (currentSeq !== rentalSearchSeq) return; // Stale-response guard
      if (res.data.success && Array.isArray(res.data.products)) {
        const normalized = res.data.products.map(normalizeRentalProduct);
        set({ serverSearchedRentals: normalized });
      }
    } catch (err) {
      if (currentSeq === rentalSearchSeq) {
        console.warn('[Rentals] search error:', err.message);
      }
    } finally {
      if (currentSeq === rentalSearchSeq) {
        set({ rentalSearching: false });
      }
    }
  },

  clearRentalServerSearch: () => {
    rentalSearchSeq++;
    set({ serverSearchedRentals: null, rentalSearching: false });
  },

  filterRentalItems: (category = 'all', query = '') => {
    return get().rentalItems.filter((item) => {
      const matchCat   = category === 'all' || item.category === category;
      const matchQuery = query.trim() === '' ||
        (item.name   || '').toLowerCase().includes(query.toLowerCase()) ||
        (item.seller || '').toLowerCase().includes(query.toLowerCase());
      return matchCat && matchQuery;
    });
  },

  // ── My Projects (customer-created, tracks labour bookings + orders) ────────
  myProjects:             [],
  myProjectsLoading:      false,
  activeProject:          null,
  setActiveProject:       (project) => set({ activeProject: project }),
  attachableItems:        { labourBookings: [], orders: [] },
  attachableItemsLoading: false,

  fetchMyProjects: async () => {
    try {
      set({ myProjectsLoading: true });
      const data = await projectAPI.getMyProjects();
      set({ myProjects: data.projects || [] });
    } catch {
      // keep whatever was already loaded
    } finally {
      set({ myProjectsLoading: false });
    }
  },

  fetchAttachableItems: async () => {
    try {
      set({ attachableItemsLoading: true });
      const data = await projectAPI.getAttachableItems();
      set({
        attachableItems: {
          labourBookings: data.labourBookings || [],
          orders:         data.orders || [],
        },
      });
    } catch {
      set({ attachableItems: { labourBookings: [], orders: [] } });
    } finally {
      set({ attachableItemsLoading: false });
    }
  },

  createProject: async (payload) => {
    const data = await projectAPI.createProject(payload);
    set((s) => ({ myProjects: [data.project, ...s.myProjects] }));
    return data.project;
  },

  addExpenseToProject: async (projectId, expenseData) => {
    const data = await projectAPI.addExpense(projectId, expenseData);
    set((s) => ({
      myProjects: s.myProjects.map((p) => (p._id === projectId ? data.project : p)),
    }));
    return data.project;
  },

  removeExpenseFromProject: async (projectId, expenseId) => {
    const data = await projectAPI.removeExpense(projectId, expenseId);
    set((s) => ({
      myProjects: s.myProjects.map((p) => (p._id === projectId ? data.project : p)),
    }));
    return data.project;
  },

  updateProject: async (projectId, updates) => {
    const data = await projectAPI.updateProject(projectId, updates);
    set((s) => ({
      myProjects: s.myProjects.map((p) => (p._id === projectId ? data.project : p)),
    }));
    return data.project;
  },

  addAttachmentToProject: async (projectId, attachment) => {
    const data = await projectAPI.addAttachment(projectId, attachment);
    set((s) => ({
      myProjects: s.myProjects.map((p) => (p._id === projectId ? data.project : p)),
    }));
    return data.project;
  },

  removeAttachmentFromProject: async (projectId, attachmentId) => {
    const data = await projectAPI.removeAttachment(projectId, attachmentId);
    set((s) => ({
      myProjects: s.myProjects.map((p) => (p._id === projectId ? data.project : p)),
    }));
    return data.project;
  },

  removeAttachmentsFromProject: async (projectId, attachmentIds) => {
    const data = await projectAPI.removeAttachments(projectId, attachmentIds);
    set((s) => ({
      myProjects: s.myProjects.map((p) => (p._id === projectId ? data.project : p)),
    }));
    return data.project;
  },

  deleteProject: async (projectId) => {
    await projectAPI.deleteProject(projectId);
    set((s) => ({ myProjects: s.myProjects.filter((p) => p._id !== projectId) }));
  },

  // ── Canonical Bookings Store ────────────────────────────────────────────────
  myBookings:             [],
  myBookingsLoading:      false,

  fetchMyBookings: async () => {
    if (inFlightMyBookingsPromise) {
      return inFlightMyBookingsPromise;
    }
    set({ myBookingsLoading: true });
    inFlightMyBookingsPromise = (async () => {
      try {
        const data = await bookingAPI.getMyBookings();
        const allBookings = data.bookings || [];
        const completed = allBookings.filter((b) => b.status === 'completed');
        const active = allBookings.filter(
          (b) => !['completed', 'cancelled'].includes(b.status)
        );
        set({
          myBookings: allBookings,
          labourBookings: allBookings,
          activeBookings: active,
          completedOrders: completed,
          derivedCompletedCount: completed.length,
          derivedActiveSitesCount: active.length,
        });
        return allBookings;
      } finally {
        inFlightMyBookingsPromise = null;
        set({ myBookingsLoading: false });
      }
    })();
    return inFlightMyBookingsPromise;
  },

  // ── Projects ────────────────────────────────────────────────────────────────
  projects:        [],
  projectsLoading: false,

  fetchProjects: async () => {
    try {
      set({ projectsLoading: true });
      const allBookings = await get().fetchMyBookings();
      const projects = (allBookings || []).map((b) => ({
        id:        b._id,
        name:      b.category
          ? `${b.category} Booking`
          : b.bookingType === 'material' ? 'Material Order'
          : b.bookingType === 'rental'   ? 'Equipment Rental'
          : 'Booking',
        status:    b.status.charAt(0).toUpperCase() + b.status.slice(1).replace('_', ' '),
        progress:  b.status === 'completed' ? 100 : b.status === 'awaiting_customer_confirmation' ? 90 : b.status === 'in_progress' ? 60 : b.status === 'accepted' ? 40 : b.status === 'arrived' ? 70 : 10,
        location:  `${b.city}`,
        startDate: new Date(b.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
        eta:       '—',
        workers:   b.workers?.length || 0,
        statusColor:
          b.status === 'completed'   ? '#6366F1' :
          b.status === 'awaiting_customer_confirmation' ? '#F59E0B' :
          b.status === 'in_progress' ? '#F97316' :
          b.status === 'arrived'     ? '#3B82F6' :
          b.status === 'accepted'    ? '#22C55E' : '#94A3B8',
      }));
      set({ projects });
    } catch (err) {
      console.warn('[Projects] fetch error:', err.message);
      set({ projects: [] });
    } finally {
      set({ projectsLoading: false });
    }
  },

  // ── Completed Orders ────────────────────────────────────────────────────────
  completedOrders:        [],
  derivedCompletedCount:  null,
  derivedActiveSitesCount: null,
  completedOrdersLoading: false,

  fetchCompletedOrders: async () => {
    try {
      set({ completedOrdersLoading: true });
      await get().fetchMyBookings();
    } catch (err) {
      console.error('fetchCompletedOrders error:', err.message);
      set({ completedOrders: [] });
    } finally {
      set({ completedOrdersLoading: false });
    }
  },

  // ── Active Booking Tracking ────────────────────────────────────────────────
  activeBookingId: null,
  activeBooking:   null,

  // ── All Active Bookings (for Status tab list) ──────────────────────────────
  activeBookings:        [],
  activeBookingsLoading: false,

  fetchActiveBookings: async () => {
    try {
      set({ activeBookingsLoading: true });
      await get().fetchMyBookings();
    } catch (err) {
      console.error('fetchActiveBookings error:', err.message);
    } finally {
      set({ activeBookingsLoading: false });
    }
  },

  // ── All Labour Bookings (every status, for Status screen tabs/filters) ────
  labourBookings:        [],
  labourBookingsLoading: false,

  fetchLabourBookings: async () => {
    try {
      set({ labourBookingsLoading: true });
      await get().fetchMyBookings();
    } catch (err) {
      console.error('fetchLabourBookings error:', err.message);
    } finally {
      set({ labourBookingsLoading: false });
    }
  },


  setActiveBookingId: async (id) => {
    if (id) {
      await AsyncStorage.setItem('activeBookingId', id);
    } else {
      await AsyncStorage.removeItem('activeBookingId');
    }
    set({ activeBookingId: id, activeBooking: id ? get().activeBooking : null });
    if (id) get().fetchActiveBooking(id);
  },

  fetchActiveBooking: async (id) => {
    const bookingId = id || get().activeBookingId;
    if (!bookingId) return;

    try {
      const res = await api.get(`/bookings/${bookingId}?_cb=${Date.now()}`);
      const data = res.data;
      if (data.success && data.booking) {
        set((s) => {
          const current = s.activeBooking;
          // Guard against stale HTTP response overwriting newer Socket.IO state
          if (
            current &&
            current._id?.toString() === data.booking._id?.toString() &&
            current.updatedAt &&
            data.booking.updatedAt
          ) {
            const currentUpdated = new Date(current.updatedAt).getTime();
            const incomingUpdated = new Date(data.booking.updatedAt).getTime();
            if (incomingUpdated < currentUpdated) {
              return {};
            }
          }
          return { activeBooking: data.booking };
        });
        socket.emit('join_booking', bookingId);
      } else {
        // Server returned success:false — booking is gone; clear stale ID
        await AsyncStorage.removeItem('activeBookingId');
        set({ activeBookingId: null, activeBooking: null });
      }
    } catch (err) {
      // 404, 410, 401, 403 — if not found or not owned by user, clear stale ID
      const status = err?.response?.status;
      if (status === 404 || status === 410 || status === 401 || status === 403) {
        console.warn('[fetchActiveBooking] Booking not found or unauthorized — clearing stale ID:', bookingId);
        await AsyncStorage.removeItem('activeBookingId');
        set({ activeBookingId: null, activeBooking: null });
      } else {
        console.error('Failed to fetch active booking:', err.message);
      }
    }
  },

  cancelActiveBooking: async () => {
    const id = get().activeBookingId;
    if (!id) return;
    try {
      await bookingAPI.cancelBooking(id);
      await get().fetchActiveBooking(id);
    } catch (err) {
      throw new Error(err.message);
    }
  },

  clearActiveBooking: async () => {
    await AsyncStorage.removeItem('activeBookingId');
    set({ activeBookingId: null, activeBooking: null });
  },

  resetUserSession: async () => {
    try {
      await AsyncStorage.multiRemove(['activeBookingId']);
    } catch (_) {}
    // Leave every customer_* / booking_* room of the previous user so their
    // booking events stop reaching this device after logout / account switch.
    try {
      if (socket.connected) socket.emit('leave_customer_session');
    } catch (_) {}
    set({
      userProfile: null,
      activeBookingId: null,
      activeBooking: null,
      myBookings: [],
      activeBookings: [],
      labourBookings: [],
      completedOrders: [],
      derivedCompletedCount: null,
      derivedActiveSitesCount: null,
      sellerOrders: [],
      walletBalance: 0,
      autobookToast: null,
      pendingWorkerCompletion: null,
      labourPopupQueue: [],
      orderPopupQueue: [],
    });
  },

  // ── Quick Auto Book: toast + direct-to-worker-card popup state ────────
  autobookToast: null,
  clearAutobookToast: () => set({ autobookToast: null }),

  pendingWorkerCompletion: null,
  clearPendingWorkerCompletion: () => set({ pendingWorkerCompletion: null }),

  // ── Manual booking accept/cancel + Quick Auto Book no-acceptance ──────
  // Same "stays on screen until the user taps close" behaviour as the work
  // completion banner above, but queued: if more than one of these arrives
  // before the customer dismisses the current one, they're shown in order,
  // one at a time.
  labourPopupQueue: [],
  pushLabourPopup: (popup) =>
    set((s) => ({
      labourPopupQueue: [
        ...s.labourPopupQueue,
        { id: `${Date.now()}_${Math.random().toString(36).slice(2)}`, ...popup },
      ],
    })),
  dismissLabourPopup: (id) =>
    set((s) => ({ labourPopupQueue: s.labourPopupQueue.filter((p) => p.id !== id) })),

  // ── Material/Rental seller-order accepted/dispatched/rejected popups ──
  // Same queued, stays-until-closed pattern as labourPopupQueue above,
  // driven by the 'seller_order_status_changed' socket event below.
  orderPopupQueue: [],
  pushOrderPopup: (popup) =>
    set((s) => ({
      orderPopupQueue: [
        ...s.orderPopupQueue,
        { id: `${Date.now()}_${Math.random().toString(36).slice(2)}`, ...popup },
      ],
    })),
  dismissOrderPopup: (id) =>
    set((s) => ({ orderPopupQueue: s.orderPopupQueue.filter((p) => p.id !== id) })),

  // ── Cart ────────────────────────────────────────────────────────────────────
  cart: {},
  cartItemsMap: {},

  loadPersistedCart: async () => {
    try {
      const [savedCart, savedMap, savedRentals] = await Promise.all([
        AsyncStorage.getItem('conza_cart'),
        AsyncStorage.getItem('conza_cart_map'),
        AsyncStorage.getItem('conza_rental_cart'),
      ]);
      const cart = savedCart ? JSON.parse(savedCart) : {};
      const cartItemsMap = savedMap ? JSON.parse(savedMap) : {};
      const rentalCart = savedRentals ? JSON.parse(savedRentals) : [];
      set({ cart, cartItemsMap, rentalCart });
    } catch (e) {
      console.warn('Failed to load persisted cart:', e.message);
    }
  },

  persistCart: async (cart, cartItemsMap) => {
    try {
      await Promise.all([
        AsyncStorage.setItem('conza_cart', JSON.stringify(cart)),
        AsyncStorage.setItem('conza_cart_map', JSON.stringify(cartItemsMap)),
      ]);
    } catch (_) {}
  },

  persistRentalCart: async (rentalCart) => {
    try {
      await AsyncStorage.setItem('conza_rental_cart', JSON.stringify(rentalCart));
    } catch (_) {}
  },

  addToCart: (item) => {
    const itemId = String(item?.id || item?._id || '');
    if (!itemId) return;

    set((state) => {
      let newCart = { ...state.cart };
      let newMap = { ...state.cartItemsMap };

      if (item._setQty !== undefined) {
        const qty = Number(item._setQty) || 0;
        if (qty <= 0) {
          delete newCart[itemId];
          delete newMap[itemId];
        } else {
          newCart[itemId] = qty;
          newMap[itemId] = {
            ...(newMap[itemId] || {}),
            ...item,
            id: itemId,
            _id: itemId,
          };
        }
      } else {
        const currentQty = Number(newCart[itemId]) || 0;
        newCart[itemId] = currentQty + 1;
        newMap[itemId] = {
          ...(newMap[itemId] || {}),
          ...item,
          id: itemId,
          _id: itemId,
        };
      }

      get().persistCart(newCart, newMap);
      return { cart: newCart, cartItemsMap: newMap };
    });
  },

  removeFromCart: (item) => {
    const itemId = String(item?.id || item?._id || (typeof item === 'string' ? item : ''));
    if (!itemId) return;

    set((state) => {
      const current = Number(state.cart[itemId]) || 0;
      let newCart = { ...state.cart };
      let newMap = { ...state.cartItemsMap };

      if (current <= 1) {
        delete newCart[itemId];
        delete newMap[itemId];
      } else {
        newCart[itemId] = current - 1;
      }

      get().persistCart(newCart, newMap);
      return { cart: newCart, cartItemsMap: newMap };
    });
  },

  clearCart: () => {
    set({ cart: {}, cartItemsMap: {} });
    get().persistCart({}, {});
  },

  getCartItems: () => {
    const { cart, materials, cartItemsMap } = get();
    const result = [];
    const activeIds = Object.keys(cart).filter((id) => (Number(cart[id]) || 0) > 0);

    activeIds.forEach((id) => {
      const fromStore = (materials || []).find(
        (m) => String(m.id || m._id) === id
      );
      const fromMap = cartItemsMap ? cartItemsMap[id] : null;
      const combined = fromStore ? { ...(fromMap || {}), ...fromStore } : fromMap;
      if (combined) {
        result.push({
          ...combined,
          id,
          _id: id,
        });
      }
    });
    return result;
  },

  getCartTotal: () => {
    const { cart } = get();
    const items = get().getCartItems();
    return items.reduce(
      (sum, m) => sum + (Number(m.price) || 0) * (Number(cart[m.id]) || 0),
      0
    );
  },

  getCartItemCount: () => {
    const { cart } = get();
    return Object.values(cart).reduce((a, b) => (Number(a) || 0) + (Number(b) || 0), 0);
  },

  // ── Rental Cart ─────────────────────────────────────────────────────────────
  rentalCart: [],

  addToRentalCart: (item) => {
    const itemId = String(item?.id || item?._id || '');
    if (!itemId) return;
    const normalizedItem = {
      ...item,
      id: itemId,
      _id: itemId,
      rentalDays: Number(item.rentalDays) || 3,
    };

    set((state) => {
      const idx = state.rentalCart.findIndex((r) => String(r.id || r._id) === itemId);
      let updated;
      if (idx >= 0) {
        updated = [...state.rentalCart];
        updated[idx] = { ...updated[idx], ...normalizedItem };
      } else {
        updated = [...state.rentalCart, normalizedItem];
      }
      get().persistRentalCart(updated);
      return { rentalCart: updated };
    });
  },

  removeFromRentalCart: (itemId) => {
    const targetId = String(itemId?.id || itemId?._id || itemId || '');
    set((state) => {
      const updated = state.rentalCart.filter((r) => String(r.id || r._id) !== targetId);
      get().persistRentalCart(updated);
      return { rentalCart: updated };
    });
  },

  clearRentalCart: () => {
    get().persistRentalCart([]);
    set({ rentalCart: [] });
  },

  getRentalCartCount: () => get().rentalCart.length,

  // ── Seller Orders ───────────────────────────────────────────────────────
  sellerOrders:        [],
  sellerOrdersLoading: false,

  addSellerOrder: (order) => {
    set((s) => ({ sellerOrders: [order, ...s.sellerOrders] }));
  },

  fetchMySellerOrders: async () => {
    try {
      set({ sellerOrdersLoading: true });
      const data = await bookingAPI.getMySellerOrders();
      set({ sellerOrders: data.orders || [] });
    } catch (err) {
      console.error('fetchMySellerOrders:', err.message);
    } finally {
      set({ sellerOrdersLoading: false });
    }
  },

  initSocketHandlers: () => {
    socket.off('booking_updated');
    socket.off('booking_status_changed');
    socket.off('work_completion_requested');
    socket.off('worker_updated');
    socket.off('worker_availability_changed');
    socket.off('worker_went_offline');
    socket.off('manual_labour_accepted');
    socket.off('manual_labour_cancelled');
    socket.off('autobook_worker_accepted');
    socket.off('worker_completion_requested');
    socket.off('worker_status_changed');
    socket.off('autobook_no_acceptance');
    socket.off('seller_order_status_changed');
    socket.off('connect');

    socket.on('worker_availability_changed', (data) => {
      const { workerId, isOnline, isAvailable, category, worker: rawWorker } = data;
      if (!category) return;
      let worker = rawWorker;
      if (rawWorker) {
        const { distance: _ignoredDistance, distanceKm: _ignoredKm, ...rest } = rawWorker;
        const { userLat, userLng } = get();
        worker = { ...rest, ...computeLiveDistance(rawWorker.location, userLat, userLng) };
      }

      // In-place merge only — this event already carries the full worker
      // payload, so there is no need to hit the API again. Previously this
      // also called fetchLabourData() on every event, which flipped
      // labourLoading true/false and made the whole app appear to
      // "refresh" any time a nearby worker's status changed.
      set((state) => {
        const current = state.workersByCategory[category] || EMPTY_ARRAY;

        if (isOnline && isAvailable !== false && worker) {
          const alreadyPresent = current.some(
            (w) => w._id?.toString() === workerId || w.id?.toString() === workerId
          );
          if (alreadyPresent) {
            return {
              workersByCategory: {
                ...state.workersByCategory,
                [category]: current.map((w) =>
                  w._id?.toString() === workerId || w.id?.toString() === workerId
                    ? { ...w, ...worker, available: true, isOnline: true }
                    : w
                ),
              },
            };
          }
          return {
            workersByCategory: {
              ...state.workersByCategory,
              [category]: [...current, { distance: 'Nearby', distanceKm: null, ...worker, available: true, isOnline: true }],
            },
          };
        } else {
          return {
            workersByCategory: {
              ...state.workersByCategory,
              [category]: current.filter(
                (w) => w._id?.toString() !== workerId && w.id?.toString() !== workerId
              ),
            },
          };
        }
      });
    });

    socket.on('worker_went_offline', ({ workerId, category }) => {
      if (!category) return;
      set((state) => {
        const current = state.workersByCategory[category] || EMPTY_ARRAY;
        return {
          workersByCategory: {
            ...state.workersByCategory,
            [category]: current.filter(
              (w) => w._id?.toString() !== workerId && w.id?.toString() !== workerId
            ),
          },
        };
      });
    });

    socket.on('worker_updated', ({ workerId, fullDocument }) => {
      if (!workerId || !fullDocument) return;
      const { userLat: myLat, userLng: myLng } = get();
      const live = computeLiveDistance(fullDocument.location, myLat, myLng);
      // A worker can belong to several categories at once now, each with
      // its own pricing (fullDocument.categories: [{name, baseCharge,
      // minCharge, perDayCharge}]) — patch/insert them into EVERY category
      // bucket they belong to, using that category's own rate, not a single
      // flat one.
      const categoryEntries = fullDocument.categories || [];
      if (!categoryEntries.length) return;

      const isVisible =
        fullDocument.isVerified === true &&
        fullDocument.status !== 'suspended' &&
        fullDocument.isAvailable !== false;

      set((state) => {
        const nextWorkersByCategory = { ...state.workersByCategory };
        let changed = false;

        categoryEntries.forEach((entry) => {
          const category = entry.name;
          if (!category || !state.workersByCategory[category]) return;
          const current = state.workersByCategory[category];
          const exists = current.some(
            (w) => w._id?.toString() === workerId || w.id?.toString() === workerId
          );

          if (!exists) {
            if (!isVisible) return;
            // Build a shape that matches what getNearbyWorkers returns
            const newWorker = {
              id:           workerId,
              _id:          workerId,
              name:         fullDocument.fullName || '',
              initials:     (fullDocument.fullName || '??')
                .split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
              category,
              categories:   categoryEntries.map((c) => c.name),
              skills:       fullDocument.skills || [],
              pricePerDay:  entry.minCharge || 0,
              minCharge:    entry.minCharge || 0,
              baseCharge:   entry.baseCharge || 0,
              perDayCharge: entry.perDayCharge || 0,
              rating:       fullDocument.rating || 5.0,
              totalJobs:    fullDocument.totalJobs || 0,
              distance:     live.distance || 'Nearby',
              distanceKm:   live.distanceKm ?? null,
              available:    true,
              isOnline:     true,
              isVerified:   true,
              bio:          fullDocument.bio || '',
              experience:   fullDocument.experience || null,
              locationText: fullDocument.locationText || '',
              location:     fullDocument.location || null,
              memberSince:  fullDocument.memberSince || '',
              profileImage: fullDocument.profileImage || null,
            };
            nextWorkersByCategory[category] = [...current, newWorker];
            changed = true;
            return;
          }

          // Worker already in this category's list — patch their fields
          nextWorkersByCategory[category] = current.map((w) =>
            w._id?.toString() === workerId || w.id?.toString() === workerId
              ? {
                  ...w,
                  name:         fullDocument.fullName        ?? w.name,
                  skills:       fullDocument.skills          ?? w.skills,
                  pricePerDay:  entry.minCharge              ?? w.pricePerDay,
                  minCharge:    entry.minCharge              ?? w.minCharge,
                  baseCharge:   entry.baseCharge             ?? w.baseCharge,
                  perDayCharge: entry.perDayCharge           ?? w.perDayCharge,
                  rating:       fullDocument.rating          ?? w.rating,
                  isVerified:   fullDocument.isVerified      ?? w.isVerified,
                  available:    isVisible,
                  isOnline:     fullDocument.isOnline        ?? w.isOnline,
                  location:     fullDocument.location       ?? w.location,
                  ...live,
                }
              : w
          );
          changed = true;
        });

        return changed ? { workersByCategory: nextWorkersByCategory } : {};
      });
    });

    socket.on('booking_updated', (data) => {
      if (!isOwnSocketEvent(get, data)) return;
      const { bookingId, status, bookingSnapshot } = data;

      if (bookingId && status) {
        set((s) => updateBookingInCollections(s, bookingId, status, bookingSnapshot));
      }

      // Use the cache-busted fetchActiveBooking for the detail view — do NOT
      // call fetchLabourBookings/fetchActiveBookings here because those hit the
      // Redis-cached getMyBookings endpoint (20s TTL) and will overwrite the
      // optimistic status update above with the old stale value, causing the
      // outer status card to briefly flip back to the previous status.
      if (bookingId && get().activeBookingId?.toString() === bookingId?.toString()) {
        get().fetchActiveBooking(bookingId);
      }
    });

    socket.on('booking_status_changed', (data) => {
      console.log('🔔 booking_status_changed received:', data);
      if (!isOwnSocketEvent(get, data)) return;
      const { bookingId, status, bookingSnapshot, isWorkCompletion } = data;

      if (bookingId && status) {
        set((s) => updateBookingInCollections(s, bookingId, status, bookingSnapshot));
      }

      if (isWorkCompletion && bookingId && isOwnBookingPopupEvent(get, data)) {
        set({ pendingWorkerCompletion: { bookingId, workerId: null, workerName: null } });
      }

      // Same rationale as booking_updated: don't call fetchLabourBookings here —
      // it would return a stale cached status and stomp the update above.
      if (bookingId && get().activeBookingId?.toString() === bookingId?.toString()) {
        get().fetchActiveBooking(bookingId);
      }
    });

    socket.on('work_completion_requested', (data) => {
      if (!isOwnBookingPopupEvent(get, data)) return;
      const { bookingId } = data;
      if (!bookingId) return;

      set((s) => ({
        ...updateBookingInCollections(s, bookingId, 'awaiting_customer_confirmation'),
        // Manual bookings never triggered the "Work Completed — Confirm to
        // release payment" popup because nothing set this field for them —
        // only the autobook path did. Reuse the same field/shape so the
        // existing Alert in App.js (which already handles this) fires here
        // too, instead of the update happening silently in the background.
        pendingWorkerCompletion: { bookingId, workerId: null, workerName: null },
      }));

      if (get().activeBookingId?.toString() === bookingId?.toString()) {
        get().fetchActiveBooking(bookingId);
      }
    });


    socket.on('autobook_worker_accepted', (data) => {
      if (!isOwnBookingPopupEvent(get, data)) return;
      const { bookingId, acceptedCount, requiredWorkers } = data;
      set({
        autobookToast: {
          bookingId,
          message: `${acceptedCount}/${requiredWorkers} workers have accepted your work`,
        },
      });
      if (get().activeBookingId?.toString() === bookingId?.toString()) {
        get().fetchActiveBooking(bookingId);
      }
      get().fetchLabourBookings();
    });

    socket.on('worker_completion_requested', (data) => {
      if (!isOwnBookingPopupEvent(get, data)) return;
      set({ pendingWorkerCompletion: data });
      if (get().activeBookingId?.toString() === data.bookingId?.toString()) {
        get().fetchActiveBooking(data.bookingId);
      }
    });

    // ── Manual booking: one or more labour accepted the work request ─────
    // Fires for both immediate and scheduled manual bookings — the backend
    // only emits this when the change stream sees a manual (non-autobook)
    // booking's status flip to 'accepted'.
    socket.on('manual_labour_accepted', (data) => {
      if (!isOwnBookingPopupEvent(get, data)) return;
      const { bookingId, category, isImmediate, workers } = data || {};
      const names = Array.isArray(workers) ? workers.filter(Boolean) : [];
      const who =
        names.length === 0 ? 'A worker' : names.length === 1 ? names[0] : `${names.length} workers`;
      get().pushLabourPopup({
        type: 'manual_accepted',
        bookingId,
        title: names.length > 1 ? 'Workers Accepted' : 'Worker Accepted',
        message: `${who} accepted your ${category || 'labour'} booking${isImmediate ? '' : ' (scheduled)'}. Tap to view.`,
      });
      if (get().activeBookingId?.toString() === bookingId?.toString()) {
        get().fetchActiveBooking(bookingId);
      }
      get().fetchLabourBookings();
    });

    // ── Manual booking: one or more labour cancelled the work request ────
    // Distinguished from the customer cancelling their own booking — the
    // backend only emits this when the worker app's cancel action set
    // booking.workerCancelled, not for a customer-initiated cancel.
    socket.on('manual_labour_cancelled', (data) => {
      if (!isOwnBookingPopupEvent(get, data)) return;
      const { bookingId, category, isImmediate, workers } = data || {};
      const names = Array.isArray(workers) ? workers.filter(Boolean) : [];
      const who =
        names.length === 0 ? 'A worker' : names.length === 1 ? names[0] : `${names.length} workers`;
      get().pushLabourPopup({
        type: 'manual_cancelled',
        bookingId,
        title: 'Booking Cancelled',
        message: `${who} cancelled your ${category || 'labour'} booking${isImmediate ? '' : ' (scheduled)'}. Tap to view.`,
      });
      if (get().activeBookingId?.toString() === bookingId?.toString()) {
        get().fetchActiveBooking(bookingId);
      }
      get().fetchLabourBookings();
    });

    // ── Quick Auto Book: nobody in the required category accepted in time ─
    socket.on('autobook_no_acceptance', (data) => {
      if (!isOwnBookingPopupEvent(get, data)) return;
      const { bookingId, category, requiredWorkers } = data || {};
      get().pushLabourPopup({
        type: 'autobook_no_accept',
        bookingId,
        title: 'No Workers Accepted',
        message: `No ${category || 'labour'} workers accepted your Quick Auto Book request${
          requiredWorkers ? ` (needed ${requiredWorkers})` : ''
        }. Tap to try again.`,
      });
      if (get().activeBookingId?.toString() === bookingId?.toString()) {
        get().fetchActiveBooking(bookingId);
      }
      get().fetchLabourBookings();
    });

    socket.on('worker_status_changed', (data) => {
      if (!isOwnSocketEvent(get, data)) return;
      if (get().activeBookingId?.toString() === data.bookingId?.toString()) {
        get().fetchActiveBooking(data.bookingId);
      }
      get().fetchLabourBookings();
      get().fetchMyProjects();
    });

    // Material/rental seller-order status changes — silently syncs the
    // sellerOrders list, and for accepted / dispatched / rejected
    // transitions also raises a global popup (mirrors the labour
    // accept/cancel popups above).
    const ORDER_POPUP_INFO = {
      accepted:         { type: 'order_accepted',   title: 'Order Accepted' },
      out_for_delivery: { type: 'order_dispatched', title: 'Order Dispatched' },
      cancelled:        { type: 'order_rejected',   title: 'Order Rejected' },
    };

    socket.on('seller_order_status_changed', ({ orderId, status, orderType, itemsSummary, customerId }) => {
      if (!isOwnSocketEvent(get, { customerId })) return;
      set((s) => ({
        sellerOrders: s.sellerOrders.map((o) =>
          o._id === orderId || o._id?.toString() === orderId
            ? { ...o, status }
            : o
        ),
      }));
      get().fetchMyProjects();

      const info = ORDER_POPUP_INFO[status];
      if (info) {
        const typeLabel = orderType === 'rental' ? 'Rental' : 'Material';
        const typeLabelLower = typeLabel.toLowerCase();
        const itemLabel = itemsSummary || `your ${typeLabelLower} order`;
        const TITLES = {
          accepted:         `${typeLabel} Order Accepted`,
          out_for_delivery: `${typeLabel} Order Dispatched`,
          cancelled:        `${typeLabel} Order Rejected`,
        };
        const MESSAGES = {
          accepted:         `Your ${typeLabelLower} order (${itemLabel}) has been accepted by the seller. Tap to view.`,
          out_for_delivery: `Your ${typeLabelLower} order (${itemLabel}) is out for delivery. Tap to track.`,
          cancelled:        `Your ${typeLabelLower} order (${itemLabel}) was rejected by the seller. Tap to view.`,
        };
        get().pushOrderPopup({
          type: info.type,
          orderId,
          title: TITLES[status],
          message: MESSAGES[status],
        });
      }
    });

    socket.on('connect', () => {
      socket.emit('join_workers_watch');
      const userId = get().userProfile?._id;
      if (userId) {
        socket.emit('join_customer', userId.toString());
      }
      const activeBookingId = get().activeBookingId;
      if (activeBookingId) {
        socket.emit('join_booking', activeBookingId);
      }
      get().fetchActiveBookings();
      if (activeBookingId) {
        get().fetchActiveBooking(activeBookingId);
      }
    });

    if (socket.connected) {
      socket.emit('join_workers_watch');
      const userId = get().userProfile?._id;
      if (userId) {
        socket.emit('join_customer', userId.toString());
      }
      const activeBookingId = get().activeBookingId;
      if (activeBookingId) {
        socket.emit('join_booking', activeBookingId);
      }
    }
  },
}));

// Eagerly restore cart & rentals from storage
useAppStore.getState().loadPersistedCart();

export default useAppStore;