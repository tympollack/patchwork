import React from 'react';
import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { AtmosphericBadge } from '@digitalcanopy/ui';
import { canopyTokens } from '../../theme/tokens';

export type StatusPillTone = 'telemetry' | 'success' | 'warning' | 'error' | 'neutral' | 'muted' | 'sunshade';

export interface StatusPillProps {
  label: string;
  tone?: StatusPillTone;
  size?: 'sm' | 'md';
  statusDot?: boolean;
  pulse?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

const TONE_TO_BADGE_VARIANT = {
  telemetry: 'telemetry',
  success: 'success',
  warning: 'warning',
  error: 'error',
  neutral: 'neutral',
  muted: 'neutral',
  sunshade: 'core',
} as const;

function channel(hex: string, start: number): number {
  const value = parseInt(hex.slice(start, start + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hexColor: string): number {
  const hex = hexColor.replace('#', '').slice(0, 6);
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 2) + 0.0722 * channel(hex, 4);
}

/** WCAG contrast ratio for opaque hexadecimal foreground/background pairs. */
export function contrastRatio(foreground: string, background: string): number {
  const light = Math.max(luminance(foreground), luminance(background));
  const dark = Math.min(luminance(foreground), luminance(background));
  return (light + 0.05) / (dark + 0.05);
}

/** Shared status-pill adapter over Canopy's AtmosphericBadge primitive. */
export function StatusPill({
  label,
  tone = 'telemetry',
  size = 'sm',
  statusDot = true,
  pulse = false,
  testID,
  style,
  textStyle,
}: StatusPillProps) {
  return (
    <AtmosphericBadge
      label={label}
      variant={TONE_TO_BADGE_VARIANT[tone]}
      size={size}
      statusDot={statusDot}
      pulse={pulse}
      testID={testID}
      style={[styles.pill, style]}
      textStyle={[styles.text, textStyle]}
    />
  );
}

export function ledgerStatusTone(status: string, syncStatus?: string): StatusPillTone {
  if (syncStatus === 'pending_sync' || status === 'pending') return 'warning';
  if (status === 'verified') return 'success';
  if (status === 'denied' || status === 'archived') return 'muted';
  if (status === 'awaiting_verification') return 'telemetry';
  return 'neutral';
}

export function ledgerStatusLabel(status: string, syncStatus?: string): string {
  if (syncStatus === 'pending_sync' || status === 'pending') return 'SYNCING';
  if (status === 'verified') return 'VERIFIED';
  if (status === 'denied' || status === 'archived') return 'ARCHIVED';
  if (status === 'awaiting_verification') return 'ACTIVE GHOST';
  return status.replace(/_/g, ' ').toUpperCase();
}

const styles = StyleSheet.create({
  pill: {
    borderRadius: 999,
  },
  text: {
    fontFamily: canopyTokens.fonts.mono,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
});

export default StatusPill;
