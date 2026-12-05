import React from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { GlassCard, type GlassCardProps } from '@digitalcanopy/ui';
import { canopyTokens } from '../../theme/tokens';

export interface HudCardProps extends GlassCardProps {
  accent?: 'cyan' | 'sunshade' | 'neutral';
}

const ACCENT_COLORS = {
  cyan: 'rgba(6, 182, 212, 0.48)',
  sunshade: 'rgba(204, 85, 0, 0.52)',
  neutral: 'rgba(255, 255, 255, 0.12)',
} as const;

/**
 * PatchWork HUD surface backed by the shared Canopy GlassCard primitive.
 * The override keeps PatchWork's crisp terminal geometry while retaining the
 * canonical charcoal glassmorphism surface from @digitalcanopy/ui.
 */
export function HudCard({
  accent = 'cyan',
  variant = 'subtle',
  padding = 'none',
  style,
  children,
  ...rest
}: HudCardProps) {
  return (
    <GlassCard
      variant={variant}
      padding={padding}
      style={[styles.base, { borderColor: ACCENT_COLORS[accent] }, style as StyleProp<ViewStyle>]}
      {...rest}
    >
      {children}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: canopyTokens.colors.terminalSurfaceGlass,
    borderRadius: 0,
  },
});

export default HudCard;
