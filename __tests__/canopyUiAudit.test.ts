import { spawnSync } from 'child_process';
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

describe('STORY-PW-CANOPY-UI-AND-AUDIT: review fixes', () => {
  it('registers the patchwork:// scheme used by deep linking', () => {
    expect(JSON.parse(read('app.json')).expo.scheme).toBe('patchwork');
    expect(read('src/navigation/RootNavigator.tsx')).toContain("'patchwork://'");
  });

  it('gives the web Ledger filter ModalShell a fixed overlay and bounded scroll body', () => {
    const ledger = read('src/components/LedgerScreen.tsx');
    const html = read('public/index.html');
    for (const cls of ['pw-modal-backdrop', 'pw-modal-dialog', 'pw-modal-header', 'pw-modal-body', 'pw-modal-footer']) {
      expect(ledger).toContain(`"${cls}"`);
      expect(html).toContain(`.${cls} {`);
    }
    expect(html).toMatch(/\.pw-modal-backdrop \{[^}]*position: fixed;/);
    expect(html).toMatch(/\.pw-modal-dialog \{[^}]*max-height: 85dvh;/);
    expect(html).toMatch(/\.pw-modal-body \{[^}]*overflow-y: auto;/);
  });

  it('passes a stable close callback to ModalShell so filter toggles keep focus', () => {
    const ledger = read('src/components/LedgerScreen.tsx');
    expect(ledger).toContain('const closeFilterModal = useCallback(');
    expect(ledger).toContain('onClose={closeFilterModal}');
  });

  it('rejects malformed URL paths without crashing the PWA preview server', () => {
    const script = `
      import http from 'node:http';
      import { createDistServer } from './scripts/serve-dist.mjs';
      const server = createDistServer().listen(0, '127.0.0.1', async () => {
        const { port } = server.address();
        const get = (p) => new Promise((resolve, reject) => {
          http.get({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
        });
        const statuses = [await get('/%E0%A4%A'), await get('/%'), await get('/%00'), await get('/manifest.json.missing')];
        console.log(JSON.stringify(statuses));
        server.close();
      });
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 10000,
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual([403, 403, 403, 404]);
  });
});

describe('TASK-PW-ADOPT-UI-060: @digitalcanopy/ui 0.7.1 adoption & scoped scrollbars', () => {
  it('upgrades @digitalcanopy/ui to ^0.7.1 and wires tailwind.preset in apps/web', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.dependencies['@digitalcanopy/ui']).toMatch(/^\^0\.7\./);
    expect(read('apps/web/tailwind.config.ts')).toContain("require('@digitalcanopy/ui/tailwind.preset')");
  });

  it('scopes scrollbar rules to .pw-modal-body without global ::-webkit-scrollbar overrides', () => {
    const html = read('public/index.html');
    expect(html).toContain('.pw-modal-body::-webkit-scrollbar');
    expect(html).toContain('--dc-scrollbar-thumb');
    expect(html).not.toMatch(/^\s*::-webkit-scrollbar\b/m);
    expect(html).not.toMatch(/\*\s*::-webkit-scrollbar\b/);
  });

  it('gives ExportDossierModal full web modal shell classes and a stable close callback', () => {
    const modal = read('src/components/ledger/ExportDossierModal.tsx');
    const ledger = read('src/components/LedgerScreen.tsx');
    for (const cls of ['pw-modal-backdrop', 'pw-modal-dialog', 'pw-modal-header', 'pw-modal-body', 'pw-modal-footer']) {
      expect(modal).toContain(`"${cls}"`);
    }
    expect(ledger).toContain('const closeExportModal = useCallback(');
    expect(ledger).toContain('onClose={closeExportModal}');
  });
});
