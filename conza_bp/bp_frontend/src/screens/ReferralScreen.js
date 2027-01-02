import React, { useCallback, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, FlatList, ActivityIndicator, RefreshControl, Share, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { referralService } from '../services/referralService';
import { formatPaise } from '../utils/formatPaise';
import { colors } from '../theme/colors';

const TABS = [
  { key: 'commissions', label: 'By Worker' },
  { key: 'transactions', label: 'Transactions' },
];

const formatDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

const STATUS_LABELS = {
  credited: 'Credited',
  completed: 'Completed',
  held: 'On hold',
  partially_reversed: 'Partially reversed',
  reversed: 'Reversed',
};

const Stat = ({ label, value }) => (
  <View style={styles.stat}>
    <Text style={styles.statValue}>{value}</Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>
);

const Row = ({ item, tab }) => {
  const isDebit = item.direction === 'out';
  const amount = tab === 'commissions'
    ? item.commissionPaise - item.reversedPaise
    : item.amountPaise;

  return (
    <View style={styles.row}>
      <View style={styles.rowMain}>
        <Text style={styles.rowTitle}>{item.referredName || 'Referred worker'} {item.referredLabourId}</Text>
        <Text style={styles.rowSub}>Job ID: {item.jobId}</Text>
        <Text style={styles.rowSub}>
          {formatDate(item.date)} · {STATUS_LABELS[item.status] || item.status}
        </Text>
        {tab === 'commissions' && (
          <Text style={styles.rowSub}>
            Earned by worker: {formatPaise(item.eligibleEarningsPaise)}
            {item.reversedPaise > 0 ? ` · Reversed: ${formatPaise(item.reversedPaise)}` : ''}
          </Text>
        )}
      </View>
      <Text style={[styles.rowAmount, isDebit && styles.debit]}>
        {isDebit ? '-' : '+'}{formatPaise(amount)}
      </Text>
    </View>
  );
};

const ReferralScreen = () => {
  const navigation = useNavigation();
  const [summary, setSummary] = useState(null);
  const [tab, setTab] = useState('commissions');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async (nextPage) => {
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const fetchList = tab === 'commissions'
        ? referralService.getCommissions
        : referralService.getTransactions;
      const [summaryRes, listRes] = await Promise.all([referralService.getSummary(), fetchList(nextPage)]);
      if (id !== requestId.current) return;
      const rows = listRes[tab] || [];
      setSummary(summaryRes.summary);
      setItems((prev) => (nextPage === 1 ? rows : [...prev, ...rows]));
      setPage(nextPage);
      setPages(listRes.pagination?.pages || 1);
    } catch (err) {
      if (id === requestId.current) setError(err.message || 'Could not load referrals.');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [tab]);

  useFocusEffect(useCallback(() => { load(1); }, [load]));

  const code = summary?.referralCode || '';

  const handleCopy = useCallback(async () => {
    if (!code) return;
    await Clipboard.setStringAsync(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [code]);

  const handleShare = useCallback(async () => {
    if (!code) return;
    try {
      await Share.share({ message: `Join Conza Partner and enter my referral code ${code} when you sign up.` });
    } catch (err) {
      Alert.alert('Share failed', err.message);
    }
  }, [code]);

  const selectTab = (key) => {
    if (key === tab) return;
    setItems([]);
    setPage(1);
    setPages(1);
    setTab(key);
  };

  const header = (
    <View>
      <View style={styles.card}>
        <Text style={styles.label}>MY LABOUR ID (REFERRAL CODE)</Text>
        <Text style={styles.code} selectable>{code || '—'}</Text>
        <View style={styles.actions}>
          <TouchableOpacity style={styles.btn} onPress={handleCopy}>
            <MaterialCommunityIcons name="content-copy" size={16} color={colors.textPrimary} />
            <Text style={styles.btnText}>{copied ? 'Copied' : 'Copy Code'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.btn} onPress={handleShare}>
            <MaterialCommunityIcons name="share-variant" size={16} color={colors.textPrimary} />
            <Text style={styles.btnText}>Share</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.grid}>
        <Stat label="Workers Referred" value={summary?.totalReferred ?? '–'} />
        <Stat label="Completed Jobs" value={summary?.completedWorkers ?? '–'} />
        <Stat label="Total Earnings" value={summary ? formatPaise(summary.totalEarningsPaise) : '–'} />
        <Stat label="Available Balance" value={summary ? formatPaise(summary.availableBalancePaise) : '–'} />
      </View>
      {summary?.heldPaise > 0 && (
        <Text style={styles.note}>{formatPaise(summary.heldPaise)} is on hold.</Text>
      )}

      <View style={styles.tabs}>
        {TABS.map((t) => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tab, tab === t.key && styles.tabActive]}
            onPress={() => selectTab(t.key)}
          >
            <Text style={styles.btnText}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.back}>
          <MaterialCommunityIcons name="chevron-left" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.title}>Refer & Earn</Text>
        <View style={styles.back} />
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <Row item={item} tab={tab} />}
        ListHeaderComponent={header}
        ListEmptyComponent={!loading && !error ? <Text style={styles.note}>No referral earnings yet.</Text> : null}
        ListFooterComponent={loading ? <ActivityIndicator color={colors.accentAmber} /> : null}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => load(1)} />}
        onEndReached={() => { if (!loading && !error && page < pages) load(page + 1); }}
        onEndReachedThreshold={0.3}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: colors.background },
  header:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  back:      { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title:     { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  content:   { paddingHorizontal: 20, paddingBottom: 40 },
  card:      { backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.border, padding: 18, alignItems: 'center', marginBottom: 12 },
  label:     { fontSize: 11, fontWeight: '700', color: colors.textMuted, letterSpacing: 1 },
  code:      { fontSize: 30, fontWeight: '800', color: colors.textPrimary, marginVertical: 10, letterSpacing: 2 },
  actions:   { flexDirection: 'row', gap: 12 },
  btn:       { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12, backgroundColor: colors.accentYellow },
  btnText:   { fontSize: 13, fontWeight: '800', color: colors.textPrimary },
  grid:      { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  stat:      { width: '48%', backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, marginBottom: 12 },
  statValue: { fontSize: 20, fontWeight: '800', color: colors.textPrimary },
  statLabel: { fontSize: 12, fontWeight: '600', color: colors.textSecondary, marginTop: 4 },
  tabs:      { flexDirection: 'row', gap: 10, marginBottom: 12 },
  tab:       { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  tabActive: { backgroundColor: colors.accentYellowSoft, borderColor: colors.accentAmber },
  row:       { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 14, marginBottom: 10, gap: 10 },
  rowMain:   { flex: 1 },
  rowTitle:  { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
  rowSub:    { fontSize: 11, color: colors.textSecondary, marginTop: 3 },
  rowAmount: { fontSize: 15, fontWeight: '800', color: colors.success },
  debit:     { color: colors.danger },
  note:      { textAlign: 'center', color: colors.textSecondary, marginBottom: 12 },
  error:     { textAlign: 'center', color: colors.danger, marginBottom: 12 },
});

export default ReferralScreen;
