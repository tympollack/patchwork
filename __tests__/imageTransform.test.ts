import {
  buildCloudflareImageTransformUrl,
  getTransformedImageUrl,
} from '../src/utils/imageTransform';
import { mergeRemoteNodeMedia, preserveExistingMedia, type NodeMediaFields } from '../src/utils/nodeMedia';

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

  it('merges and preserves remote image metadata onto local store nodes by node_id', () => {
    const local: Array<NodeMediaFields & { status: string }> = [
      { id: 'n-1', lat: 39.05, long: -84.19, status: 'awaiting_verification' },
      { id: 'n-2', lat: 39.06, long: -84.2, status: 'pending' },
    ];
    const merged = mergeRemoteNodeMedia(local, [
      {
        node_id: 'n-1',
        image_key: 'ports/prod/n-1.jpg',
        image_url: 'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=1280,quality=85,format=auto,fit=scale-down/ports/prod/n-1.jpg',
        thumbnail_url: 'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=320,quality=75,format=auto,fit=scale-down/ports/prod/n-1.jpg',
      },
    ]);

    expect(merged[0].thumbnailUrl).toContain('/cdn-cgi/image/width=320');
    expect(merged[1].thumbnailUrl).toBeUndefined();

    const preserved = preserveExistingMedia(
      [{ id: 'n-1', lat: 39.05, long: -84.19, status: 'awaiting_verification' }],
      merged
    );
    expect(preserved[0].imageKey).toBe('ports/prod/n-1.jpg');
    expect(preserved[0].thumbnailUrl).toContain('/cdn-cgi/image/width=320');
  });
});
