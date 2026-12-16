export type ImageTransformPreset = 'thumbnail' | 'card' | 'detail';

export interface ImageTransformOptions {
  width: number;
  quality: number;
  fit?: 'scale-down' | 'contain' | 'cover' | 'crop' | 'pad';
  format?: 'auto' | 'webp' | 'avif' | 'jpeg';
}

export const IMAGE_TRANSFORM_PRESETS: Record<ImageTransformPreset, Required<ImageTransformOptions>> = {
  thumbnail: { width: 320, quality: 75, fit: 'scale-down', format: 'auto' },
  card: { width: 640, quality: 80, fit: 'scale-down', format: 'auto' },
  detail: { width: 1280, quality: 85, fit: 'scale-down', format: 'auto' },
};

const LOCAL_URI_PREFIXES = ['file://', 'content://', 'data:', 'blob:'];

export interface ImageTransformConfig {
  baseUrl?: string;
  enabled?: boolean;
}

export function buildCloudflareImageTransformUrl(
  sourceUrlOrKey: string,
  presetOrOptions: ImageTransformPreset | ImageTransformOptions = 'card',
  config: ImageTransformConfig = {}
): string {
  const trimmed = sourceUrlOrKey.trim();
  if (!trimmed) return '';

  if (LOCAL_URI_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return trimmed;
  }

  const baseUrl = (config.baseUrl ?? process.env.EXPO_PUBLIC_R2_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  let resolvedUrl = trimmed;

  if (!/^https?:\/\//i.test(trimmed)) {
    if (!baseUrl) {
      return trimmed;
    }
    resolvedUrl = `${baseUrl}/${trimmed.replace(/^\/+/, '')}`;
  }

  const enabled = config.enabled ?? process.env.EXPO_PUBLIC_IMAGE_TRANSFORM_ENABLED !== 'false';
  if (!enabled || resolvedUrl.includes('/cdn-cgi/image/')) {
    return resolvedUrl;
  }

  const opts =
    typeof presetOrOptions === 'string'
      ? IMAGE_TRANSFORM_PRESETS[presetOrOptions]
      : {
          width: presetOrOptions.width,
          quality: presetOrOptions.quality,
          fit: presetOrOptions.fit ?? 'scale-down',
          format: presetOrOptions.format ?? 'auto',
        };

  try {
    const parsed = new URL(resolvedUrl);
    const directives = `width=${opts.width},quality=${opts.quality},format=${opts.format},fit=${opts.fit}`;
    const cleanPath = parsed.pathname.replace(/^\/+/, '');
    return `${parsed.origin}/cdn-cgi/image/${directives}/${cleanPath}${parsed.search}`;
  } catch {
    return resolvedUrl;
  }
}

export function getTransformedImageUrl(
  sourceUrlOrKey: string | null | undefined,
  presetOrOptions: ImageTransformPreset | ImageTransformOptions = 'thumbnail',
  config: ImageTransformConfig = {}
): string | null {
  if (!sourceUrlOrKey || !sourceUrlOrKey.trim()) return null;
  const transformed = buildCloudflareImageTransformUrl(sourceUrlOrKey, presetOrOptions, config);
  return transformed || null;
}
