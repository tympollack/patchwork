import React, { useState } from 'react';
import { StyleSheet, View, Text, TouchableOpacity } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { H3HexagonCell } from '../types/h3';
import HudCard from './ui/HudCard';
import HudButton from './ui/HudButton';
import StatusPill from './ui/StatusPill';
import { createH3Shortlink } from '../services/shortlinks';

export interface H3HexagonCardProps {
  hexagon: H3HexagonCell;
  onClose: () => void;
}

export default function H3HexagonCard({ hexagon, onClose }: H3HexagonCardProps) {
  const [linkCopied, setLinkCopied] = useState(false);
  const verifiedCount = (hexagon.statuses.verified || 0) + (hexagon.statuses.synced || 0);
  const pendingCount = (hexagon.statuses.pending || 0) + (hexagon.statuses.awaiting_verification || 0);
  const deniedCount = hexagon.statuses.denied || 0;

  const handleShareHexLink = async () => {
    try {
      const { shortUrl } = await createH3Shortlink(hexagon.h3Index);
      await Clipboard.setStringAsync(shortUrl);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // clipboard unavailable — silently no-op
    }
  };

  return (
    <HudCard style={styles.card} testID="h3-hexagon-card">
      {/* Header bar */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.subHeader}>UBER H3 SPATIAL INDEX // RES 10</Text>
          <Text style={styles.title}>HEX CROWD DENSITY MASK</Text>
        </View>
        <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
          <Text style={styles.closeBtnText}>✕</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.divider} />

      {/* Primary Metrics Row */}
      <View style={styles.metricsRow}>
        <View style={styles.metricBlock}>
          <Text style={styles.metricLabel}>NODE DENSITY</Text>
          <Text style={styles.metricValue}>{hexagon.count}</Text>
          <Text style={styles.metricSub}>REPORTS IN CELL</Text>
        </View>
        <View style={styles.metricBlock}>
          <Text style={styles.metricLabel}>DENSITY TIER</Text>
          <Text
            style={[
              styles.metricTier,
              hexagon.densityTier === 'critical'
                ? styles.tierCritical
                : hexagon.densityTier === 'high'
                ? styles.tierHigh
                : styles.tierMedium,
            ]}
          >
            {hexagon.densityTier.toUpperCase()}
          </Text>
          <Text style={styles.metricSub}>~66M BOUNDARY</Text>
        </View>
      </View>

      {/* Hex Index and Telemetry */}
      <View style={styles.infoSection}>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>H3 CELL INDEX</Text>
          <Text style={styles.infoMono}>{hexagon.h3Index}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>CELL CENTER</Text>
          <Text style={styles.infoMono}>
            {hexagon.center[0].toFixed(5)}, {hexagon.center[1].toFixed(5)}
          </Text>
        </View>
      </View>

      {/* Status Breakdown */}
      <View style={styles.breakdownRow}>
        <StatusPill
          label={`${verifiedCount} VERIFIED`}
          tone="success"
          statusDot={false}
          style={styles.statusBadge}
          textStyle={styles.statusBadgeText}
        />
        <StatusPill
          label={`${pendingCount} PENDING`}
          tone="telemetry"
          statusDot={false}
          style={styles.statusBadge}
          textStyle={styles.statusBadgeText}
        />
        {deniedCount > 0 && (
          <StatusPill
            label={`${deniedCount} FLAGGED`}
            tone="error"
            statusDot={false}
            style={styles.statusBadge}
            textStyle={styles.statusBadgeText}
          />
        )}
      </View>

      {/* Privacy Guarantee Notice */}
      <View style={styles.privacyNotice}>
        <Text style={styles.privacyText}>
          PRIVACY PROTOCOL ACTIVE: Raw GPS coordinates are masked into this resolution-10
          spatial hexagon to prevent surveyor trajectory triangulation.
        </Text>
      </View>

      {/* Action buttons */}
      <View style={styles.actions}>
        <HudButton
          testID="share-hex-link-btn"
          label={linkCopied ? 'HEX SHORTLINK COPIED' : 'SHARE HEX SHORTLINK'}
          tone="secondary"
          onPress={handleShareHexLink}
          style={styles.dismissBtn}
        />
        <HudButton
          label="DISMISS CELL INSPECTION"
          tone="ghost"
          onPress={onClose}
          style={styles.dismissBtn}
        />
      </View>
    </HudCard>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#0A1128',
    borderWidth: 1.5,
    borderColor: '#00FFFF',
    padding: 18,
    shadowColor: '#00FFFF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 8,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  headerLeft: {
    flex: 1,
  },
  subHeader: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#6495ED',
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  title: {
    fontFamily: 'sans-serif',
    fontWeight: 'bold',
    fontSize: 16,
    color: '#FFFFFF',
    letterSpacing: 0.5,
    marginTop: 2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  closeBtnText: {
    color: '#6495ED',
    fontSize: 16,
    fontWeight: 'bold',
  },
  divider: {
    height: 1,
    backgroundColor: '#1E2D5A',
    marginVertical: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  metricBlock: {
    flex: 1,
    backgroundColor: '#0F1B3B',
    borderWidth: 1,
    borderColor: '#1E2D5A',
    padding: 10,
    alignItems: 'center',
  },
  metricLabel: {
    fontFamily: 'monospace',
    fontSize: 9,
    color: '#6495ED',
    letterSpacing: 1,
  },
  metricValue: {
    fontFamily: 'monospace',
    fontSize: 22,
    fontWeight: 'bold',
    color: '#00FFFF',
    marginVertical: 2,
  },
  metricTier: {
    fontFamily: 'monospace',
    fontSize: 14,
    fontWeight: 'bold',
    color: '#00FFFF',
    marginVertical: 6,
  },
  tierMedium: {
    color: '#00E5FF',
  },
  tierHigh: {
    color: '#38BDF8',
  },
  tierCritical: {
    color: '#818CF8',
  },
  metricSub: {
    fontFamily: 'monospace',
    fontSize: 9,
    color: '#4A6FA5',
  },
  infoSection: {
    backgroundColor: '#060B1C',
    borderWidth: 1,
    borderColor: '#142042',
    padding: 10,
    marginBottom: 12,
    gap: 6,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  infoLabel: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#6495ED',
  },
  infoMono: {
    fontFamily: 'monospace',
    fontSize: 11,
    color: '#00FFFF',
    fontWeight: 'bold',
  },
  breakdownRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  statusBadge: {
    flex: 1,
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  statusBadgeText: {
    textAlign: 'center',
  },
  privacyNotice: {
    borderLeftWidth: 2,
    borderLeftColor: '#00FFFF',
    paddingLeft: 8,
    marginBottom: 14,
  },
  privacyText: {
    fontFamily: 'sans-serif',
    fontSize: 10,
    color: '#7AA7E8',
    lineHeight: 14,
  },
  actions: {
    gap: 8,
  },
  dismissBtn: {
    width: '100%',
  },
});
