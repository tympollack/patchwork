import React, { useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import HudCard from '../ui/HudCard';
import HudButton from '../ui/HudButton';
import StatusPill, { ledgerStatusLabel, ledgerStatusTone } from '../ui/StatusPill';
import { canopyTokens } from '../../theme/tokens';

export interface NodeDetailSheetData {
  id: string;
  category: string;
  h3CellId: string;
  status: string;
  syncStatus?: string;
  sha256Hash: string | null;
  confirmationCount: number;
  requiredConfirmations?: number;
  thumbnailUrl?: string | null;
  firstReportedAt?: string;
  isOriginalReporter?: boolean;
}

export interface NodeDetailSheetProps {
  node: NodeDetailSheetData;
  onClose: () => void;
  onConfirmHazard?: (nodeId: string) => void;
}

function truncateDigest(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 10)}...${hash.slice(-8)}`;
}

/**
 * Slide-up inspection drawer displaying hazard metadata, H3 cell index,
 * verification consensus progress, copyable SHA-256 attestation digest, and
 * peer corroboration button (disabled for the original reporter).
 */
export default function NodeDetailSheet({ node, onClose, onConfirmHazard }: NodeDetailSheetProps) {
  const [copied, setCopied] = useState(false);
  const required = node.requiredConfirmations ?? 3;
  const normalizedStatus = node.status === 'active_ghost' ? 'awaiting_verification' : node.status;

  const handleCopyHash = async () => {
    if (!node.sha256Hash) return;
    try {
      await Clipboard.setStringAsync(node.sha256Hash);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <HudCard testID="node-detail-sheet" style={styles.sheet}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.category}>{node.category.toUpperCase()}</Text>
          <Text style={styles.h3}>H3 // {node.h3CellId}</Text>
        </View>
        <TouchableOpacity
          testID="node-detail-close"
          accessibilityRole="button"
          accessibilityLabel="Close node details"
          onPress={onClose}
          style={styles.closeBtn}
        >
          <Text style={styles.closeText}>✕</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.statusRow}>
        <StatusPill
          label={ledgerStatusLabel(normalizedStatus, node.syncStatus)}
          tone={ledgerStatusTone(normalizedStatus, node.syncStatus)}
          size="sm"
        />
        <Text style={styles.consensus}>
          {node.confirmationCount} / {required} confirmations
        </Text>
      </View>

      {node.thumbnailUrl ? (
        <Image
          testID="node-detail-preview"
          source={{ uri: node.thumbnailUrl }}
          style={styles.preview}
          resizeMode="cover"
        />
      ) : null}

      <View style={styles.hashBlock}>
        <Text style={styles.label}>SHA-256 ATTESTATION</Text>
        <View style={styles.hashRow}>
          <Text testID="node-detail-hash" style={styles.hashText} selectable>
            {node.sha256Hash ? truncateDigest(node.sha256Hash) : 'PENDING DIGEST'}
          </Text>
          {node.sha256Hash ? (
            <HudButton
              testID="node-detail-copy-hash"
              label={copied ? 'COPIED' : 'COPY HASH'}
              tone="ghost"
              size="sm"
              onPress={handleCopyHash}
            />
          ) : null}
        </View>
      </View>

      <HudButton
        testID="confirm-hazard-btn"
        label={node.isOriginalReporter ? 'SELF-CONFIRM DISABLED' : 'CONFIRM HAZARD'}
        tone="primary"
        disabled={Boolean(node.isOriginalReporter) || !onConfirmHazard}
        onPress={() => onConfirmHazard?.(node.id)}
        style={styles.confirmBtn}
      />
    </HudCard>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: canopyTokens.colors.terminalSurface,
    borderWidth: 1,
    borderColor: canopyTokens.colors.primaryCyan,
    padding: 16,
    gap: 12,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  headerLeft: { flex: 1, gap: 2 },
  category: {
    fontFamily: canopyTokens.fonts.sans,
    fontSize: 15,
    fontWeight: '700',
    color: canopyTokens.colors.offWhite,
    letterSpacing: 0.6,
  },
  h3: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 11,
    color: canopyTokens.colors.telemetryCyanSoft,
  },
  closeBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: { color: canopyTokens.colors.blueprintText, fontSize: 16 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  consensus: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 11,
    color: canopyTokens.colors.blueprintText,
  },
  preview: {
    width: '100%',
    height: 140,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: canopyTokens.colors.blueprintGrid,
  },
  hashBlock: {
    backgroundColor: canopyTokens.colors.terminalCanvas,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.35)',
    padding: 10,
    gap: 6,
  },
  label: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.blueprintText,
    letterSpacing: 1,
  },
  hashRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  hashText: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 11,
    color: canopyTokens.colors.telemetryCyan,
    flex: 1,
  },
  confirmBtn: { width: '100%' },
});
