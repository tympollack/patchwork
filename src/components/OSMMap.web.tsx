import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { OSMMapProps } from './OSMMap';

const VALID_STATUSES = ['pending', 'awaiting_verification', 'verified', 'denied', 'archived'];

interface LeafletBundle {
  css: string;
  js: string;
}

let cachedLeafletBundlePromise: Promise<LeafletBundle> | null = null;

export function resetLeafletBundleCacheForTesting(): void {
  cachedLeafletBundlePromise = null;
}

async function loadBundledLeaflet(): Promise<LeafletBundle> {
  if (!cachedLeafletBundlePromise) {
    cachedLeafletBundlePromise = (async () => {
      const [cssRes, jsRes] = await Promise.all([
        fetch('/vendor/leaflet/leaflet.css'),
        fetch('/vendor/leaflet/leaflet.js'),
      ]);
      if (!cssRes.ok || !jsRes.ok) {
        throw new Error('Offline Leaflet map bundle unavailable');
      }
      const [css, js] = await Promise.all([cssRes.text(), jsRes.text()]);
      if (!css.trim() || !js.trim()) {
        throw new Error('Offline Leaflet map bundle empty');
      }
      return { css, js };
    })().catch((err) => {
      cachedLeafletBundlePromise = null;
      throw err;
    });
  }
  return cachedLeafletBundlePromise;
}

function finiteOrZero(value: number): number {
  return isFinite(value) ? Number(value) : 0;
}

export default function OSMMapWeb({
  initialLat,
  initialLng,
  markers = [],
  hexagons = [],
  h3MaskEnabled = true,
  userLocation,
  focusTarget,
  onMarkerPress,
  onHexagonPress,
  onCenterChange,
  onBoundsChange,
  onMapReady,
  onMapError,
}: OSMMapProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isMapReadyRef = useRef(false);
  const lastLayersPayloadRef = useRef('');
  const lastFocusKeyRef = useRef('');
  const [leafletBundle, setLeafletBundle] = useState<LeafletBundle | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadBundledLeaflet()
      .then((bundle) => {
        if (!cancelled) {
          setLeafletBundle(bundle);
          setLoadFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          isMapReadyRef.current = false;
          setLoadFailed(true);
          onMapError?.('LEAFLET_UNAVAILABLE');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [onMapError]);

  const sanitizedMarkers = useMemo(
    () =>
      markers.map((marker) => ({
        id: String(marker.id).replace(/[^a-zA-Z0-9_-]/g, ''),
        lat: finiteOrZero(marker.lat),
        lng: finiteOrZero(marker.lng),
        status: VALID_STATUSES.includes(marker.status ?? '') ? marker.status : 'pending',
      })),
    [markers]
  );

  const sanitizedHexagons = useMemo(
    () =>
      hexagons.map((hex) => ({
        h3Index: String(hex.h3Index).replace(/[^a-f0-9]/gi, ''),
        count: isFinite(hex.count) ? Number(hex.count) : 0,
        boundary: Array.isArray(hex.boundary)
          ? hex.boundary.map((coord) => [finiteOrZero(coord[0]), finiteOrZero(coord[1])])
          : [],
        center: [finiteOrZero(hex.center[0]), finiteOrZero(hex.center[1])],
        style: {
          color: String(hex.style?.color || '#00FFFF').replace(/[^#a-f0-9]/gi, ''),
          weight: isFinite(hex.style?.weight) ? Number(hex.style.weight) : 1.5,
          opacity: isFinite(hex.style?.opacity) ? Number(hex.style.opacity) : 0.9,
          fillColor: String(hex.style?.fillColor || '#00FFFF').replace(/[^#a-f0-9]/gi, ''),
          fillOpacity: isFinite(hex.style?.fillOpacity) ? Number(hex.style.fillOpacity) : 0.35,
        },
      })),
    [hexagons]
  );

  const postToMap = (message: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(message, '*');
  };

  const pushLayersUpdate = () => {
    postToMap({
      type: 'updateLayers',
      hexagons: sanitizedHexagons,
      markers: sanitizedMarkers,
      maskEnabled: h3MaskEnabled,
    });
  };

  const pushUserLocation = () => {
    if (!userLocation) return;
    postToMap({
      type: 'updateUserLocation',
      lat: finiteOrZero(userLocation.lat),
      lng: finiteOrZero(userLocation.lng),
      heading: isFinite(userLocation.heading) ? Number(userLocation.heading) % 360 : 0,
    });
  };

  const pushFocusTarget = () => {
    if (!focusTarget || focusTarget.key === lastFocusKeyRef.current) return;
    if (!isFinite(focusTarget.lat) || !isFinite(focusTarget.lng)) return;
    lastFocusKeyRef.current = focusTarget.key;
    postToMap({
      type: 'setCenter',
      lat: Number(focusTarget.lat),
      lng: Number(focusTarget.lng),
      zoom: isFinite(focusTarget.zoom ?? NaN) ? Number(focusTarget.zoom) : 15,
    });
  };

  const mapHtml = useMemo(() => {
    if (!leafletBundle) return '';
    const safeCss = leafletBundle.css.replace(/<\/style/gi, '<\\/style');
    const safeJs = leafletBundle.js.replace(/<\/script/gi, '<\\/script');

    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <style>${safeCss}</style>
  <style>
    html, body { margin: 0; padding: 0; height: 100%; width: 100%; background: #0A1128; overflow: hidden; }
    #map { height: 100%; width: 100%; background: #0A1128; }
    .user-marker {
      background: #00FFFF;
      border: 2px solid #6495ED;
      border-radius: 50%;
      width: 14px;
      height: 14px;
      box-shadow: 0 0 8px rgba(0, 255, 255, 0.9);
    }
    .user-direction {
      background: #00FFFF;
      width: 2px;
      height: 12px;
      position: absolute;
      top: -12px;
      left: 50%;
      transform: translateX(-50%);
    }
    .hex-badge {
      color: #00FFFF;
      font-family: monospace;
      font-size: 11px;
      font-weight: bold;
      text-align: center;
      line-height: 20px;
      text-shadow: 0 0 4px #0A1128, 0 0 8px #0A1128;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>${safeJs}</script>
  <script>
    function postToParent(payload) {
      window.parent.postMessage(payload, '*');
    }

    if (typeof L === 'undefined') {
      postToParent({ type: 'mapError', reason: 'leaflet_unavailable' });
    } else {
      const initialLat = ${finiteOrZero(initialLat)};
      const initialLng = ${finiteOrZero(initialLng)};
      const map = L.map('map', { zoomControl: false, attributionControl: false }).setView([initialLat, initialLng], 14);

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);

      setTimeout(() => {
        const tileLayer = document.querySelector('.leaflet-layer');
        if (tileLayer) {
          tileLayer.style.filter = 'invert(100%) hue-rotate(180deg) brightness(88%) contrast(88%) saturate(0.6)';
        }
      }, 100);

      function getMarkerStyle(status) {
        if (status === 'denied') {
          return { radius: 7, fillColor: 'transparent', color: '#FF5555', weight: 2, opacity: 1, fillOpacity: 0 };
        }
        if (status === 'awaiting_verification') {
          return { radius: 7, fillColor: 'transparent', color: '#00FFFF', weight: 2, opacity: 1, fillOpacity: 0 };
        }
        if (status === 'verified' || status === 'synced') {
          return { radius: 7, fillColor: '#00FFFF', color: '#00FFFF', weight: 1, opacity: 1, fillOpacity: 0.9 };
        }
        return { radius: 7, fillColor: 'transparent', color: '#00FFFF', weight: 2, opacity: 0.65, fillOpacity: 0 };
      }

      const activeLayers = [];
      let userMarker = null;

      function clearDataLayers() {
        while (activeLayers.length > 0) {
          map.removeLayer(activeLayers.pop());
        }
      }

      function renderHexagons(hexList) {
        hexList.forEach((hex) => {
          if (!hex.boundary || hex.boundary.length === 0) return;
          const polygon = L.polygon(hex.boundary, hex.style).addTo(map);
          polygon.on('click', () => postToParent({ type: 'hexPress', h3Index: hex.h3Index, count: hex.count }));
          activeLayers.push(polygon);

          const badgeIcon = L.divIcon({
            className: 'h3-hex-badge-container',
            html: '<div class="hex-badge">' + (typeof hex.count === 'number' ? hex.count : '') + '</div>',
            iconSize: [20, 20],
            iconAnchor: [10, 10]
          });
          const badge = L.marker(hex.center, { icon: badgeIcon, interactive: false }).addTo(map);
          activeLayers.push(badge);
        });
      }

      function renderMarkers(markerList) {
        markerList.forEach((marker) => {
          const circle = L.circleMarker([marker.lat, marker.lng], getMarkerStyle(marker.status)).addTo(map);
          circle.on('click', () => postToParent({ type: 'markerPress', id: marker.id }));
          activeLayers.push(circle);
        });
      }

      function updateLayers(hexagons, markers, maskEnabled) {
        clearDataLayers();
        if (maskEnabled) {
          if (hexagons && hexagons.length > 0) renderHexagons(hexagons);
        } else {
          renderMarkers(markers || []);
        }
      }

      function updateUserLocation(lat, lng, heading) {
        if (userMarker) map.removeLayer(userMarker);
        const userIcon = L.divIcon({
          className: 'user-marker-container',
          html: '<div class="user-marker" style="transform: rotate(' + heading + 'deg);"><div class="user-direction"></div></div>',
          iconSize: [14, 26],
          iconAnchor: [7, 13]
        });
        userMarker = L.marker([lat, lng], { icon: userIcon }).addTo(map);
      }

      window.addEventListener('message', (event) => {
        if (event.source !== window.parent || !event.data || typeof event.data !== 'object') return;
        if (event.data.type === 'updateLayers') {
          updateLayers(event.data.hexagons, event.data.markers, event.data.maskEnabled);
        } else if (event.data.type === 'updateUserLocation') {
          updateUserLocation(event.data.lat, event.data.lng, event.data.heading);
        } else if (event.data.type === 'setCenter') {
          map.setView([event.data.lat, event.data.lng], event.data.zoom || 15);
        }
      });

      function getViewportBounds() {
        const b = map.getBounds();
        return {
          west: b.getWest(),
          south: b.getSouth(),
          east: b.getEast(),
          north: b.getNorth()
        };
      }

      map.on('moveend', () => {
        const center = map.getCenter();
        postToParent({ type: 'centerChange', lat: center.lat, lng: center.lng, bounds: getViewportBounds() });
      });

      const center = map.getCenter();
      postToParent({ type: 'mapReady', lat: center.lat, lng: center.lng, bounds: getViewportBounds() });
    }
  </script>
</body>
</html>`;
  }, [initialLat, initialLng, leafletBundle]);

  useEffect(() => {
    isMapReadyRef.current = false;
    lastLayersPayloadRef.current = '';
    lastFocusKeyRef.current = '';
  }, [mapHtml]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      const emitBounds = (bounds: unknown) => {
        if (!onBoundsChange || !bounds || typeof bounds !== 'object') return;
        const b = bounds as Record<string, unknown>;
        if (
          typeof b.west === 'number' &&
          typeof b.south === 'number' &&
          typeof b.east === 'number' &&
          typeof b.north === 'number' &&
          Number.isFinite(b.west) &&
          Number.isFinite(b.south) &&
          Number.isFinite(b.east) &&
          Number.isFinite(b.north)
        ) {
          onBoundsChange({ west: b.west, south: b.south, east: b.east, north: b.north });
        }
      };

      if (data.type === 'mapReady') {
        isMapReadyRef.current = true;
        if (typeof data.lat === 'number' && typeof data.lng === 'number') {
          onMapReady?.({ lat: data.lat, lng: data.lng });
          onCenterChange?.({ lat: data.lat, lng: data.lng });
        }
        emitBounds(data.bounds);
        pushLayersUpdate();
        pushUserLocation();
        pushFocusTarget();
      } else if (data.type === 'mapError') {
        isMapReadyRef.current = false;
        setLoadFailed(true);
        onMapError?.(String(data.reason || 'leaflet_unavailable'));
      } else if (data.type === 'centerChange') {
        if (onCenterChange) onCenterChange({ lat: data.lat, lng: data.lng });
        emitBounds(data.bounds);
      } else if (data.type === 'markerPress' && onMarkerPress) {
        onMarkerPress(String(data.id || ''));
      } else if (data.type === 'hexPress' && onHexagonPress) {
        onHexagonPress(String(data.h3Index || ''));
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  });

  useEffect(() => {
    if (!isMapReadyRef.current) return;
    const payloadKey = `${JSON.stringify(sanitizedHexagons)}|${JSON.stringify(sanitizedMarkers)}|${h3MaskEnabled}`;
    if (payloadKey === lastLayersPayloadRef.current) return;
    lastLayersPayloadRef.current = payloadKey;
    pushLayersUpdate();
  }, [sanitizedHexagons, sanitizedMarkers, h3MaskEnabled]);

  useEffect(() => {
    if (!isMapReadyRef.current) return;
    pushUserLocation();
  }, [userLocation]);

  useEffect(() => {
    if (!isMapReadyRef.current) return;
    pushFocusTarget();
  }, [focusTarget]);

  if (loadFailed) {
    return (
      <View style={[styles.container, styles.offlineContainer]} testID="osm-map-offline">
        <Text style={styles.offlineTitle}>MAP VIEWPORT UNAVAILABLE OFFLINE</Text>
        <Text style={styles.offlineBody}>
          Reconnect once to cache map assets. Manual Pin Drop is disabled until a live map center initializes.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container} testID="osm-map-view">
      {mapHtml ? (
        <iframe
          ref={iframeRef}
          title="PatchWork OpenStreetMap viewport"
          srcDoc={mapHtml}
          sandbox="allow-scripts"
          style={{
            border: 0,
            flex: 1,
            width: '100%',
            height: '100%',
            background: '#0A1128',
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  offlineContainer: {
    backgroundColor: '#0A1128',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 8,
  },
  offlineTitle: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
    color: '#FFAA00',
    letterSpacing: 1.1,
    textAlign: 'center',
  },
  offlineBody: {
    fontFamily: 'monospace',
    fontSize: 11,
    color: '#6495ED',
    textAlign: 'center',
    maxWidth: 320,
    lineHeight: 16,
  },
});
