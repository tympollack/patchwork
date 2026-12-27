import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { canopyTokens } from '../../theme/tokens';

export type NodeMarkerStatus = 'active_ghost' | 'awaiting_verification' | 'verified' | 'archived' | 'pending' | 'denied';

export interface NodeMarkerProps {
  status: NodeMarkerStatus;
  clusterCount?: number;
  selected?: boolean;
  onPress?: () => void;
  testID?: string;
}

/**
 * Geometric H3 map marker matching PatchWork's dark/cyan terminal aesthetic:
 * - Hollow cyan ring for unverified Ghost Nodes (Days 1–6)
 * - Solid emerald pin for verified hazards
 * - Muted slate marker for archived historical records
 * - Count badge when zoomed out into clusters
 */
export default function NodeMarker({
  status,
  clusterCount = 1,
  selected = false,
  onPress,
  testID,
}: NodeMarkerProps) {
  if (clusterCount > 1) {
    return (
      <TouchableOpacity
        testID={testID ?? 'map-cluster-marker'}
        accessibilityRole="button"
        accessibilityLabel={`${clusterCount} clustered hazard reports`}
        onPress={onPress}
        activeOpacity={0.8}
        style={[styles.clusterBadge, selected && styles.selectedRing]}
      >
        <Text style={styles.clusterCount}>{clusterCount}</Text>
      </TouchableOpacity>
    );
  }

  const isVerified = status === 'verified';
  const isArchived = status === 'archived' || status === 'denied';

  return (
    <TouchableOpacity
      testID={testID ?? `map-node-marker-${status}`}
      accessibilityRole="button"
      accessibilityLabel={`Infrastructure node status ${status}`}
      onPress={onPress}
      activeOpacity={0.8}
      style={[
        styles.markerBase,
        isVerified ? styles.verifiedPin : isArchived ? styles.archivedPin : styles.ghostRing,
        selected && styles.selectedRing,
      ]}
    >
      {!isVerified && !isArchived && <View style={styles.ghostInnerDot} />}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  markerBase: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostRing: {
    borderWidth: 2,
    borderColor: canopyTokens.colors.telemetryCyan,
    backgroundColor: 'rgba(6, 182, 212, 0.2)',
  },
  ghostInnerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: canopyTokens.colors.telemetryCyan,
  },
  verifiedPin: {
    borderWidth: 2,
    borderColor: canopyTokens.colors.verifiedEmeraldSoft,
    backgroundColor: canopyTokens.colors.verifiedEmerald,
  },
  archivedPin: {
    borderWidth: 1.5,
    borderColor: canopyTokens.colors.mutedText,
    backgroundColor: 'rgba(17, 24, 39, 0.85)',
  },
  clusterBadge: {
    minWidth: 32,
    height: 32,
    borderRadius: 16,
    paddingHorizontal: 8,
    borderWidth: 2,
    borderColor: canopyTokens.colors.primaryCyan,
    backgroundColor: 'rgba(11, 15, 20, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clusterCount: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: canopyTokens.colors.telemetryCyan,
  },
  selectedRing: {
    shadowColor: canopyTokens.colors.telemetryCyan,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 8,
    elevation: 6,
  },
});
