import {
  AchievementEvaluator,
  computeTrackProgress,
  getUpNextMilestones,
  resolveRarityOutline,
  type AchievementDefinition,
  type AchievementRarity,
  type AchievementUnlockEvent,
  type RarityOutlineOverrides,
  type RarityOutlineToken,
  type TrackStepStatus,
} from '@digitalcanopy/achievements';
import { canopyTokens } from '../../theme/tokens';

export type { AchievementRarity, RarityOutlineToken, TrackStepStatus };

export type PatchworkTrackId = 'verified_reports' | 'corroborations' | 'stale_bounties';

export interface PatchworkBadgeMeta {
  domain: 'civic_verification';
  gamified: false;
  serverVerifiedOnly: true;
  rarity: AchievementRarity;
  trackId: PatchworkTrackId;
  trackLabel: string;
  trackOrder: number;
  metric: 'verified_reports' | 'corroborations' | 'stale_bounties_cleared';
  targetValue: number;
}

export interface PatchworkAchievementDefinition extends AchievementDefinition {
  metadata: PatchworkBadgeMeta & Record<string, unknown>;
}

export interface PatchworkTrackStep {
  definition: PatchworkAchievementDefinition;
  rarity: AchievementRarity;
  outline: RarityOutlineToken;
  stepIndex: number;
  totalSteps: number;
  status: TrackStepStatus;
  currentValue: number;
  targetValue: number;
  progressRatio: number;
}

export interface PatchworkTrackProgress {
  trackId: PatchworkTrackId;
  trackLabel: string;
  completedCount: number;
  totalCount: number;
  progressRatio: number;
  steps: PatchworkTrackStep[];
  upNextStep: PatchworkTrackStep | null;
}

export interface SanitizedMilestoneNodeInput {
  id: string;
  status: string;
  syncStatus?: string;
  confirmationCount?: number;
  bountyCleared?: boolean;
  h3Res8?: string | null;
}

export interface ServerMilestoneCounts {
  verifiedReports: number;
  corroborations: number;
  staleBountiesCleared: number;
}

export const PATCHWORK_APP_ID = 'patchwork';

/**
 * PatchWork terminal theme overrides passed to `@digitalcanopy/achievements`'s
 * `resolveRarityOutline`, keeping high-contrast color coding on `#0A1128`.
 */
const PATCHWORK_RARITY_OVERRIDES: RarityOutlineOverrides = {
  standard: {
    borderColor: canopyTokens.colors.blueprintGrid,
    glowColor: 'rgba(100, 149, 237, 0.24)',
    backgroundColor: 'rgba(100, 149, 237, 0.12)',
    textColor: canopyTokens.colors.blueprintText,
  },
  uncommon: {
    borderColor: canopyTokens.colors.telemetryCyan,
    glowColor: 'rgba(0, 255, 255, 0.26)',
    backgroundColor: 'rgba(0, 255, 255, 0.10)',
    textColor: canopyTokens.colors.telemetryCyanSoft,
  },
  rare: {
    borderColor: canopyTokens.colors.verifiedEmerald,
    glowColor: 'rgba(16, 185, 129, 0.28)',
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    textColor: canopyTokens.colors.verifiedEmeraldSoft,
  },
  epic: {
    borderColor: '#A78BFA',
    glowColor: 'rgba(167, 139, 250, 0.30)',
    backgroundColor: 'rgba(167, 139, 250, 0.14)',
    textColor: '#DDD6FE',
  },
  legendary: {
    borderColor: canopyTokens.colors.warningAmber,
    glowColor: 'rgba(245, 158, 11, 0.34)',
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    textColor: canopyTokens.colors.warningAmberSoft,
  },
};

export const PATCHWORK_RARITY_OUTLINES: Readonly<Record<AchievementRarity, RarityOutlineToken>> =
  Object.freeze({
    standard: resolveRarityOutline('standard', PATCHWORK_RARITY_OVERRIDES),
    uncommon: resolveRarityOutline('uncommon', PATCHWORK_RARITY_OVERRIDES),
    rare: resolveRarityOutline('rare', PATCHWORK_RARITY_OVERRIDES),
    epic: resolveRarityOutline('epic', PATCHWORK_RARITY_OVERRIDES),
    legendary: resolveRarityOutline('legendary', PATCHWORK_RARITY_OVERRIDES),
  });

export const PATCHWORK_CIVIC_ACHIEVEMENTS: readonly PatchworkAchievementDefinition[] = [
  // Track 1: Verified Reports
  {
    id: 'patchwork:first_verified_report',
    appId: PATCHWORK_APP_ID,
    name: 'First Verified Port',
    description: 'Log 1 corroborated civic infrastructure report.',
    iconAsset: 'check-circle',
    category: 'civic',
    points: 50,
    rarity: 'standard',
    trackId: 'verified_reports',
    trackLabel: 'Verified Reports',
    trackOrder: 1,
    serverVerifiedOnly: true,
    criteria: { type: 'cumulative', metric: 'verified_reports', operator: 'gte', targetValue: 1 },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'standard',
      trackId: 'verified_reports',
      trackLabel: 'Verified Reports',
      trackOrder: 1,
      metric: 'verified_reports',
      targetValue: 1,
    },
  },
  {
    id: 'patchwork:field_surveyor',
    appId: PATCHWORK_APP_ID,
    name: 'Field Surveyor',
    description: 'Complete 5 verified civic infrastructure reports.',
    iconAsset: 'compass',
    category: 'civic',
    points: 100,
    rarity: 'uncommon',
    trackId: 'verified_reports',
    trackLabel: 'Verified Reports',
    trackOrder: 2,
    serverVerifiedOnly: true,
    criteria: { type: 'cumulative', metric: 'verified_reports', operator: 'gte', targetValue: 5 },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'uncommon',
      trackId: 'verified_reports',
      trackLabel: 'Verified Reports',
      trackOrder: 2,
      metric: 'verified_reports',
      targetValue: 5,
    },
  },
  {
    id: 'patchwork:civic_cartographer',
    appId: PATCHWORK_APP_ID,
    name: 'Civic Cartographer',
    description: 'Complete 15 verified civic infrastructure reports.',
    iconAsset: 'map',
    category: 'civic',
    points: 200,
    rarity: 'rare',
    trackId: 'verified_reports',
    trackLabel: 'Verified Reports',
    trackOrder: 3,
    serverVerifiedOnly: true,
    criteria: { type: 'cumulative', metric: 'verified_reports', operator: 'gte', targetValue: 15 },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'rare',
      trackId: 'verified_reports',
      trackLabel: 'Verified Reports',
      trackOrder: 3,
      metric: 'verified_reports',
      targetValue: 15,
    },
  },

  // Track 2: Corroborations
  {
    id: 'patchwork:first_corroboration',
    appId: PATCHWORK_APP_ID,
    name: 'First Corroboration',
    description: 'Confirm 1 active ghost node reported in an H3 cell.',
    iconAsset: 'shield',
    category: 'community',
    points: 50,
    rarity: 'standard',
    trackId: 'corroborations',
    trackLabel: 'Corroborations',
    trackOrder: 1,
    serverVerifiedOnly: true,
    criteria: { type: 'cumulative', metric: 'corroborations', operator: 'gte', targetValue: 1 },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'standard',
      trackId: 'corroborations',
      trackLabel: 'Corroborations',
      trackOrder: 1,
      metric: 'corroborations',
      targetValue: 1,
    },
  },
  {
    id: 'patchwork:consensus_builder',
    appId: PATCHWORK_APP_ID,
    name: 'Consensus Builder',
    description: 'Accumulate 10 peer corroborations across H3 cells.',
    iconAsset: 'layers',
    category: 'community',
    points: 150,
    rarity: 'rare',
    trackId: 'corroborations',
    trackLabel: 'Corroborations',
    trackOrder: 2,
    serverVerifiedOnly: true,
    criteria: { type: 'cumulative', metric: 'corroborations', operator: 'gte', targetValue: 10 },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'rare',
      trackId: 'corroborations',
      trackLabel: 'Corroborations',
      trackOrder: 2,
      metric: 'corroborations',
      targetValue: 10,
    },
  },
  {
    id: 'patchwork:trusted_witness',
    appId: PATCHWORK_APP_ID,
    name: 'Trusted Witness',
    description: 'Accumulate 25 peer corroborations across H3 cells.',
    iconAsset: 'award',
    category: 'community',
    points: 300,
    rarity: 'epic',
    trackId: 'corroborations',
    trackLabel: 'Corroborations',
    trackOrder: 3,
    serverVerifiedOnly: true,
    criteria: { type: 'cumulative', metric: 'corroborations', operator: 'gte', targetValue: 25 },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'epic',
      trackId: 'corroborations',
      trackLabel: 'Corroborations',
      trackOrder: 3,
      metric: 'corroborations',
      targetValue: 25,
    },
  },

  // Track 3: Stale Bounties Cleared
  {
    id: 'patchwork:bounty_responder',
    appId: PATCHWORK_APP_ID,
    name: 'Bounty Responder',
    description: 'Clear 1 stale or neglected verification bounty.',
    iconAsset: 'zap',
    category: 'milestone',
    points: 75,
    rarity: 'uncommon',
    trackId: 'stale_bounties',
    trackLabel: 'Stale Bounties Cleared',
    trackOrder: 1,
    serverVerifiedOnly: true,
    criteria: {
      type: 'cumulative',
      metric: 'stale_bounties_cleared',
      operator: 'gte',
      targetValue: 1,
    },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'uncommon',
      trackId: 'stale_bounties',
      trackLabel: 'Stale Bounties Cleared',
      trackOrder: 1,
      metric: 'stale_bounties_cleared',
      targetValue: 1,
    },
  },
  {
    id: 'patchwork:neglect_warden',
    appId: PATCHWORK_APP_ID,
    name: 'Neglect Warden',
    description: 'Clear 5 stale or neglected verification bounties.',
    iconAsset: 'target',
    category: 'milestone',
    points: 250,
    rarity: 'epic',
    trackId: 'stale_bounties',
    trackLabel: 'Stale Bounties Cleared',
    trackOrder: 2,
    serverVerifiedOnly: true,
    criteria: {
      type: 'cumulative',
      metric: 'stale_bounties_cleared',
      operator: 'gte',
      targetValue: 5,
    },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'epic',
      trackId: 'stale_bounties',
      trackLabel: 'Stale Bounties Cleared',
      trackOrder: 2,
      metric: 'stale_bounties_cleared',
      targetValue: 5,
    },
  },
  {
    id: 'patchwork:corridor_guardian',
    appId: PATCHWORK_APP_ID,
    name: 'Corridor Guardian',
    description: 'Clear 15 stale or neglected verification bounties.',
    iconAsset: 'star',
    category: 'milestone',
    points: 500,
    rarity: 'legendary',
    trackId: 'stale_bounties',
    trackLabel: 'Stale Bounties Cleared',
    trackOrder: 3,
    serverVerifiedOnly: true,
    criteria: {
      type: 'cumulative',
      metric: 'stale_bounties_cleared',
      operator: 'gte',
      targetValue: 15,
    },
    metadata: {
      domain: 'civic_verification',
      gamified: false,
      serverVerifiedOnly: true,
      rarity: 'legendary',
      trackId: 'stale_bounties',
      trackLabel: 'Stale Bounties Cleared',
      trackOrder: 3,
      metric: 'stale_bounties_cleared',
      targetValue: 15,
    },
  },
];

export interface PatchworkBadgeSummary {
  verifiedReports: number;
  corroborations: number;
  staleBountiesCleared: number;
  unlockedCount: number;
  totalBadges: number;
  tracks: PatchworkTrackProgress[];
  upNextMilestones: PatchworkTrackStep[];
  recentUnlocks: AchievementUnlockEvent[];
}

/**
 * Computes PatchWork civic achievement progress strictly from non-coordinate
 * status/corroboration fields using `@digitalcanopy/achievements@0.3.0`.
 */
export function computePatchworkBadgeSummary(
  nodes: readonly SanitizedMilestoneNodeInput[],
  serverCounts?: ServerMilestoneCounts | null
): PatchworkBadgeSummary {
  let verifiedReports = 0;
  let corroborations = 0;
  let staleBountiesCleared = 0;

  if (serverCounts) {
    verifiedReports = Math.max(0, Math.floor(serverCounts.verifiedReports));
    corroborations = Math.max(0, Math.floor(serverCounts.corroborations));
    staleBountiesCleared = Math.max(0, Math.floor(serverCounts.staleBountiesCleared));
  } else {
    for (const node of nodes) {
      if (node.status === 'verified') {
        verifiedReports += 1;
        // Count only explicit server-recorded bounty clears — never mere dispatches.
        if (node.bountyCleared === true) {
          staleBountiesCleared += 1;
        }
      }
      const confirmations =
        typeof node.confirmationCount === 'number' && Number.isFinite(node.confirmationCount)
          ? Math.max(0, Math.floor(node.confirmationCount))
          : 0;
      corroborations += confirmations;
    }
  }

  const evaluator = new AchievementEvaluator(PATCHWORK_CIVIC_ACHIEVEMENTS);
  const ts = 1_700_000_000_000;
  const recentUnlocks: AchievementUnlockEvent[] = [];

  if (verifiedReports > 0) {
    recentUnlocks.push(
      ...evaluator.recordTelemetry({
        appId: PATCHWORK_APP_ID,
        metric: 'verified_reports',
        value: verifiedReports,
        timestamp: ts,
      })
    );
  }
  if (corroborations > 0) {
    recentUnlocks.push(
      ...evaluator.recordTelemetry({
        appId: PATCHWORK_APP_ID,
        metric: 'corroborations',
        value: corroborations,
        timestamp: ts + 1,
      })
    );
  }
  if (staleBountiesCleared > 0) {
    recentUnlocks.push(
      ...evaluator.recordTelemetry({
        appId: PATCHWORK_APP_ID,
        metric: 'stale_bounties_cleared',
        value: staleBountiesCleared,
        timestamp: ts + 2,
      })
    );
  }

  const sharedTracks = computeTrackProgress(
    PATCHWORK_CIVIC_ACHIEVEMENTS,
    evaluator.toProgressSnapshot()
  );

  const tracks: PatchworkTrackProgress[] = sharedTracks.map((track) => {
    const steps: PatchworkTrackStep[] = track.steps.map((step) => ({
      definition: step.definition as PatchworkAchievementDefinition,
      rarity: step.rarity,
      outline: PATCHWORK_RARITY_OUTLINES[step.rarity],
      stepIndex: step.stepIndex,
      totalSteps: step.totalSteps,
      status: step.status,
      currentValue: step.currentValue,
      targetValue: step.targetValue,
      progressRatio: step.progressRatio,
    }));
    return {
      trackId: track.trackId as PatchworkTrackId,
      trackLabel: track.trackLabel,
      completedCount: track.completedCount,
      totalCount: track.totalCount,
      progressRatio: track.progressRatio,
      steps,
      upNextStep: steps.find((s) => s.status === 'up_next') ?? null,
    };
  });

  const sharedUpNextIds = new Set(getUpNextMilestones(sharedTracks).map((s) => s.definition.id));
  const upNextMilestones = tracks
    .map((track) => track.upNextStep)
    .filter((step): step is PatchworkTrackStep => step !== null && sharedUpNextIds.has(step.definition.id))
    .sort((a, b) => {
      if (b.progressRatio !== a.progressRatio) return b.progressRatio - a.progressRatio;
      return a.outline.rank - b.outline.rank;
    });

  return {
    verifiedReports,
    corroborations,
    staleBountiesCleared,
    unlockedCount: evaluator.getUnlockedIds().length,
    totalBadges: PATCHWORK_CIVIC_ACHIEVEMENTS.length,
    tracks,
    upNextMilestones,
    recentUnlocks,
  };
}
