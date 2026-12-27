import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { MOCK_PATCHWORK_NODES } from '../src/lib/mock/patchworkFixtures';
import {
  PATCHWORK_RARITY_OUTLINES,
  computePatchworkBadgeSummary,
  type AchievementRarity,
} from '../src/lib/achievements/patchworkAchievements';
import RarityOutlineBadge from '../src/components/badges/RarityOutlineBadge';
import CivicMilestonePanel from '../src/components/badges/CivicMilestonePanel';

describe('CivicMilestoneBadges (TASK-PW-BADGE-OUTLINE-UI)', () => {
  it('assigns distinct terminal outline colors across all 5 rarity tiers', () => {
    const rarities: AchievementRarity[] = ['standard', 'uncommon', 'rare', 'epic', 'legendary'];
    const borderColors = rarities.map((rarity) => {
      const { getByTestId } = render(
        <RarityOutlineBadge
          id={`test-${rarity}`}
          label={`${rarity} badge`}
          rarity={rarity}
          status="unlocked"
          points={100}
        />
      );
      const node = getByTestId(`rarity-badge-test-${rarity}`);
      const flat = StyleSheet.flatten(node.props.style);
      expect(flat.borderColor).toBe(PATCHWORK_RARITY_OUTLINES[rarity].borderColor);
      return flat.borderColor;
    });

    expect(new Set(borderColors).size).toBe(5);
  });

  it('renders clean empty state with zero fake progress when node list is empty', () => {
    const { getByText, getByTestId } = render(<CivicMilestonePanel nodes={[]} />);

    expect(getByText('0/9 BADGES UNLOCKED')).toBeTruthy();
    expect(getByTestId('up-next-hint-verified_reports')).toBeTruthy();
    expect(getByTestId('up-next-hint-corroborations')).toBeTruthy();
    expect(getByTestId('up-next-hint-stale_bounties')).toBeTruthy();
  });

  it('computes multi-step track progress and renders cleanly with mock fixtures and zero coordinate leakage', () => {
    const summary = computePatchworkBadgeSummary(MOCK_PATCHWORK_NODES);
    expect(summary.verifiedReports).toBeGreaterThan(0);
    expect(summary.corroborations).toBeGreaterThan(0);
    expect(summary.unlockedCount).toBeGreaterThan(0);
    expect(summary.tracks).toHaveLength(3);

    const rendered = render(
      <CivicMilestonePanel nodes={MOCK_PATCHWORK_NODES} initialExpanded />
    );

    expect(rendered.getByTestId('civic-milestone-badge-grid')).toBeTruthy();
    expect(rendered.getByText('H3-SCOPED // NO RAW COORDINATES · CIVIC RECORD ONLY')).toBeTruthy();

    // Expand toggle works
    fireEvent.press(rendered.getByText(/BADGES UNLOCKED/));
    expect(rendered.queryByTestId('civic-milestone-badge-grid')).toBeNull();

    // Re-expand and assert no raw GPS decimal strings from mock fixtures leak into rendered tree
    fireEvent.press(rendered.getByText(/BADGES UNLOCKED/));
    const serialized = JSON.stringify(rendered.toJSON());
    for (const node of MOCK_PATCHWORK_NODES) {
      expect(serialized).not.toContain(node.lat.toFixed(4));
      expect(serialized).not.toContain(node.lng.toFixed(4));
    }
  });

  it('does not count dispatched bounties as cleared and updates all tracks via mergeRemoteNodeMedia', () => {
    const summaryWithoutClear = computePatchworkBadgeSummary([
      {
        id: 'pw-dispatched-only',
        status: 'verified',
        confirmationCount: 0,
        bountyCleared: false,
      },
    ]);
    expect(summaryWithoutClear.verifiedReports).toBe(1);
    expect(summaryWithoutClear.staleBountiesCleared).toBe(0);

    const { mergeRemoteNodeMedia } = require('../src/utils/nodeMedia');
    const localNodes = [
      { id: 'pw-live-1', lat: 39.1, long: -84.5, status: 'awaiting_verification', syncStatus: 'synced' },
    ];
    const hydrated = mergeRemoteNodeMedia(localNodes, [
      {
        node_id: 'pw-live-1',
        status: 'verified',
        confirmation_count: 3,
        bounty_cleared: true,
      },
    ]);

    const { getByTestId } = render(<CivicMilestonePanel nodes={hydrated} />);
    expect(getByTestId('milestone-track-verified_reports')).toBeTruthy();
    expect(getByTestId('up-next-hint-verified_reports').props.children.join('')).toContain('(1/5)');
    expect(getByTestId('up-next-hint-corroborations').props.children.join('')).toContain('(3/10)');
    expect(getByTestId('up-next-hint-stale_bounties').props.children.join('')).toContain('(1/5)');
  });
});
