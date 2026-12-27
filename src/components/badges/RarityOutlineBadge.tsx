import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  PATCHWORK_RARITY_OUTLINES,
  type AchievementRarity,
  type TrackStepStatus,
} from '../../lib/achievements/patchworkAchievements';
import { canopyTokens } from '../../theme/tokens';

export interface RarityOutlineBadgeProps {
  id: string;
  label: string;
  rarity: AchievementRarity;
  status: TrackStepStatus;
  points?: number;
  currentValue?: number;
  targetValue?: number;
  h3Cell?: string | null;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

function statusGlyph(status: TrackStepStatus): string {
  if (status === 'unlocked') return '◆';
  if (status === 'up_next') return '◈';
  return '◇';
}

function statusText(status: TrackStepStatus): string {
  if (status === 'unlocked') return 'VERIFIED';
  if (status === 'up_next') return 'UP NEXT';
  return 'LOCKED';
}

/**
 * Color-coded rarity outline badge styled for PatchWork's dark/cyan civic
 * terminal aesthetic. Never accepts or renders raw GPS coordinates — optional
 * location context is strictly limited to H3 spatial cell indexes.
 */
export function RarityOutlineBadge({
  id,
  label,
  rarity,
  status,
  points,
  currentValue,
  targetValue,
  h3Cell,
  testID,
  style,
}: RarityOutlineBadgeProps) {
  const token = PATCHWORK_RARITY_OUTLINES[rarity];
  const isLocked = status === 'locked';
  const isUpNext = status === 'up_next';

  const borderColor = isLocked ? 'rgba(100, 149, 237, 0.35)' : token.borderColor;
  const backgroundColor =
    status === 'unlocked'
      ? token.backgroundColor
      : isUpNext
        ? 'rgba(17, 24, 39, 0.94)'
        : 'rgba(10, 17, 40, 0.65)';
  const accentTextColor = isLocked ? canopyTokens.colors.mutedText : token.textColor;

  return (
    <View
      testID={testID ?? `rarity-badge-${id}`}
      accessibilityLabel={`${label} ${token.label} ${statusText(status)}`}
      style={[
        styles.badge,
        {
          borderColor,
          backgroundColor,
          borderWidth: status === 'unlocked' ? 1.5 : 1,
          shadowColor: isLocked ? 'transparent' : token.borderColor,
          shadowOpacity: status === 'unlocked' ? 0.32 : isUpNext ? 0.18 : 0,
        },
        style,
      ]}
    >
      <View style={styles.topRow}>
        <Text style={[styles.tierLabel, { color: accentTextColor }]}>
          {statusGlyph(status)} {token.label}
        </Text>
        <Text
          style={[
            styles.statusTag,
            {
              color: isUpNext
                ? canopyTokens.colors.telemetryCyan
                : status === 'unlocked'
                  ? token.textColor
                  : canopyTokens.colors.mutedText,
            },
          ]}
        >
          {statusText(status)}
        </Text>
      </View>

      <Text
        numberOfLines={1}
        style={[
          styles.badgeTitle,
          isLocked && styles.badgeTitleLocked,
        ]}
      >
        {label}
      </Text>

      <View style={styles.footerRow}>
        {typeof currentValue === 'number' && typeof targetValue === 'number' ? (
          <Text style={styles.metaText}>
            {Math.min(currentValue, targetValue)}/{targetValue}
          </Text>
        ) : null}
        {typeof points === 'number' ? (
          <Text style={[styles.metaText, { color: accentTextColor }]}>
            {points} PTS
          </Text>
        ) : null}
        {h3Cell ? (
          <Text numberOfLines={1} style={styles.h3Tag}>
            H3:{h3Cell.slice(0, 8)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    borderRadius: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minWidth: 120,
    shadowOffset: { width: 0, height: 0 },
    shadowRadius: 8,
    elevation: 2,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  tierLabel: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1,
  },
  statusTag: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    letterSpacing: 0.8,
  },
  badgeTitle: {
    fontFamily: canopyTokens.fonts.sans,
    fontSize: 11,
    fontWeight: '700',
    color: canopyTokens.colors.offWhite,
    letterSpacing: 0.2,
  },
  badgeTitleLocked: {
    color: canopyTokens.colors.mutedText,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaText: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.blueprintText,
    letterSpacing: 0.4,
  },
  h3Tag: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    color: canopyTokens.colors.telemetryCyanSoft,
  },
});

export default RarityOutlineBadge;
