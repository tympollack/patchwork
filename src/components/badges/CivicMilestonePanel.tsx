import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import HudCard from '../ui/HudCard';
import RarityOutlineBadge from './RarityOutlineBadge';
import {
  computePatchworkBadgeSummary,
  type PatchworkTrackProgress,
  type SanitizedMilestoneNodeInput,
  type ServerMilestoneCounts,
} from '../../lib/achievements/patchworkAchievements';
import { canopyTokens } from '../../theme/tokens';

export interface CivicMilestonePanelProps {
  nodes: readonly SanitizedMilestoneNodeInput[];
  serverCounts?: ServerMilestoneCounts | null;
  initialExpanded?: boolean;
  testID?: string;
}

function SegmentedTrackBar({ track }: { track: PatchworkTrackProgress }) {
  return (
    <View style={styles.trackRow} testID={`milestone-track-${track.trackId}`}>
      <View style={styles.trackHeader}>
        <Text style={styles.trackLabel}>{track.trackLabel.toUpperCase()}</Text>
        <Text style={styles.trackCount}>
          {track.completedCount}/{track.totalCount}
        </Text>
      </View>

      <View style={styles.segmentStrip}>
        {track.steps.map((step) => {
          const isUnlocked = step.status === 'unlocked';
          const isUpNext = step.status === 'up_next';
          return (
            <View
              key={step.definition.id}
              testID={`track-segment-${step.definition.id}`}
              style={[
                styles.segment,
                {
                  borderColor: isUnlocked || isUpNext
                    ? step.outline.borderColor
                    : 'rgba(100, 149, 237, 0.28)',
                  backgroundColor: isUnlocked
                    ? step.outline.borderColor
                    : 'rgba(10, 17, 40, 0.7)',
                },
              ]}
            >
              {isUpNext && step.progressRatio > 0 ? (
                <View
                  style={[
                    styles.segmentFill,
                    {
                      width: `${Math.round(step.progressRatio * 100)}%`,
                      backgroundColor: step.outline.glowColor,
                    },
                  ]}
                />
              ) : null}
            </View>
          );
        })}
      </View>

      {track.upNextStep ? (
        <Text style={styles.upNextHint} testID={`up-next-hint-${track.trackId}`}>
          UP NEXT: {track.upNextStep.definition.name} (
          {Math.min(track.upNextStep.currentValue, track.upNextStep.targetValue)}/
          {track.upNextStep.targetValue})
        </Text>
      ) : (
        <Text style={styles.trackCompleteHint}>TRACK COMPLETE</Text>
      )}
    </View>
  );
}

/**
 * Civic milestone badge panel with color-coded rarity outlines, segmented
 * multi-step track progress, and "Up next" hints. Privacy invariant: consumes
 * only status/corroboration counts and optional H3 cells (zero raw coordinates).
 */
export function CivicMilestonePanel({
  nodes,
  serverCounts = null,
  initialExpanded = false,
  testID = 'civic-milestone-panel',
}: CivicMilestonePanelProps) {
  const [expanded, setExpanded] = useState(initialExpanded);

  const summary = useMemo(
    () =>
      computePatchworkBadgeSummary(
        nodes.map((node) => ({
          id: node.id,
          status: node.status,
          syncStatus: node.syncStatus,
          confirmationCount: node.confirmationCount,
          bountyCleared: node.bountyCleared,
          h3Res8: node.h3Res8 ?? null,
        })),
        serverCounts
      ),
    [nodes, serverCounts]
  );

  const leadUpNext = summary.upNextMilestones[0] ?? null;

  return (
    <HudCard style={styles.container} testID={testID}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((prev) => !prev)}
        style={styles.header}
        activeOpacity={0.75}
      >
        <View style={styles.headerLeft}>
          <Text style={styles.eyebrow}>{'// '}CIVIC MILESTONES</Text>
          <Text style={styles.summaryLine}>
            {summary.unlockedCount}/{summary.totalBadges} BADGES UNLOCKED
          </Text>
        </View>
        <View style={styles.headerRight}>
          {leadUpNext ? (
            <View
              style={[
                styles.upNextChip,
                { borderColor: leadUpNext.outline.borderColor },
              ]}
            >
              <Text
                style={[
                  styles.upNextChipText,
                  { color: leadUpNext.outline.textColor },
                ]}
              >
                {leadUpNext.outline.label}
              </Text>
            </View>
          ) : null}
          <Text style={styles.chevron}>{expanded ? '▲' : '▼'}</Text>
        </View>
      </TouchableOpacity>

      {leadUpNext ? (
        <View style={styles.leadUpNextWrap}>
          <RarityOutlineBadge
            id={leadUpNext.definition.id}
            label={leadUpNext.definition.name}
            rarity={leadUpNext.rarity}
            status="up_next"
            points={leadUpNext.definition.points}
            currentValue={leadUpNext.currentValue}
            targetValue={leadUpNext.targetValue}
            testID={`up-next-featured-${leadUpNext.definition.id}`}
          />
        </View>
      ) : null}

      <View style={styles.tracksWrap}>
        {summary.tracks.map((track) => (
          <SegmentedTrackBar key={track.trackId} track={track} />
        ))}
      </View>

      {expanded ? (
        <View style={styles.badgeGrid} testID="civic-milestone-badge-grid">
          {summary.tracks.map((track) => (
            <View key={track.trackId} style={styles.badgeGroup}>
              <Text style={styles.badgeGroupTitle}>
                {track.trackLabel.toUpperCase()}
              </Text>
              <View style={styles.badgeRow}>
                {track.steps.map((step) => (
                  <RarityOutlineBadge
                    key={step.definition.id}
                    id={step.definition.id}
                    label={step.definition.name}
                    rarity={step.rarity}
                    status={step.status}
                    points={step.definition.points}
                    currentValue={step.currentValue}
                    targetValue={step.targetValue}
                    style={styles.gridBadge}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.privacyFooter}>
        <Text style={styles.privacyText}>
          H3-SCOPED // NO RAW COORDINATES · CIVIC RECORD ONLY
        </Text>
      </View>
    </HudCard>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.45)',
    backgroundColor: 'rgba(17, 24, 39, 0.92)',
    marginBottom: 14,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
  },
  headerLeft: {
    gap: 2,
  },
  eyebrow: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.telemetryCyan,
    letterSpacing: 1.2,
  },
  summaryLine: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 10,
    color: canopyTokens.colors.blueprintText,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  upNextChip: {
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 2,
  },
  upNextChipText: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  chevron: {
    color: canopyTokens.colors.blueprintGrid,
    fontSize: 10,
  },
  leadUpNextWrap: {
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  tracksWrap: {
    paddingHorizontal: 12,
    paddingBottom: 10,
    gap: 8,
  },
  trackRow: {
    gap: 4,
  },
  trackHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  trackLabel: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.blueprintText,
    letterSpacing: 0.8,
  },
  trackCount: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.telemetryCyanSoft,
  },
  segmentStrip: {
    flexDirection: 'row',
    gap: 4,
  },
  segment: {
    flex: 1,
    height: 7,
    borderWidth: 1,
    borderRadius: 1,
    overflow: 'hidden',
  },
  segmentFill: {
    height: '100%',
  },
  upNextHint: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    color: canopyTokens.colors.mutedText,
    letterSpacing: 0.4,
  },
  trackCompleteHint: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    color: canopyTokens.colors.verifiedEmeraldSoft,
    letterSpacing: 0.6,
  },
  badgeGrid: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(100, 149, 237, 0.25)',
    gap: 10,
  },
  badgeGroup: {
    gap: 6,
  },
  badgeGroupTitle: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    color: canopyTokens.colors.blueprintGrid,
    letterSpacing: 1.2,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  gridBadge: {
    flexGrow: 1,
    flexBasis: '46%',
  },
  privacyFooter: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(100, 149, 237, 0.2)',
    backgroundColor: 'rgba(10, 17, 40, 0.5)',
  },
  privacyText: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 8,
    color: canopyTokens.colors.blueprintGrid,
    letterSpacing: 0.6,
    textAlign: 'center',
  },
});

export default CivicMilestonePanel;
