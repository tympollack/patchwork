/**
 * Shared PatchWork/SunShade terminal design tokens.
 *
 * These constants are the local high-contrast terminal adaptation of the
 * @digitalcanopy/ui token system: charcoal glass surfaces, burnt-orange
 * SunShade accents, and cyan telemetry foregrounds.
 */
export const canopyTokens = {
  colors: {
    // SunShade canonical tokens
    burntOrange: '#CC5500',
    charcoal: '#1A1A1A',
    offWhite: '#F9F9F9',

    // PatchWork terminal adaptation (SPEC-884)
    terminalCanvas: '#0B0F14',
    terminalSurface: '#111827',
    terminalSurfaceGlass: 'rgba(17, 24, 39, 0.92)',
    primaryCyan: '#06B6D4',
    telemetryCyan: '#00FFFF',
    telemetryCyanSoft: '#67E8F9',
    blueprintNavy: '#0A1128',
    blueprintGrid: '#6495ED',
    blueprintText: '#C8D8F8',
    mutedText: '#A8A29E',
    verifiedEmerald: '#10B981',
    verifiedEmeraldSoft: '#6EE7B7',
    warningAmber: '#F59E0B',
    warningAmberSoft: '#FCD34D',
    errorRed: '#EF4444',
    errorRedSoft: '#FDA4AF',
    sunshadeOrangeSoft: '#FDBA74',
  },
  fonts: {
    mono: 'monospace',
    sans: 'sans-serif',
  },
  layout: {
    minTapTarget: 44,
    auditMinTapTarget: 32,
  },
} as const;

export type CanopyTokens = typeof canopyTokens;
