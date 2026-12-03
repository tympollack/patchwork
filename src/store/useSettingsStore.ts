import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export interface AppSettings {
  /** Base URL for the PatchWork backend API.
   *  Uses EXPO_PUBLIC_WORKER_URL when configured; deployed web PWAs default to
   *  their same-origin Cloudflare Pages /api proxy, while native/dev clients use
   *  the upload Worker directly. Must use HTTPS (or localhost in dev). */
  apiBase: string;
  hapticsEnabled: boolean;
  seedOnLaunch: boolean;
  mapDefaultLat: number;
  mapDefaultLng: number;
  cameraQuality: number; // 0.0 – 1.0
  h3PrivacyMask: boolean; // Uber H3 Resolution-10 crowd density privacy masking
}

interface SettingsStore extends AppSettings {
  set: (partial: Partial<AppSettings>) => void;
  reset: () => void;
}

function getDefaultApiBase(): string {
  if (process.env.EXPO_PUBLIC_WORKER_URL) return process.env.EXPO_PUBLIC_WORKER_URL;

  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    const hostname = window.location.hostname;
    const isLocalDevHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0';
    if (!isLocalDevHost) {
      return window.location.origin;
    }
  }

  return 'https://patchwork-upload-processor.sunshade.workers.dev';
}

const DEFAULTS: AppSettings = {
  apiBase: getDefaultApiBase(),
  hapticsEnabled: true,
  seedOnLaunch: false,
  mapDefaultLat: 39.0501,
  mapDefaultLng: -84.1915,
  cameraQuality: 1.0,
  h3PrivacyMask: true,   // Enabled by default for surveyor and reporter anonymity
};

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      set: (partial) => set((s) => ({ ...s, ...partial })),
      reset: () => set({ ...DEFAULTS }),
    }),
    {
      name: 'patchwork-settings', // AsyncStorage key
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
