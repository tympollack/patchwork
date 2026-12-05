import React from 'react';
import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { PrimaryButton, type PrimaryButtonProps } from '@digitalcanopy/ui';
import { canopyTokens } from '../../theme/tokens';

export type HudButtonTone = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface HudButtonProps extends PrimaryButtonProps {
  tone?: HudButtonTone;
}

const TONES: Record<HudButtonTone, { container: ViewStyle; text: TextStyle }> = {
  primary: {
    container: {
      backgroundColor: canopyTokens.colors.primaryCyan,
      borderColor: canopyTokens.colors.telemetryCyanSoft,
    },
    text: { color: canopyTokens.colors.terminalCanvas },
  },
  secondary: {
    container: {
      backgroundColor: 'rgba(204, 85, 0, 0.10)',
      borderColor: canopyTokens.colors.burntOrange,
    },
    text: { color: canopyTokens.colors.sunshadeOrangeSoft },
  },
  danger: {
    container: {
      backgroundColor: 'rgba(239, 68, 68, 0.10)',
      borderColor: canopyTokens.colors.errorRed,
    },
    text: { color: canopyTokens.colors.errorRedSoft },
  },
  ghost: {
    container: {
      backgroundColor: 'rgba(17, 24, 39, 0.72)',
      borderColor: canopyTokens.colors.blueprintGrid,
    },
    text: { color: canopyTokens.colors.blueprintText },
  },
};

/**
 * PatchWork action button adapter over Canopy's PrimaryButton primitive.
 * Cyan remains the high-contrast telemetry action color; burnt orange is used
 * for secondary SunShade accents without sacrificing WCAG foreground contrast.
 */
export function HudButton({
  tone = 'primary',
  size = 'md',
  style,
  textStyle,
  ...rest
}: HudButtonProps) {
  const toneStyle = TONES[tone];
  return (
    <PrimaryButton
      variant="glass"
      size={size}
      style={[
        styles.base,
        size === 'sm' ? styles.small : styles.regular,
        toneStyle.container,
        style as StyleProp<ViewStyle>,
      ]}
      textStyle={[styles.text, toneStyle.text, textStyle]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: 4,
    justifyContent: 'center',
  },
  regular: {
    minHeight: canopyTokens.layout.minTapTarget,
  },
  small: {
    minHeight: 36,
  },
  text: {
    fontFamily: canopyTokens.fonts.mono,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
});

export default HudButton;
