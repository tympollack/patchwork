import React, { useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import HudCard from '../ui/HudCard';
import HudButton from '../ui/HudButton';
import StatusPill, { ledgerStatusLabel, ledgerStatusTone } from '../ui/StatusPill';
import { canopyTokens } from '../../theme/tokens';

export interface LedgerAccordionNode {
  id: string;
  category: string;
  h3CellId: string;
  status: string;
  syncStatus: string;
  timestamp: string | number;
  sha256Hash?: string | null;
  confirmationCount?: number;
  thumbnailUrl?: string | null;
  description?: string | null;
}

export interface LedgerAccordionCardProps {
  item: LedgerAccordionNode;
  expanded: boolean;
  onToggle: (id: string) => void;
}

function formatRelativeTime(ts: string | number): string {
  const ms = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(ms)) return 'UNKNOWN';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${Math.floor(diffHours / 24)}d ago`;
}

export default function LedgerAccordionCard({ item, expanded, onToggle }: LedgerAccordionCardProps) {
  const [copied, setCopied] = useState(false);
  const normalizedStatus = item.status === 'active_ghost' ? 'awaiting_verification' : item.status;

  const handleCopyHash = async () => {
    if (!item.sha256Hash) return;
    try {
      await Clipboard.setStringAsync(item.sha256Hash);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <HudCard style={styles.card} testID={`ledger-accordion-${item.id}`}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => onToggle(item.id)}
        style={styles.header}
        activeOpacity={0.75}
      >
        <View style={styles.headerLeft}>
          <Text style={styles.category}>{item.category.toUpperCase()}</Text>
          <Text style={styles.meta}>
            {formatRelativeTime(item.timestamp)} · {item.h3CellId}
          </Text>
        </View>
        <View style={styles.headerRight}>
          <StatusPill
            label={ledgerStatusLabel(normalizedStatus, item.syncStatus)}
            tone={ledgerStatusTone(normalizedStatus, item.syncStatus)}
            statusDot={false}
          />
          <Text style={styles.chevron}>{expanded ? '▲' : '▼'}</Text>
        </View>
      </TouchableOpacity>

      {expanded && (
        <View style={styles.body}>
          {item.description ? <Text style={styles.desc}>{item.description}</Text> : null}

          {item.thumbnailUrl ? (
            <Image
              source={{ uri: item.thumbnailUrl }}
              style={styles.thumbnail}
              resizeMode="cover"
            />
          ) : null}

          <View style={styles.hashSection}>
            <Text style={styles.label}>FULL SHA-256 ATTESTATION</Text>
            <Text style={styles.hash} selectable>
              {item.sha256Hash || 'PENDING DIGEST'}
            </Text>
            {item.sha256Hash ? (
              <HudButton
                label={copied ? '✓ HASH COPIED' : 'COPY SHA-256'}
                tone="ghost"
                size="sm"
                onPress={handleCopyHash}
              />
            ) : null}
          </View>

          <Text style={styles.timeline}>
            CONFIRMATIONS: {item.confirmationCount ?? 0} / 3 · NODE: {item.id}
          </Text>
        </View>
      )}
    </HudCard>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: canopyTokens.colors.terminalSurface,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.45)',
    marginBottom: 8,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    minHeight: 56,
  },
  headerLeft: { flex: 1, gap: 2 },
  category: {
    fontFamily: canopyTokens.fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: canopyTokens.colors.offWhite,
    letterSpacing: 0.4,
  },
  meta: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 10,
    color: canopyTokens.colors.blueprintText,
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chevron: { color: canopyTokens.colors.primaryCyan, fontSize: 10 },
  body: {
    padding: 12,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(100, 149, 237, 0.25)',
  },
  desc: {
    fontFamily: canopyTokens.fonts.sans,
    fontSize: 12,
    color: canopyTokens.colors.blueprintText,
  },
  thumbnail: {
    width: '100%',
    height: 120,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.35)',
  },
  hashSection: {
    backgroundColor: canopyTokens.colors.terminalCanvas,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.25)',
  },
  label: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.blueprintText,
    letterSpacing: 1,
  },
  hash: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 10,
    color: canopyTokens.colors.telemetryCyan,
  },
  timeline: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.mutedText,
  },
});
