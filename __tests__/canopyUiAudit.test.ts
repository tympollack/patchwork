import fs from 'fs';
import path from 'path';
import { canopyTokens } from '../src/theme/tokens';
import { contrastRatio, ledgerStatusLabel, ledgerStatusTone } from '../src/components/ui/StatusPill';

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

describe('STORY-PW-CANOPY-UI-AND-AUDIT: shared terminal tokens', () => {
  it('centralizes the SPEC-884 canvas, surface, telemetry, and state colors', () => {
    expect(canopyTokens.colors.terminalCanvas).toBe('#0B0F14');
    expect(canopyTokens.colors.terminalSurface).toBe('#111827');
    expect(canopyTokens.colors.primaryCyan).toBe('#06B6D4');
    expect(canopyTokens.colors.verifiedEmerald).toBe('#10B981');
    expect(canopyTokens.colors.warningAmber).toBe('#F59E0B');
    expect(canopyTokens.layout.minTapTarget).toBe(44);
  });

  it('keeps normal-size status typography above WCAG AA contrast on terminal surfaces', () => {
    const surface = canopyTokens.colors.terminalSurface;
    expect(contrastRatio(canopyTokens.colors.primaryCyan, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(canopyTokens.colors.verifiedEmeraldSoft, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(canopyTokens.colors.warningAmberSoft, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(canopyTokens.colors.mutedText, surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('provides canonical ledger status pill labels and tones', () => {
    expect(ledgerStatusLabel('awaiting_verification', 'synced')).toBe('ACTIVE GHOST');
    expect(ledgerStatusLabel('verified', 'synced')).toBe('VERIFIED');
    expect(ledgerStatusLabel('pending', 'pending_sync')).toBe('SYNCING');
    expect(ledgerStatusLabel('denied', 'synced')).toBe('ARCHIVED');
    expect(ledgerStatusTone('awaiting_verification', 'synced')).toBe('telemetry');
    expect(ledgerStatusTone('verified', 'synced')).toBe('success');
    expect(ledgerStatusTone('pending', 'pending_sync')).toBe('warning');
    expect(ledgerStatusTone('denied', 'synced')).toBe('muted');
  });
});

describe('STORY-PW-CANOPY-UI-AND-AUDIT: shell and audit contract', () => {
  it('uses a safe-area-aware bottom tab bar with 44px minimum targets and active indicators', () => {
    const source = read('src/components/navigation/BottomTabBar.tsx');
    expect(source).toContain('useSafeAreaInsets');
    expect(source).toContain('minHeight: 56');
    expect(source).toContain('minWidth: 44');
    expect(source).toContain('activeIndicatorVisible');
    expect(source).toContain('patchwork-bottom-tab-bar');
  });

  it('wires Ledger, Map, Camera, and Settings into deep-linkable navigation', () => {
    const source = read('src/navigation/RootNavigator.tsx');
    expect(source).toContain('linking={patchworkLinking}');
    expect(source).toContain("Ledger: 'ledger'");
    expect(source).toContain("Map: ''");
    expect(source).toContain("Camera: 'camera'");
    expect(source).toContain("Settings: 'settings'");
  });

  it('declares the exact SunShade UI audit command and local PWA server', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['dod:ui']).toBe('sunshade-ui-audit --routes /,/ledger');
    expect(pkg.scripts['serve:pwa']).toBe('node scripts/serve-dist.mjs');
    expect(pkg.scripts['build:web:audit']).toBe('node scripts/build-web.mjs --audit');
    expect(fs.existsSync(path.join(process.cwd(), 'scripts/serve-dist.mjs'))).toBe(true);
    expect(read('.github/workflows/ui-audit.yml')).toContain('npm run dod:ui');
  });

  it('keeps the react-dom portal shim required by cross-platform canopy primitives', () => {
    expect(read('metro.config.js')).toContain('src/shims/react-dom.js');
    expect(read('src/shims/react-dom.js')).toContain('createPortal');
    expect(read('App.tsx')).toContain('EXPO_PUBLIC_UI_AUDIT_BYPASS');
    expect(read('App.tsx')).toContain('window.location.hostname');
  });
});
