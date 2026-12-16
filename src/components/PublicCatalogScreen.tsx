import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSettingsStore } from '../store/useSettingsStore';
import HudCard from './ui/HudCard';
import HudButton from './ui/HudButton';

export interface PublicCatalogItem {
  id: string;
  h3Res8: string;
  parcelId: string;
  latitude: number;
  longitude: number;
  timestamp: string;
  photoUrl: string;
  remediatedPhotoUrl?: string;
  insideSchoolBuffer: boolean;
  nearestSchoolDistM: number | null;
  luminanceNits?: number;
  communityStance: 'Deliberating' | 'Decree Served' | 'Remediated';
  decreeServedAt?: string | null;
  remediatedAt?: string | null;
  ocrText?: string;
}

export interface PublicCatalogMetrics {
  totalAudited: number;
  monitoredCorridors: number;
  schoolBufferBreaches: number;
  remediatedAds: number;
}

interface PublicCatalogScreenProps {
  onExitCatalog?: () => void;
}

const STANCE_OPTIONS: Array<'ALL' | 'Deliberating' | 'Decree Served' | 'Remediated'> = [
  'ALL',
  'Deliberating',
  'Decree Served',
  'Remediated',
];

function readInitialCatalogFilters(): {
  corridor: string;
  status: string;
  bufferOnly: boolean;
} {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location?.search) {
    return { corridor: '', status: 'ALL', bufferOnly: false };
  }
  const params = new URLSearchParams(window.location.search);
  return {
    corridor: params.get('corridor') || '',
    status: params.get('status') || 'ALL',
    bufferOnly: params.get('buffer_only') === 'true',
  };
}

export default function PublicCatalogScreen({ onExitCatalog }: PublicCatalogScreenProps) {
  const insets = useSafeAreaInsets();
  const apiBase = useSettingsStore((s) => s.apiBase);
  const initialFilters = readInitialCatalogFilters();

  const [corridor, setCorridor] = useState(initialFilters.corridor);
  const [statusFilter, setStatusFilter] = useState(initialFilters.status);
  const [bufferOnly, setBufferOnly] = useState(initialFilters.bufferOnly);
  const [items, setItems] = useState<PublicCatalogItem[]>([]);
  const [metrics, setMetrics] = useState<PublicCatalogMetrics>({
    totalAudited: 0,
    monitoredCorridors: 0,
    schoolBufferBreaches: 0,
    remediatedAds: 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCatalog = useCallback(
    async (nextCorridor: string, nextStatus: string, nextBufferOnly: boolean) => {
      const base = (apiBase || '').trim().replace(/\/+$/, '');
      if (!base) {
        setLoading(false);
        setErrorMsg('API endpoint unavailable');
        return;
      }

      setLoading(true);
      setErrorMsg(null);
      try {
        const params = new URLSearchParams();
        if (nextCorridor.trim()) params.set('corridor', nextCorridor.trim());
        if (nextStatus && nextStatus !== 'ALL') params.set('status', nextStatus);
        if (nextBufferOnly) params.set('buffer_only', 'true');

        const query = params.toString();
        const res = await fetch(`${base}/api/catalog/ads${query ? `?${query}` : ''}`);
        if (!res.ok) {
          throw new Error(`Catalog request failed (HTTP ${res.status})`);
        }
        const body = (await res.json()) as {
          items?: PublicCatalogItem[];
          metrics?: PublicCatalogMetrics;
        };
        setItems(Array.isArray(body.items) ? body.items : []);
        if (body.metrics) {
          setMetrics(body.metrics);
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Unable to load public ad catalog');
        setItems([]);
      } finally {
        setLoading(false);
      }
    },
    [apiBase]
  );

  useEffect(() => {
    loadCatalog(initialFilters.corridor, initialFilters.status, initialFilters.bufferOnly);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadCatalog]);

  const handleApplyFilters = () => {
    loadCatalog(corridor, statusFilter, bufferOnly);
  };

  const handleResetFilters = () => {
    setCorridor('');
    setStatusFilter('ALL');
    setBufferOnly(false);
    loadCatalog('', 'ALL', false);
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]} testID="public-ad-catalog-page">
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <HudCard style={styles.headerCard}>
          <View style={styles.headerRow}>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>PUBLIC CIVIC REMEDIATION FEED // H3 CORRIDOR MONITOR</Text>
              <Text style={styles.title}>PatchWork Physical Advertising Audit Catalog</Text>
              <Text style={styles.subtitle}>
                Open-access community ledger auditing verified billboard sightlines, 1,000-ft school
                setbacks, and statutory remediation.
              </Text>
            </View>
            {onExitCatalog && (
              <HudButton
                testID="catalog-exit-btn"
                label="VERIFIER APP"
                tone="ghost"
                size="sm"
                onPress={onExitCatalog}
              />
            )}
          </View>
        </HudCard>

        <View style={styles.metricsGrid} testID="corridor-metrics-banner">
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>AUDITED NODES</Text>
            <Text style={styles.metricValue} testID="metric-total-nodes">{metrics.totalAudited}</Text>
          </View>
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>CORRIDORS</Text>
            <Text style={[styles.metricValue, styles.cyanText]} testID="metric-corridors">{metrics.monitoredCorridors}</Text>
          </View>
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>BUFFER BREACHES</Text>
            <Text style={[styles.metricValue, styles.redText]} testID="metric-breaches">{metrics.schoolBufferBreaches}</Text>
          </View>
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>REMEDIATED</Text>
            <Text style={[styles.metricValue, styles.greenText]} testID="metric-remediated">{metrics.remediatedAds}</Text>
          </View>
        </View>

        <HudCard style={styles.filtersCard} testID="catalog-filters-bar">
          <Text style={styles.filterLabel}>H3 CORRIDOR PREFIX</Text>
          <TextInput
            value={corridor}
            onChangeText={setCorridor}
            placeholder="e.g. 8828308281fffff"
            placeholderTextColor="rgba(100, 149, 237, 0.5)"
            style={styles.input}
          />
          <View style={styles.stanceRow}>
            {STANCE_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt}
                onPress={() => setStatusFilter(opt)}
                style={[styles.stanceChip, statusFilter === opt && styles.stanceChipActive]}
              >
                <Text style={[styles.stanceChipText, statusFilter === opt && styles.stanceChipTextActive]}>
                  {opt.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.filterActions}>
            <TouchableOpacity
              onPress={() => setBufferOnly((v) => !v)}
              style={[styles.stanceChip, bufferOnly && styles.stanceChipActive]}
            >
              <Text style={[styles.stanceChipText, bufferOnly && styles.stanceChipTextActive]}>
                {bufferOnly ? '✓ SCHOOL BUFFER BREACH ONLY' : 'SCHOOL BUFFER BREACH ONLY'}
              </Text>
            </TouchableOpacity>
            <View style={styles.filterBtnGroup}>
              <HudButton
                testID="filter-submit-btn"
                label="FILTER FEED"
                tone="primary"
                size="sm"
                onPress={handleApplyFilters}
              />
              {(corridor || statusFilter !== 'ALL' || bufferOnly) && (
                <HudButton
                  label="RESET"
                  tone="ghost"
                  size="sm"
                  onPress={handleResetFilters}
                />
              )}
            </View>
          </View>
        </HudCard>

        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color="#00FFFF" />
            <Text style={styles.stateText}>LOADING VERIFIED CORRIDOR FEED...</Text>
          </View>
        ) : errorMsg ? (
          <HudCard style={styles.stateBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
            <HudButton label="RETRY" tone="secondary" size="sm" onPress={handleApplyFilters} />
          </HudCard>
        ) : items.length === 0 ? (
          <HudCard style={styles.stateBox} testID="catalog-empty-state">
            <Text style={styles.emptyTitle}>No Corridor Audit Records Found</Text>
            <Text style={styles.emptyDesc}>
              No verified physical advertising sightlines match your current corridor or status filters.
            </Text>
            <HudButton label="RESET ALL FILTERS" tone="ghost" size="sm" onPress={handleResetFilters} />
          </HudCard>
        ) : (
          <View style={styles.grid} testID="catalog-items-grid">
            {items.map((item) => (
              <HudCard key={item.id} style={styles.itemCard}>
                {item.communityStance === 'Remediated' && item.remediatedPhotoUrl ? (
                  <View style={styles.remediationPhotoPair} testID={`remediation-photos-${item.id}`}>
                    {item.photoUrl ? (
                      <View style={styles.remediationPhotoCol}>
                        <Text style={styles.photoCaption}>BEFORE // ORIGINAL EVIDENCE</Text>
                        <Image
                          testID={`before-photo-${item.id}`}
                          source={{ uri: item.photoUrl }}
                          style={styles.itemImage}
                          resizeMode="cover"
                        />
                      </View>
                    ) : null}
                    <View style={styles.remediationPhotoCol}>
                      <Text style={[styles.photoCaption, styles.greenText]}>AFTER // REMEDIATED</Text>
                      <Image
                        testID={`after-photo-${item.id}`}
                        source={{ uri: item.remediatedPhotoUrl }}
                        style={styles.itemImage}
                        resizeMode="cover"
                      />
                    </View>
                  </View>
                ) : item.photoUrl ? (
                  <Image
                    testID={`before-photo-${item.id}`}
                    source={{ uri: item.photoUrl }}
                    style={styles.itemImage}
                    resizeMode="cover"
                  />
                ) : null}
                <View style={styles.itemBody}>
                  <View style={styles.itemTopRow}>
                    <Text style={styles.itemParcel}>{item.parcelId}</Text>
                    <Text style={styles.itemStance}>{item.communityStance.toUpperCase()}</Text>
                  </View>
                  <Text style={styles.itemMeta}>H3: {item.h3Res8}</Text>
                  <Text style={styles.itemMeta}>
                    COORDS: {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
                  </Text>
                  <Text style={[styles.itemBuffer, item.insideSchoolBuffer ? styles.redText : styles.cyanText]}>
                    {item.insideSchoolBuffer ? 'WITHIN 1,000FT SCHOOL BUFFER' : 'OUTSIDE SCHOOL BUFFER'}
                  </Text>
                  {item.ocrText ? <Text style={styles.itemOcr}>{item.ocrText}</Text> : null}
                </View>
              </HudCard>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0A1128',
  },
  scrollContent: {
    padding: 16,
    gap: 14,
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  headerCard: {
    padding: 16,
    borderColor: '#6495ED',
    borderWidth: 1,
    backgroundColor: 'rgba(10, 17, 40, 0.96)',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    flexWrap: 'wrap',
  },
  headerCopy: {
    flex: 1,
    minWidth: 240,
    gap: 4,
  },
  eyebrow: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#6495ED',
    letterSpacing: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  subtitle: {
    fontSize: 12,
    color: '#CBD5E1',
    lineHeight: 18,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  metricBox: {
    flex: 1,
    minWidth: 140,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.45)',
    backgroundColor: 'rgba(10, 17, 40, 0.9)',
    padding: 12,
  },
  metricLabel: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#6495ED',
  },
  metricValue: {
    fontFamily: 'monospace',
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 4,
  },
  cyanText: { color: '#00FFFF' },
  redText: { color: '#FF6B6B' },
  greenText: { color: '#00FF88' },
  filtersCard: {
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.4)',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    gap: 10,
  },
  filterLabel: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#6495ED',
  },
  input: {
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.5)',
    backgroundColor: '#0A1128',
    color: '#FFFFFF',
    fontFamily: 'monospace',
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  stanceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  stanceChip: {
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.5)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(10, 17, 40, 0.8)',
  },
  stanceChipActive: {
    borderColor: '#00FFFF',
    backgroundColor: 'rgba(0, 255, 255, 0.14)',
  },
  stanceChipText: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#6495ED',
  },
  stanceChipTextActive: {
    color: '#00FFFF',
  },
  filterActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  filterBtnGroup: {
    flexDirection: 'row',
    gap: 8,
  },
  stateBox: {
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.35)',
    backgroundColor: 'rgba(10, 17, 40, 0.9)',
  },
  stateText: {
    fontFamily: 'monospace',
    fontSize: 11,
    color: '#00FFFF',
  },
  errorText: {
    fontFamily: 'monospace',
    fontSize: 12,
    color: '#FF6B6B',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  emptyDesc: {
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
  },
  grid: {
    gap: 12,
  },
  itemCard: {
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.5)',
    backgroundColor: 'rgba(10, 17, 40, 0.92)',
    overflow: 'hidden',
  },
  itemImage: {
    width: '100%',
    height: 180,
    backgroundColor: '#060B19',
  },
  remediationPhotoPair: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    padding: 8,
    backgroundColor: '#060B19',
  },
  remediationPhotoCol: {
    flex: 1,
    minWidth: 220,
    gap: 4,
  },
  photoCaption: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#6495ED',
    letterSpacing: 0.6,
  },
  itemBody: {
    padding: 12,
    gap: 4,
  },
  itemTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  itemParcel: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
    color: '#00FFFF',
  },
  itemStance: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#6495ED',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  itemMeta: {
    fontFamily: 'monospace',
    fontSize: 11,
    color: '#94A3B8',
  },
  itemBuffer: {
    fontFamily: 'monospace',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2,
  },
  itemOcr: {
    fontSize: 11,
    color: '#E2E8F0',
    marginTop: 4,
  },
});
