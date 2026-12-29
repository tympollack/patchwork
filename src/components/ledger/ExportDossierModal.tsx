import React, { useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ModalShell } from '@digitalcanopy/ui';
import HudButton from '../ui/HudButton';
import { canopyTokens } from '../../theme/tokens';
import type { RawReporterNode } from '../../lib/geo/h3Privacy';
import {
  buildVerifiedDossierRecords,
  computeDossierSummary,
  exportDossierToCsv,
  exportDossierToJson,
} from '../../lib/export/civicDossierExport';

export interface ExportDossierModalProps {
  isOpen: boolean;
  onClose: () => void;
  nodes: RawReporterNode[];
}

function triggerWebDownload(filename: string, content: string, mimeType: string): boolean {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || typeof Blob === 'undefined') {
    return false;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return true;
}

export default function ExportDossierModal({ isOpen, onClose, nodes }: ExportDossierModalProps) {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const records = useMemo(() => buildVerifiedDossierRecords(nodes), [nodes]);
  const summary = useMemo(() => computeDossierSummary(records), [records]);

  const handleExport = async (format: 'csv' | 'json') => {
    const content = format === 'csv' ? exportDossierToCsv(nodes) : exportDossierToJson(nodes);
    const filename = `patchwork-dossier.${format}`;
    const mime = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8';

    if (triggerWebDownload(filename, content, mime)) {
      setStatusMessage(`Downloaded ${filename}`);
    } else {
      await Clipboard.setStringAsync(content).catch(() => {});
      setStatusMessage(`Copied ${format.toUpperCase()} dossier to clipboard`);
    }
    setTimeout(() => setStatusMessage(null), 2500);
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="MUNICIPAL DOSSIER EXPORT"
      subtitle="VERIFIED NODES ONLY // PII STRIPPED"
      testID="export-dossier-modal"
      backdropClassName="pw-modal-backdrop"
      className="pw-modal-dialog"
      headerClassName="pw-modal-header"
      bodyClassName="pw-modal-body"
      footerClassName="pw-modal-footer"
      footer={
        <HudButton label="CLOSE" tone="ghost" onPress={onClose} style={styles.fullWidth} />
      }
    >
      <View style={styles.body}>
        <View style={styles.statsGrid}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{summary.totalVerified}</Text>
            <Text style={styles.statLabel}>VERIFIED</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{summary.maxDaysUnresolved}d</Text>
            <Text style={styles.statLabel}>MAX AGE</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{summary.uniqueH3Cells}</Text>
            <Text style={styles.statLabel}>H3 CELLS</Text>
          </View>
        </View>

        <Text style={styles.note}>
          Reporter IDs, device identifiers, and raw sub-10m GPS trails are automatically stripped.
          Only verified nodes with SHA-256 attestations are included.
        </Text>

        {statusMessage ? <Text style={styles.status}>{statusMessage}</Text> : null}

        <View style={styles.actions}>
          <HudButton
            testID="export-dossier-csv-btn"
            label="DOWNLOAD .CSV"
            tone="primary"
            disabled={records.length === 0}
            onPress={() => handleExport('csv')}
            style={styles.actionBtn}
          />
          <HudButton
            testID="export-dossier-json-btn"
            label="DOWNLOAD .JSON"
            tone="secondary"
            disabled={records.length === 0}
            onPress={() => handleExport('json')}
            style={styles.actionBtn}
          />
        </View>
      </View>
    </ModalShell>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  statsGrid: { flexDirection: 'row', gap: 8 },
  statCard: {
    flex: 1,
    backgroundColor: canopyTokens.colors.terminalCanvas,
    borderWidth: 1,
    borderColor: 'rgba(100, 149, 237, 0.35)',
    padding: 12,
    alignItems: 'center',
  },
  statValue: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 20,
    fontWeight: '700',
    color: canopyTokens.colors.telemetryCyan,
  },
  statLabel: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 9,
    color: canopyTokens.colors.blueprintText,
    letterSpacing: 1,
    marginTop: 2,
  },
  note: {
    fontFamily: canopyTokens.fonts.sans,
    fontSize: 12,
    color: canopyTokens.colors.blueprintText,
    lineHeight: 17,
  },
  status: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 11,
    color: canopyTokens.colors.verifiedEmeraldSoft,
    textAlign: 'center',
  },
  actions: { flexDirection: 'row', gap: 8 },
  actionBtn: { flex: 1 },
  fullWidth: { width: '100%' },
});
