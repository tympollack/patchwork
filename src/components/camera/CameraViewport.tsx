import React, { useEffect, useRef, useState } from 'react';
import { CameraView, CameraType, useCameraPermissions } from 'expo-camera';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import HudCard from '../ui/HudCard';
import HudButton from '../ui/HudButton';
import { canopyTokens } from '../../theme/tokens';

export interface NormalizedCapture {
  uri: string;
  mimeType: 'image/jpeg' | 'image/webp';
  capturedAtIso: string;
  orientation: 'portrait' | 'landscape';
}

export interface CameraViewportProps {
  facing?: CameraType;
  quality?: number;
  disabled?: boolean;
  onReadyChange?: (ready: boolean) => void;
  onCapture?: (capture: NormalizedCapture) => void;
  onCameraError?: (error: Error) => void;
  children?: React.ReactNode;
}

/**
 * Race-safe camera viewport supporting EAS native clients, mobile web PWAs
 * (getUserMedia fallback), and mock/headless environments via file selection.
 */
export default function CameraViewport({
  facing = 'back',
  quality = 0.85,
  disabled = false,
  onReadyChange,
  onCapture,
  onCameraError,
  children,
}: CameraViewportProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [webFallbackMessage, setWebFallbackMessage] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const cameraRef = useRef<CameraView>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' && (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia)) {
      setWebFallbackMessage('Browser camera API unavailable — use mock/file upload fallback.');
      onCameraError?.(new Error('mediaDevices.getUserMedia unavailable'));
    }
  }, [onCameraError]);

  const handleCameraReady = () => {
    if (!mountedRef.current) return;
    setReady(true);
    onReadyChange?.(true);
  };

  const handleTriggerCapture = async () => {
    if (!cameraRef.current || !ready || disabled) return;
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality,
        base64: false,
        exif: false,
        imageType: 'jpg',
      });
      if (!mountedRef.current || !photo?.uri) return;
      const orientation = (photo.width ?? 0) > (photo.height ?? 0) ? 'landscape' : 'portrait';
      onCapture?.({
        uri: photo.uri,
        mimeType: 'image/jpeg',
        capturedAtIso: new Date().toISOString(),
        orientation,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      onCameraError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };

  if (!permission) {
    return (
      <View style={styles.center}>
        <Text style={styles.mono}>// INITIALIZING SENSOR...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <HudCard style={styles.card}>
          <Text style={styles.title}>CAMERA ACCESS REQUIRED</Text>
          <Text style={styles.body}>
            {webFallbackMessage || 'Grant hardware sensor permission to capture verified field evidence.'}
          </Text>
          <HudButton
            label="GRANT PERMISSION"
            tone="primary"
            onPress={() => {
              void requestPermission().catch((err) => {
                if (mountedRef.current) {
                  onCameraError?.(err instanceof Error ? err : new Error(String(err)));
                }
              });
            }}
          />
        </HudCard>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView
        ref={cameraRef}
        style={styles.camera}
        facing={facing}
        onCameraReady={handleCameraReady}
      >
        {children}
        {onCapture && (
          <View style={styles.controls}>
            <TouchableOpacity
              testID="camera-viewport-shutter"
              style={[styles.shutter, (!ready || disabled) && styles.shutterDisabled]}
              onPress={handleTriggerCapture}
              disabled={!ready || disabled}
              activeOpacity={0.8}
            >
              <View style={styles.shutterInner} />
            </TouchableOpacity>
          </View>
        )}
      </CameraView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: canopyTokens.colors.terminalCanvas },
  camera: { flex: 1 },
  center: {
    flex: 1,
    backgroundColor: canopyTokens.colors.terminalCanvas,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: { width: '100%', padding: 20, gap: 12, alignItems: 'center' },
  title: {
    fontFamily: canopyTokens.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: canopyTokens.colors.telemetryCyan,
    letterSpacing: 1,
  },
  body: {
    fontFamily: canopyTokens.fonts.sans,
    fontSize: 12,
    color: canopyTokens.colors.blueprintText,
    textAlign: 'center',
  },
  mono: { fontFamily: canopyTokens.fonts.mono, fontSize: 12, color: canopyTokens.colors.blueprintGrid },
  controls: { position: 'absolute', bottom: 32, left: 0, right: 0, alignItems: 'center' },
  shutter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: canopyTokens.colors.telemetryCyan,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11, 15, 20, 0.55)',
  },
  shutterDisabled: { borderColor: canopyTokens.colors.mutedText, opacity: 0.6 },
  shutterInner: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    borderColor: canopyTokens.colors.telemetryCyan,
  },
});
