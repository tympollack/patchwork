import { Platform, StyleSheet, View, Text } from 'react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as Location from 'expo-location';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNodeStore, useNodeSubscription } from '../store/useNodeStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { seedDatabase } from '../utils/seedDatabase';
import OSMMap, { type MapBounds, type MapFocusTarget } from './OSMMap';
import TrustPopupCard, { TrustNodeData } from './TrustPopupCard';
import H3HexagonCard from './H3HexagonCard';
import { aggregateNodesToH3Hexagons } from '../utils/h3Spatial';
import { H3HexagonCell } from '../types/h3';
import HudCard from './ui/HudCard';
import HudButton from './ui/HudButton';
import StatusPill from './ui/StatusPill';
import { buildStandaloneH3Cell, parsePatchworkDeepLink } from '../services/shortlinks';
import { supabase } from '../lib/supabase';
import { NodeTaskDrawer } from '../../components/tasks/NodeTaskDrawer';
import type { MaintenanceTask } from '../types/tasks';

export interface MapScreenProps {
  navigation?: {
    navigate: (screen: string, params?: Record<string, unknown>) => void;
  };
}

export default function MapScreen({ navigation }: MapScreenProps = {}) {
  const nodes = useNodeStore((s: any) => s.nodes);
  const addQuick = useNodeStore((s: any) => s.addQuickReport);
  const insets = useSafeAreaInsets();
  const settings = useSettingsStore();
  const { hapticsEnabled, seedOnLaunch, mapDefaultLat, mapDefaultLng, h3PrivacyMask } = settings;
  const haptic = (style: Haptics.ImpactFeedbackStyle) => {
    if (hapticsEnabled) Haptics.impactAsync(style);
  };
  const [mode, setMode] = useState<'idle' | 'manual'>('idle');
  const [manualCoord, setManualCoord] = useState<{ lat: number; long: number } | null>(null);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number; heading: number } | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [selectedNode, setSelectedNode] = useState<TrustNodeData | null>(null);
  const [selectedHexIndex, setSelectedHexIndex] = useState<string | null>(null);
  const [standaloneHexagon, setStandaloneHexagon] = useState<H3HexagonCell | null>(null);
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null);
  const [isMapReady, setIsMapReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(null);
  const [isTaskDrawerOpen, setIsTaskDrawerOpen] = useState(false);

  // Compute H3 Resolution-10 Hexagonal aggregation
  const hexagons = useMemo(() => aggregateNodesToH3Hexagons(nodes, { resolution: 10 }), [nodes]);

  // Include standalone deep-linked H3 cell in the map overlay when absent from local reports
  const mapHexagons = useMemo(() => {
    if (!standaloneHexagon) return hexagons;
    if (hexagons.some((h) => h.h3Index === standaloneHexagon.h3Index)) return hexagons;
    return [...hexagons, standaloneHexagon];
  }, [hexagons, standaloneHexagon]);

  // Memoize marker representations from WatermelonDB nodes to prevent unnecessary map redraws
  const markers = useMemo(() => nodes.map((n: any) => ({ id: n.id, lat: n.lat, lng: n.long, status: n.status })), [nodes]);

  // Derive active selected hexagon from current aggregate or standalone deep-linked H3 cell
  const selectedHexagon = useMemo(() => {
    if (!selectedHexIndex) return null;
    return hexagons.find((h) => h.h3Index === selectedHexIndex) || (standaloneHexagon?.h3Index === selectedHexIndex ? standaloneHexagon : null);
  }, [hexagons, selectedHexIndex, standaloneHexagon]);
  const deepLinkAppliedRef = useRef(false);

  useEffect(() => {
    if (deepLinkAppliedRef.current || Platform.OS !== 'web' || typeof window === 'undefined') {
      return;
    }
    const { nodeId, h3Index } = parsePatchworkDeepLink(window.location.search);
    if (!nodeId && !h3Index) {
      deepLinkAppliedRef.current = true;
      return;
    }

    if (h3Index) {
      const targetHex = hexagons.find((h) => h.h3Index === h3Index) || buildStandaloneH3Cell(h3Index);
      if (targetHex) {
        setStandaloneHexagon(hexagons.some((h) => h.h3Index === h3Index) ? null : targetHex);
        setSelectedHexIndex(targetHex.h3Index);
        setSelectedNode(null);
        setFocusTarget({
          lat: targetHex.center[0],
          lng: targetHex.center[1],
          zoom: 15,
          key: `h3:${targetHex.h3Index}`,
        });
      } else {
        setToastMsg('INVALID H3 CELL LINK');
        setShowConfirm(true);
        setTimeout(() => setShowConfirm(false), 3000);
      }
      deepLinkAppliedRef.current = true;
      return;
    }

    if (nodeId) {
      const targetNode = nodes.find((n: any) => n.id === nodeId);
      if (targetNode) {
        setSelectedNode(dbNodeToTrustData(targetNode));
        setSelectedHexIndex(null);
        setFocusTarget({
          lat: targetNode.lat,
          lng: targetNode.long,
          zoom: 16,
          key: `node:${targetNode.id}`,
        });
        deepLinkAppliedRef.current = true;
        return;
      }

      let cancelled = false;
      const timer = setTimeout(async () => {
        if (cancelled || deepLinkAppliedRef.current) return;
        deepLinkAppliedRef.current = true;
        try {
          const { data, error } = await supabase
            .schema('patchwork')
            .from('nodes')
            .select('node_id,latitude,longitude,status,created_at,sha256_hash')
            .eq('node_id', nodeId)
            .maybeSingle();

          if (cancelled) return;
          if (!error && data) {
            setSelectedNode(
              dbNodeToTrustData({
                id: data.node_id,
                lat: data.latitude,
                long: data.longitude,
                status: data.status,
                timestamp: data.created_at,
                sha256_hash: data.sha256_hash,
              })
            );
            setSelectedHexIndex(null);
            setFocusTarget({
              lat: data.latitude,
              lng: data.longitude,
              zoom: 16,
              key: `node:${data.node_id}`,
            });
            return;
          }
        } catch {
          // Fall through to explicit unavailable toast
        }

        if (!cancelled) {
          setToastMsg('REPORT UNAVAILABLE OR LOCAL-ONLY');
          setShowConfirm(true);
          setTimeout(() => setShowConfirm(false), 3000);
        }
      }, 250);

      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
  }, [nodes, hexagons]);
  // Keep a ref to current mode so event callbacks don't capture stale closures
  const modeRef = useRef(mode);
  useEffect(() => { modeRef.current = mode; }, [mode]);

  const mapCenterRef = useRef<{ lat: number; lng: number } | null>(null);

  const handleMapReady = (coords: { lat: number; lng: number }) => {
    setMapError(false);
    setIsMapReady(true);
    mapCenterRef.current = coords;
    if (modeRef.current === 'manual') {
      setManualCoord({ lat: coords.lat, long: coords.lng });
    }
  };

  const handleMapError = () => {
    setIsMapReady(false);
    setMapError(true);
    setMode('idle');
    setManualCoord(null);
    setMapBounds(null);
    mapCenterRef.current = null;
  };

  const handleCenterChange = (coords: { lat: number; lng: number }) => {
    mapCenterRef.current = coords;
    if (modeRef.current === 'manual') {
      setManualCoord({ lat: coords.lat, long: coords.lng });
    }
  };

  // subscribe to db
  useNodeSubscription();

  // Seed database with mock data on first load
  useEffect(() => {
    if (isReady && seedOnLaunch) {
      setTimeout(() => {
        try {
          seedDatabase();
        } catch (error) {
          console.error('Failed to seed database:', error);
        }
      }, 1000);
    }
  }, [isReady, seedOnLaunch]);

  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          console.log('Location permission not granted');
          setIsReady(true);
          return;
        }
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        setUserLocation({
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
          heading: loc.coords.heading || 0
        });
        setIsReady(true);
      } catch (error) {
        console.error('Location error:', error);
        setIsReady(true);
      }
    })();
  }, []);

  const handleQuick = async () => {
    haptic(Haptics.ImpactFeedbackStyle.Heavy);
    try {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      await addQuick(loc.coords.latitude, loc.coords.longitude);
      haptic(Haptics.ImpactFeedbackStyle.Light);
      setToastMsg('COORDINATES RECORDED');
      setShowConfirm(true);
      setTimeout(() => setShowConfirm(false), 2000);
      console.log('Quick capture:', loc.coords);
    } catch (e) {
      setToastMsg('GPS ERROR — RETRY');
      setShowConfirm(true);
      setTimeout(() => setShowConfirm(false), 2500);
    }
  };

  const handleMarkerPress = (id: string) => {
    const raw = nodes.find((n: any) => n.id === id);
    if (!raw) return;
    setSelectedNode(dbNodeToTrustData(raw));
    setSelectedHexIndex(null);
  };

  const handleHexagonPress = (h3Index: string) => {
    const hex = mapHexagons.find((h) => h.h3Index === h3Index);
    if (!hex) return;
    haptic(Haptics.ImpactFeedbackStyle.Light);
    setSelectedHexIndex(h3Index);
    setSelectedNode(null);
  };

  const confirmManual = async () => {
    if (!isMapReady || mapError || !manualCoord) {
      setToastMsg('MAP UNAVAILABLE — CANNOT DROP PIN');
      setShowConfirm(true);
      setTimeout(() => setShowConfirm(false), 2500);
      return;
    }
    haptic(Haptics.ImpactFeedbackStyle.Heavy);
    await addQuick(manualCoord.lat, manualCoord.long);
    haptic(Haptics.ImpactFeedbackStyle.Light);
    setToastMsg('PIN CONFIRMED');
    setShowConfirm(true);
    setTimeout(() => setShowConfirm(false), 2000);
    setMode('idle');
    setManualCoord(null);
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <OSMMap
        initialLat={userLocation?.lat || mapDefaultLat}
        initialLng={userLocation?.lng || mapDefaultLng}
        markers={markers}
        hexagons={mapHexagons}
        h3MaskEnabled={h3PrivacyMask}
        userLocation={userLocation}
        focusTarget={focusTarget}
        onMarkerPress={handleMarkerPress}
        onHexagonPress={handleHexagonPress}
        onCenterChange={handleCenterChange}
        onBoundsChange={setMapBounds}
        onMapReady={handleMapReady}
        onMapError={handleMapError}
      />

      {/* Top-Right Controls: Privacy Mask Toggle & Web Task Dispatcher */}
      <View style={[styles.maskToggleWrap, { top: insets.top + 12 }]}>
        <HudButton
          label={h3PrivacyMask ? '⬡ H3 MASK: ON' : '📍 PINS: RAW'}
          tone="ghost"
          size="sm"
          onPress={() => {
            haptic(Haptics.ImpactFeedbackStyle.Medium);
            settings.set({ h3PrivacyMask: !h3PrivacyMask });
          }}
          testID="h3-privacy-toggle"
          style={[styles.maskToggleBtn, h3PrivacyMask && styles.maskToggleBtnActive]}
          textStyle={h3PrivacyMask ? styles.maskToggleTextActive : styles.maskToggleText}
        />
        {Platform.OS === 'web' && (
          <HudButton
            label="TASKS"
            tone="ghost"
            size="sm"
            onPress={() => {
              haptic(Haptics.ImpactFeedbackStyle.Light);
              setIsTaskDrawerOpen(true);
            }}
            testID="open-task-drawer-btn"
            style={[styles.maskToggleBtn, isTaskDrawerOpen && styles.maskToggleBtnActive]}
            textStyle={isTaskDrawerOpen ? styles.maskToggleTextActive : styles.maskToggleText}
          />
        )}
      </View>

      {/* Manual mode crosshair — centered, non-interactive */}
      {mode === 'manual' && (
        <View style={styles.crosshairWrap} pointerEvents="none">
          <View style={styles.crosshairH} />
          <View style={styles.crosshairV} />
          <View style={styles.crosshairDot} />
        </View>
      )}

      {/* Live coordinate readout during manual mode */}
      {mode === 'manual' && manualCoord && (
        <View style={styles.coordReadout}>
          <Text style={styles.coordText}>
            LAT {manualCoord.lat.toFixed(6)}{'   '}LNG {manualCoord.long.toFixed(6)}
          </Text>
        </View>
      )}

      {/* Confirmation toast */}
      {showConfirm && (
        <StatusPill
          label={toastMsg}
          tone={toastMsg.includes('ERROR') || toastMsg.includes('UNAVAILABLE') || toastMsg.includes('INVALID') ? 'error' : 'telemetry'}
          pulse={!(toastMsg.includes('ERROR') || toastMsg.includes('UNAVAILABLE') || toastMsg.includes('INVALID'))}
          style={styles.confirmToast}
          textStyle={styles.confirmText}
        />
      )}

      {/* TrustPopupCard — shown when a map node is tapped */}
      {selectedNode && (
        <View style={styles.popupWrap}>
          <TrustPopupCard node={selectedNode} onClose={() => setSelectedNode(null)} />
        </View>
      )}

      {/* H3HexagonCard — shown when an H3 hexagonal crowd cell is tapped */}
      {selectedHexagon && (
        <View style={styles.popupWrap}>
          <H3HexagonCard hexagon={selectedHexagon} onClose={() => setSelectedHexIndex(null)} />
        </View>
      )}

      {/* HUD action plate — hidden while a node card or hex card is open */}
      {!selectedNode && !selectedHexagon && <HudCard style={styles.hudPlate}>
        {mode === 'idle' ? (
          <>
            <HudButton
              label="ONE-TAP CAPTURE"
              tone="primary"
              onPress={handleQuick}
              style={styles.actionButton}
            />
            <HudButton
              label={mapError ? 'MAP OFFLINE' : isMapReady ? 'MANUAL PIN' : 'MAP LOADING...'}
              tone="secondary"
              disabled={!isMapReady || mapError || !mapCenterRef.current}
              onPress={() => {
                if (!isMapReady || mapError || !mapCenterRef.current) return;
                setMode('manual');
                setManualCoord({
                  lat: mapCenterRef.current.lat,
                  long: mapCenterRef.current.lng,
                });
              }}
              style={styles.actionButton}
            />
          </>
        ) : (
          <>
            <Text style={styles.warningText}>
              WARN: Inaccurate remote reporting negatively impacts your Verifier Trust Score.
            </Text>
            <HudButton
              label="CONFIRM PIN"
              tone="primary"
              disabled={!isMapReady || mapError || !manualCoord}
              onPress={confirmManual}
              style={styles.actionButton}
            />
            <HudButton
              label="CANCEL"
              tone="danger"
              onPress={() => { setMode('idle'); setManualCoord(null); }}
              style={styles.actionButton}
            />
          </>
        )}
      </HudCard>}

      {/* Web Civic Maintenance Task Dispatcher overlay (zero reflow) */}
      {Platform.OS === 'web' && (
        <NodeTaskDrawer
          isOpen={isTaskDrawerOpen}
          onClose={() => setIsTaskDrawerOpen(false)}
          bbox={
            mapBounds
              ? [mapBounds.west, mapBounds.south, mapBounds.east, mapBounds.north]
              : null
          }
          onOpenCamera={(task: MaintenanceTask) => {
            setIsTaskDrawerOpen(false);
            navigation?.navigate('Camera', {
              node_id: task.node_id,
              task_id: task.id,
            });
          }}
        />
      )}
    </View>
  );
}

// ─── Derive a TrustNodeData display object from a raw WatermelonDB node ──────

type NodeType = 'utility_box' | 'transit_stop' | 'network_node' | 'ar_anchor';
const NODE_TYPES: NodeType[] = ['utility_box', 'transit_stop', 'network_node', 'ar_anchor'];

function charSum(str: string): number {
  return str.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
}

export function dbNodeToTrustData(raw: any): TrustNodeData {
  const sum = charSum(raw.id);
  const type = NODE_TYPES[sum % NODE_TYPES.length];

  const storedHash =
    typeof raw.sha256_hash === 'string' && raw.sha256_hash.trim().length > 0
      ? raw.sha256_hash.trim()
      : typeof raw.sha256Hash === 'string' && raw.sha256Hash.trim().length > 0
        ? raw.sha256Hash.trim()
        : null;

  const base = sum % 20;
  let trust_score: number;
  switch (raw.status) {
    case 'verified':              trust_score = 80 + base; break;
    case 'awaiting_verification': trust_score = 60 + (base % 20); break;
    case 'denied':                trust_score = 10 + (base % 20); break;
    default:                      trust_score = 40 + (base % 20); break;
  }

  return {
    id: raw.id,
    type,
    coordinates: { lat: raw.lat, lng: raw.long },
    verification_hash: storedHash,
    trust_score,
    discovered_by: `user_${(sum % 999).toString().padStart(3, '0')}`,
    timestamp: new Date(raw.timestamp).toISOString(),
  };
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A1128' },

  popupWrap: {
    position: 'absolute', bottom: 28, left: 0, right: 0,
  },

  crosshairWrap: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  crosshairH: { position: 'absolute', width: 44, height: 1, backgroundColor: '#00FFFF', opacity: 0.9 },
  crosshairV: { position: 'absolute', width: 1, height: 44, backgroundColor: '#00FFFF', opacity: 0.9 },
  crosshairDot: {
    position: 'absolute', width: 5, height: 5, borderRadius: 3,
    backgroundColor: '#00FFFF',
  },

  coordReadout: {
    position: 'absolute', top: 56, alignSelf: 'center',
    backgroundColor: 'rgba(10, 17, 40, 0.88)',
    borderWidth: 1, borderColor: '#6495ED',
    paddingHorizontal: 14, paddingVertical: 6,
  },
  coordText: { fontFamily: 'monospace', fontSize: 11, color: '#00FFFF', letterSpacing: 0.5 },

  hudPlate: {
    position: 'absolute', bottom: 28, left: 16, right: 16,
    backgroundColor: 'rgba(10, 17, 40, 0.85)',
    borderWidth: 1, borderColor: '#6495ED',
    padding: 16, gap: 10,
  },
  actionButton: { width: '100%' },
  warningText: {
    fontFamily: 'monospace', fontSize: 9, color: '#6495ED', textAlign: 'center', letterSpacing: 0.3,
  },
  confirmToast: {
    position: 'absolute', top: 56, alignSelf: 'center',
  },
  confirmText: {
    fontFamily: 'monospace', fontSize: 11, color: '#00FFFF', letterSpacing: 1, fontWeight: '700',
  },
  maskToggleWrap: {
    position: 'absolute',
    right: 16,
    zIndex: 10,
    flexDirection: 'row',
    gap: 8,
  },
  maskToggleBtn: {
    backgroundColor: 'rgba(17, 24, 39, 0.92)',
    paddingHorizontal: 12,
  },
  maskToggleBtnActive: {
    borderColor: '#00FFFF',
    backgroundColor: 'rgba(0, 255, 255, 0.12)',
  },
  maskToggleText: {
    fontSize: 10,
    color: '#6495ED',
    fontWeight: '700',
    letterSpacing: 1,
  },
  maskToggleTextActive: {
    color: '#00FFFF',
  },
});
