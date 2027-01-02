import React, { useMemo, useCallback, useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, StatusBar, ScrollView,
  Image, Modal, TextInput, ActivityIndicator, Alert, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import usePartnerStore from '../store/usePartnerStore';
import { logout, getMe } from '../services/authService';
import { stopLocationTracking } from '../services/locationService';
import { uploadImageToCloudinary } from '../utils/cloudinary';
import { colors } from '../theme/colors';

import { getCategoriesAPI, getMyReviewsAPI } from '../services/workerService';
// CATEGORIES is now fetched dynamically inside CategoryPicker below.

// ── Stat Card ─────────────────────────────────────────────────────────────────
const StatCard = React.memo(({ value, label }) => (
  <View style={styles.statCard}>
    <Text style={styles.statValue}>{value}</Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>
));

// ── Field Row ─────────────────────────────────────────────────────────────────
const FieldRow = React.memo(({ label, value, onChangeText, placeholder, keyboardType = 'default', multiline = false }) => (
  <View style={styles.fieldRow}>
    <Text style={styles.fieldLabel}>{label}</Text>
    <TextInput
      style={[styles.fieldInput, multiline && styles.fieldInputMulti]}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder || label}
      placeholderTextColor={colors.textMuted}
      keyboardType={keyboardType}
      multiline={multiline}
      numberOfLines={multiline ? 4 : 1}
      textAlignVertical={multiline ? 'top' : 'center'}
    />
  </View>
));

// ── Category Picker ───────────────────────────────────────────────────────────
const CategoryPicker = React.memo(({ selected, onSelect }) => {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const res = await getCategoriesAPI();
        if (isMounted) setCategories(res.categories || []);
      } catch (err) {
        console.error('[Profile] Failed to load categories:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    })();
    return () => { isMounted = false; };
  }, []);

  return (
    <View style={styles.fieldRow}>
      <Text style={styles.fieldLabel}>Service Category</Text>
      {loading ? (
        <ActivityIndicator color={colors.accentAmber} />
      ) : (
        <View style={styles.categoryGrid}>
          {categories.map((cat) => (
            <TouchableOpacity
              key={cat.id}
              style={[styles.catChip, selected === cat.name && styles.catChipActive]}
              onPress={() => onSelect(cat.name)}
              activeOpacity={0.75}
            >
              <Text style={[styles.catChipText, selected === cat.name && styles.catChipTextActive]}>{cat.name}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
});

// ── Edit Profile Modal ────────────────────────────────────────────────────────
const EditProfileModal = React.memo(({ visible, profile, onClose, onSave }) => {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [localImage, setLocalImage] = useState(null);

  React.useEffect(() => {
    if (visible) {
      setForm({
        fullName:     profile.fullName     || '',
        phone:        profile.phone        || '',
        email:        profile.email        || '',
        category:     profile.category     || '',
        locationText: profile.locationText || '',
        experience:   profile.experience != null ? String(profile.experience) : '',
        bio:          profile.bio          || '',
      });
      setLocalImage(null);
    }
  }, [visible, profile]);

  const set = useCallback((field) => (val) => setForm((f) => ({ ...f, [field]: val })), []);

  const pickImage = useCallback(async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Required', 'Please allow photo access to update your profile picture.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (!result.canceled && result.assets?.[0]?.uri) {
      setLocalImage(result.assets[0].uri);
    }
  }, []);

  const handleSave = useCallback(async () => {
    if (!form.fullName?.trim()) {
      Alert.alert('Required', 'Full name cannot be empty.');
      return;
    }
    setSaving(true);
    try {
      const updates = { ...form };
      if (updates.experience !== '') {
        updates.experience = parseFloat(updates.experience) || null;
      } else {
        updates.experience = null;
      }

      if (localImage) {
        setUploadingImage(true);
        updates.profileImage = await uploadImageToCloudinary(localImage);
        setUploadingImage(false);
      }

      await onSave(updates);
      onClose();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save profile.');
    } finally {
      setSaving(false);
      setUploadingImage(false);
    }
  }, [form, localImage, onSave, onClose]);

  const displayImage = localImage || profile.profileImage;
  const initials = (form.fullName || 'W').split(' ').map((n) => n[0]).join('').toUpperCase();

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.modalContainer}>
        <View style={styles.modalHeader}>
          <TouchableOpacity onPress={onClose} style={styles.modalCancelBtn}>
            <Text style={styles.modalCancelText}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.modalTitle}>Edit Profile</Text>
          <TouchableOpacity onPress={handleSave} style={styles.modalSaveBtn} disabled={saving}>
            {saving ? (
              <ActivityIndicator size="small" color={colors.accentAmber} />
            ) : (
              <Text style={styles.modalSaveText}>Save</Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalContent} showsVerticalScrollIndicator={false}>
          {/* Avatar picker */}
          <View style={styles.avatarPickerRow}>
            <TouchableOpacity onPress={pickImage} activeOpacity={0.8} style={styles.avatarPickerTouch}>
              {displayImage ? (
                <Image source={{ uri: displayImage }} style={styles.avatarPickerImg} />
              ) : (
                <LinearGradient
                  colors={[colors.gradientStart, colors.gradientEnd]}
                  style={styles.avatarPickerImg}
                  start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                >
                  <Text style={styles.avatarPickerInitials}>{initials}</Text>
                </LinearGradient>
              )}
              <View style={styles.avatarPickerOverlay}>
                <MaterialCommunityIcons name="camera-outline" size={15} color={colors.accentAmber} />
              </View>
            </TouchableOpacity>
            {uploadingImage && (
              <Text style={styles.uploadingText}>Uploading image…</Text>
            )}
          </View>

          <FieldRow label="Full Name" value={form.fullName} onChangeText={set('fullName')} />
          <FieldRow label="Phone Number" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
          <FieldRow label="Email" value={form.email} onChangeText={set('email')} keyboardType="email-address" />
          <CategoryPicker selected={form.category} onSelect={set('category')} />
          <FieldRow label="Service Areas" value={form.locationText} onChangeText={set('locationText')} placeholder="e.g. Kozhikode, Calicut" />
          <FieldRow label="Experience (years)" value={form.experience} onChangeText={set('experience')} keyboardType="numeric" />
          <FieldRow label="Bio / About" value={form.bio} onChangeText={set('bio')} placeholder="Tell customers about yourself…" multiline />
        </ScrollView>
      </View>
    </Modal>
  );
});

// ── Menu Item ─────────────────────────────────────────────────────────────────
const MenuItem = React.memo(({ icon, label, sub, danger, onPress }) => (
  <TouchableOpacity style={styles.menuItem} activeOpacity={0.75} onPress={onPress}>
    <View style={[styles.menuIcon, danger && styles.menuIconDanger]}>
      <MaterialCommunityIcons name={icon} size={17} color={danger ? colors.danger : colors.accentAmber} />
    </View>
    <View style={{ flex: 1 }}>
      <Text style={[styles.menuLabel, danger && { color: colors.danger }]}>{label}</Text>
      {sub ? <Text style={styles.menuSub}>{sub}</Text> : null}
    </View>
    {!danger && <MaterialCommunityIcons name="chevron-right" size={20} color={colors.textMuted} />}
  </TouchableOpacity>
));

// ── Review Card ───────────────────────────────────────────────────────────────
const ReviewCard = React.memo(({ review }) => (
  <View style={styles.reviewCard}>
    <View style={styles.reviewHeader}>
      <Text style={styles.reviewCustomer} numberOfLines={1}>{review.customer || 'Customer'}</Text>
      <Text style={styles.reviewDate}>{new Date(review.createdAt).toLocaleDateString()}</Text>
    </View>
    <View style={styles.reviewStarsRow}>
      {[1, 2, 3, 4, 5].map((star) => (
        <MaterialCommunityIcons
          key={star}
          name={star <= review.rating ? 'star' : 'star-outline'}
          size={14}
          color={colors.accentAmber}
        />
      ))}
    </View>
    {!!review.comment && <Text style={styles.reviewComment}>{review.comment}</Text>}
  </View>
));

// ── Profile Screen ────────────────────────────────────────────────────────────
const ProfileScreen = ({ navigation }) => {
  const insets        = useSafeAreaInsets();
  const profile       = usePartnerStore((s) => s.worker) || {};
  const todaysJobs    = usePartnerStore((s) => s.todaysJobs);
  const todaysEarnings = usePartnerStore((s) => s.todaysEarnings);
  const rating        = usePartnerStore((s) => s.worker?.rating ?? 5.0);
  const updateProfile      = usePartnerStore((s) => s.updateWorkerProfile);
  const setWorker          = usePartnerStore((s) => s.setWorker);
  const walletBalance      = usePartnerStore((s) => s.walletBalance);
  const fetchWalletBalance = usePartnerStore((s) => s.fetchWalletBalance);
  const [editVisible, setEditVisible] = useState(false);

  // Reviews & ratings left by customers — pulled from the shared reviews
  // collection (written by the customer app once a booking is confirmed).
  const [reviews, setReviews]               = useState([]);
  const [reviewsLoading, setReviewsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    (async () => {
      fetchWalletBalance();
      if (!profile.labourId) {
        const fresh = await getMe();
        if (isMounted && fresh) setWorker(fresh);
      }
      try {
        const res = await getMyReviewsAPI();
        if (isMounted) setReviews(res.reviews || []);
      } catch (err) {
        console.error('[Profile] Failed to load reviews:', err);
      } finally {
        if (isMounted) setReviewsLoading(false);
      }
    })();
    return () => { isMounted = false; };
  }, []);

  const initials = useMemo(() =>
    (profile.fullName || profile.name || 'W').split(' ').map((n) => n[0]).join('').toUpperCase(),
    [profile.fullName, profile.name]
  );

  const handleLogout = useCallback(async () => {
    stopLocationTracking();
    await logout();
    navigation.replace('Auth');
  }, [navigation]);

  const handleSave = useCallback(async (updates) => {
    await updateProfile(updates);
  }, [updateProfile]);

  const handleHelpFAQ = useCallback((tab) => {
    navigation.navigate('HelpFAQ', { tab });
  }, [navigation]);

  const handleLegal = useCallback((tab) => {
    navigation.navigate('Legal', { tab });
  }, [navigation]);

  const handleOpenWallet = useCallback(() => {
    navigation.navigate('Wallet');
  }, [navigation]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 10 }]}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>

        <Text style={styles.screenHeading}>Profile</Text>

        {/* Avatar Section */}
        <View style={styles.avatarSection}>
          {profile.profileImage ? (
            <Image source={{ uri: profile.profileImage }} style={styles.avatarImage} resizeMode="cover" />
          ) : (
            <LinearGradient
              colors={[colors.gradientStart, colors.gradientEnd]}
              style={styles.avatar}
              start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            >
              <Text style={styles.avatarInitials}>{initials}</Text>
            </LinearGradient>
          )}
          <Text style={styles.userName}>{profile.fullName || profile.name || 'Worker'}</Text>
          {!!profile.labourId && (
            <View style={{ backgroundColor: colors.accentYellowSoft, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, marginTop: 4, marginBottom: 2, borderWidth: 1, borderColor: colors.accentYellow }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: colors.accentAmber, letterSpacing: 0.5 }}>
                ID: {profile.labourId.toUpperCase()}
              </Text>
            </View>
          )}
          <View style={styles.userMetaRow}>
            <MaterialCommunityIcons name="star" size={13} color={colors.accentAmber} />
            <Text style={styles.userCategory}>{rating.toFixed(1)} · {profile.category || ''}</Text>
          </View>
          <Text style={styles.userPhone}>{profile.phone || ''}</Text>
          <TouchableOpacity style={styles.editBtn} activeOpacity={0.8} onPress={() => setEditVisible(true)}>
            <MaterialCommunityIcons name="pencil-outline" size={13} color={colors.accentAmber} />
            <Text style={styles.editBtnText}>Edit Profile</Text>
          </TouchableOpacity>
        </View>

        {/* Stats */}
        <View style={styles.statsRow}>
          <StatCard value={String(todaysJobs)} label="Today's Jobs" />
          <View style={styles.statDivider} />
          <StatCard value={`₹${todaysEarnings}`} label="Today's Earn" />
          <View style={styles.statDivider} />
          <StatCard value={rating.toFixed(1)} label="Rating" />
        </View>

        {/* Wallet & Gift Card */}
        <TouchableOpacity style={styles.walletCard} activeOpacity={0.85} onPress={handleOpenWallet}>
          <View style={styles.walletCardTop}>
            <View style={styles.walletCardIconWrap}>
              <MaterialCommunityIcons name="wallet-outline" size={18} color={colors.textPrimary} />
            </View>
            <Text style={styles.walletCardTitle}>Conza Cash & Gift Card</Text>
            <View style={styles.walletNewBadge}>
              <Text style={styles.walletNewBadgeText}>NEW</Text>
            </View>
            <MaterialCommunityIcons name="chevron-right" size={20} color={colors.textMuted} />
          </View>
          <View style={styles.walletCardDivider} />
          <View style={styles.walletCardBottom}>
            <View>
              <Text style={styles.walletCardLabel}>Available Balance</Text>
              <Text style={styles.walletCardValue}>₹{walletBalance}</Text>
            </View>
            <TouchableOpacity style={styles.walletAddBtn} activeOpacity={0.8} onPress={handleOpenWallet}>
              <Text style={styles.walletAddBtnText}>Add Balance</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>

        {/* Referral */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Referrals</Text>
          <MenuItem
            icon="account-multiple-plus-outline"
            label="Refer & Earn"
            sub="Your code, referred workers and earnings"
            onPress={() => navigation.navigate('Referral')}
          />
        </View>

        {/* Profile Info */}
        {(profile.labourId || profile.locationText || profile.bio || profile.experience != null) && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>My Info</Text>
            {!!profile.labourId && (
              <MenuItem icon="card-account-details-outline" label="Labour ID" sub={profile.labourId.toUpperCase()} />
            )}
            {!!profile.locationText && (
              <MenuItem icon="map-marker-outline" label="Service Areas" sub={profile.locationText} />
            )}
            {!!profile.category && (
              <MenuItem icon="wrench-outline" label="Service Category" sub={profile.category} />
            )}
            {profile.experience != null && (
              <MenuItem icon="clock-time-four-outline" label="Experience" sub={`${profile.experience} year${profile.experience !== 1 ? 's' : ''}`} />
            )}
            {!!profile.bio && (
              <MenuItem icon="text-box-outline" label="About" sub={profile.bio} />
            )}
          </View>
        )}

        {/* Reviews & Ratings */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Reviews & Ratings</Text>
          {reviewsLoading ? (
            <View style={{ paddingVertical: 20, alignItems: 'center' }}>
              <ActivityIndicator color={colors.accentAmber} />
            </View>
          ) : reviews.length > 0 ? (
            reviews.map((review) => <ReviewCard key={review._id} review={review} />)
          ) : (
            <Text style={styles.reviewEmpty}>No reviews yet. Completed jobs rated by customers will show up here.</Text>
          )}
        </View>

        {/* Legal */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Legal</Text>
          <MenuItem icon="file-document-outline" label="Terms & Conditions" onPress={() => handleLegal('terms')} />
          <MenuItem icon="shield-lock-outline"    label="Privacy Policy"     onPress={() => handleLegal('privacy')} />
          <MenuItem icon="information-outline"    label="About Us"           onPress={() => handleLegal('about')} />
        </View>

        {/* Support */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Support</Text>
          <MenuItem icon="help-circle-outline"            label="FAQs"          onPress={() => handleHelpFAQ('faqs')} />
          <MenuItem icon="book-open-page-variant-outline" label="Help Articles" onPress={() => handleHelpFAQ('articles')} />
          <MenuItem
            icon="email-outline"
            label="Chat With Us"
            sub="Email support"
            onPress={() => {
              const { Linking } = require('react-native');
              const name  = profile.fullName || profile.name || '';
              const phone = profile.phone || '';
              const mailto = `mailto:nr.conza@gmail.com?subject=Conza%20Partner%20Support%20Request&body=Partner%20Name%3A%20${encodeURIComponent(name)}%0APhone%3A%20${encodeURIComponent(phone)}%0AIssue%3A%20`;
              Linking.openURL(mailto).catch(() => Alert.alert('Error', 'Could not open mail app.'));
            }}
          />
        </View>

        <View style={styles.section}>
          <MenuItem icon="logout" label="Logout" danger onPress={handleLogout} />
        </View>

        <Text style={styles.version}>Conza Partner v1.0.0</Text>
      </ScrollView>

      <EditProfileModal
        visible={editVisible}
        profile={profile}
        onClose={() => setEditVisible(false)}
        onSave={handleSave}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  screen:   { flex: 1, backgroundColor: colors.background },
  scroll:   { paddingBottom: 40 },
  screenHeading: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, paddingHorizontal: 20, marginBottom: 4, letterSpacing: -0.3 },
  avatarSection: {
    alignItems: 'center', paddingVertical: 24, paddingHorizontal: 20,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  avatar: {
    width: 80, height: 80, borderRadius: 26, alignItems: 'center',
    justifyContent: 'center', marginBottom: 12,
    shadowColor: colors.accentAmber, shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35, shadowRadius: 12, elevation: 10,
  },
  avatarImage: { width: 80, height: 80, borderRadius: 26, marginBottom: 12 },
  avatarInitials: { fontSize: 26, fontWeight: '800', color: colors.textPrimary, letterSpacing: 1 },
  userName:      { fontSize: 20, fontWeight: '800', color: colors.textPrimary, marginBottom: 6 },
  userMetaRow:   { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  userCategory:  { fontSize: 13, fontWeight: '600', color: colors.accentAmber },
  userPhone:     { fontSize: 13, color: colors.textSecondary, marginBottom: 16, fontWeight: '500' },
  editBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 20, paddingVertical: 8, borderRadius: 12,
    borderWidth: 1.5, borderColor: colors.accentYellow, backgroundColor: colors.accentYellowSoft,
  },
  editBtnText: { fontSize: 13, fontWeight: '700', color: colors.accentAmber },
  statsRow: {
    flexDirection: 'row', backgroundColor: colors.surface,
    marginHorizontal: 20, marginTop: 18, borderRadius: 18,
    borderWidth: 1, borderColor: colors.border, overflow: 'hidden',
  },
  statCard: { flex: 1, alignItems: 'center', paddingVertical: 16 },
  statValue: { fontSize: 16, fontWeight: '800', color: colors.textPrimary, marginBottom: 4 },
  statLabel: { fontSize: 10, color: colors.textMuted, fontWeight: '500', textTransform: 'uppercase', letterSpacing: 0.4, textAlign: 'center' },
  statDivider: { width: 1, backgroundColor: colors.border, marginVertical: 14 },
  section: {
    marginTop: 20, marginHorizontal: 20, backgroundColor: colors.surface,
    borderRadius: 18, borderWidth: 1, borderColor: colors.border,
    overflow: 'hidden', paddingTop: 4, paddingBottom: 4,
  },
  sectionTitle: {
    fontSize: 11, fontWeight: '700', color: colors.textMuted,
    textTransform: 'uppercase', letterSpacing: 0.8,
    paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6,
  },
  menuItem: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 12,
    paddingHorizontal: 16, gap: 12, borderTopWidth: 1, borderTopColor: colors.border,
  },
  menuIcon: {
    width: 38, height: 38, borderRadius: 12, backgroundColor: colors.surfaceElevated,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border,
  },
  menuIconDanger: { backgroundColor: colors.dangerSoft || 'rgba(224,59,59,0.1)', borderColor: 'rgba(224,59,59,0.2)' },
  menuLabel:  { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginBottom: 2 },
  menuSub:    { fontSize: 11, color: colors.textMuted, fontWeight: '400' },
  version:    { textAlign: 'center', marginTop: 28, fontSize: 12, color: colors.textMuted, fontWeight: '500' },

  reviewCard: {
    paddingVertical: 12, paddingHorizontal: 16,
    borderTopWidth: 1, borderTopColor: colors.border,
  },
  reviewHeader:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  reviewCustomer: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, flex: 1, marginRight: 8 },
  reviewDate:     { fontSize: 11, color: colors.textMuted, fontWeight: '500' },
  reviewStarsRow: { flexDirection: 'row', gap: 2, marginBottom: 4 },
  reviewComment:  { fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
  reviewEmpty:    { fontSize: 12, color: colors.textMuted, paddingHorizontal: 16, paddingVertical: 14, fontWeight: '500' },

  // Modal
  modalContainer: { flex: 1, backgroundColor: colors.background },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: Platform.OS === 'ios' ? 16 : 20, paddingBottom: 14,
    borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface,
  },
  modalTitle:      { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
  modalCancelBtn:  { paddingVertical: 4, paddingHorizontal: 2, minWidth: 60 },
  modalCancelText: { fontSize: 15, color: colors.textSecondary, fontWeight: '500' },
  modalSaveBtn:    { paddingVertical: 4, paddingHorizontal: 2, minWidth: 60, alignItems: 'flex-end' },
  modalSaveText:   { fontSize: 15, color: colors.accentAmber, fontWeight: '700' },
  modalScroll:     { flex: 1 },
  modalContent:    { padding: 20, paddingBottom: 60 },

  avatarPickerRow:    { alignItems: 'center', marginBottom: 28 },
  avatarPickerTouch:  { position: 'relative' },
  avatarPickerImg:    { width: 90, height: 90, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  avatarPickerInitials: { fontSize: 30, fontWeight: '800', color: colors.textPrimary },
  avatarPickerOverlay: {
    position: 'absolute', bottom: 0, right: 0, width: 30, height: 30,
    borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1.5,
    borderColor: colors.accentYellow, alignItems: 'center', justifyContent: 'center',
  },
  uploadingText:    { marginTop: 8, fontSize: 12, color: colors.textMuted, fontWeight: '500' },

  fieldRow:         { marginBottom: 18 },
  fieldLabel:       { fontSize: 12, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 },
  fieldInput: {
    backgroundColor: colors.inputBg, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 13,
    fontSize: 15, fontWeight: '500', color: colors.textPrimary,
    borderWidth: 1, borderColor: colors.border,
  },
  fieldInputMulti:  { minHeight: 100, paddingTop: 13 },

  categoryGrid:     { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catChip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
    backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.border,
  },
  catChipActive:     { backgroundColor: colors.accentYellowSoft, borderColor: colors.accentYellow },
  catChipText:       { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
  catChipTextActive: { color: colors.accentAmber, fontWeight: '700' },

  walletCard: {
    backgroundColor: 'rgba(245,200,66,0.10)',
    marginHorizontal: 20,
    marginTop: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(240,165,0,0.30)',
    padding: 16,
  },
  walletCardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  walletCardIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  walletCardTitle: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  walletNewBadge: {
    backgroundColor: colors.success,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
    marginRight: 4,
  },
  walletNewBadgeText: { fontSize: 9.5, fontWeight: '800', color: colors.white, letterSpacing: 0.3 },
  walletCardDivider: {
    height: 1,
    backgroundColor: 'rgba(240,165,0,0.25)',
    marginVertical: 14,
  },
  walletCardBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  walletCardLabel: { fontSize: 12, color: colors.textSecondary, fontWeight: '600', marginBottom: 3 },
  walletCardValue: { fontSize: 17, fontWeight: '800', color: colors.textPrimary },
  walletAddBtn: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  walletAddBtnText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
});

export default ProfileScreen;