import {
  buildCloudflareImageTransformUrl,
  getTransformedImageUrl,
} from '../src/utils/imageTransform';

describe('PTW-10: Cloudflare Edge Image Transformations', () => {
  it('builds /cdn-cgi/image/ URLs for R2 keys when public base URL is configured', () => {
    const thumb = buildCloudflareImageTransformUrl('ports/prod/abc.jpg', 'thumbnail', {
      baseUrl: 'https://ports.patchwork.sunshade.icu/',
      enabled: true,
    });
    expect(thumb).toBe(
      'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=320,quality=75,format=auto,fit=scale-down/ports/prod/abc.jpg'
    );

    const detail = buildCloudflareImageTransformUrl('https://ports.patchwork.sunshade.icu/ports/prod/abc.jpg', 'detail', {
      enabled: true,
    });
    expect(detail).toBe(
      'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=1280,quality=85,format=auto,fit=scale-down/ports/prod/abc.jpg'
    );
  });

  it('preserves local URIs and already-transformed URLs without double-wrapping', () => {
    expect(buildCloudflareImageTransformUrl('file:///tmp/photo.jpg', 'thumbnail')).toBe('file:///tmp/photo.jpg');
    expect(buildCloudflareImageTransformUrl('data:image/jpeg;base64,abc', 'card')).toBe('data:image/jpeg;base64,abc');

    const alreadyWrapped =
      'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=320,quality=75,format=auto,fit=scale-down/ports/prod/abc.jpg';
    expect(buildCloudflareImageTransformUrl(alreadyWrapped, 'detail', { enabled: true })).toBe(alreadyWrapped);
  });

  it('falls back to raw URL when transforms are disabled and returns null for empty input', () => {
    expect(
      buildCloudflareImageTransformUrl('ports/prod/abc.jpg', 'card', {
        baseUrl: 'https://ports.patchwork.sunshade.icu',
        enabled: false,
      })
    ).toBe('https://ports.patchwork.sunshade.icu/ports/prod/abc.jpg');

    expect(getTransformedImageUrl(null, 'thumbnail')).toBeNull();
    expect(getTransformedImageUrl('   ', 'thumbnail')).toBeNull();
  });
});
