import React from 'react';
import renderer from 'react-test-renderer';
import { Platform } from 'react-native';
import type { MapBounds } from '../src/components/OSMMap';
import type { MaintenanceTask } from '../src/types/tasks';

let capturedOnBoundsChange: ((bounds: MapBounds) => void) | undefined;
let capturedOnMapReady: ((center: { lat: number; lng: number }) => void) | undefined;

jest.mock('../src/components/OSMMap', () => {
  const { View } = require('react-native');
  return function MockOSMMap(props: {
    onBoundsChange?: (bounds: MapBounds) => void;
    onMapReady?: (center: { lat: number; lng: number }) => void;
  }) {
    capturedOnBoundsChange = props.onBoundsChange;
    capturedOnMapReady = props.onMapReady;
    return <View testID="mock-osm-map" />;
  };
});

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, Feather: () => null }), {
  virtual: true,
});

jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
  getCurrentPositionAsync: jest.fn().mockResolvedValue({
    coords: { latitude: 35.77, longitude: -78.67, heading: 0 },
  }),
}));

jest.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  impactAsync: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../src/store/useNodeStore', () => ({
  useNodeStore: (selector: (s: { nodes: unknown[]; addQuickReport: jest.Mock }) => unknown) =>
    selector({ nodes: [], addQuickReport: jest.fn() }),
  useNodeSubscription: jest.fn(),
}));

jest.mock('../src/store/useSettingsStore', () => ({
  useSettingsStore: () => ({
    hapticsEnabled: false,
    seedOnLaunch: false,
    mapDefaultLat: 35.77,
    mapDefaultLng: -78.67,
    h3PrivacyMask: true,
    set: jest.fn(),
  }),
}));

jest.mock('../src/utils/seedDatabase', () => ({
  seedDatabase: jest.fn(),
}));

const mockClaimTask = jest.fn();
jest.mock('../apps/web/src/actions/claimMaintenanceTask', () => ({
  claimMaintenanceTask: (id: string) => mockClaimTask(id),
}));

import MapScreen from '../src/components/MapScreen';

interface TestNode {
  props?: Record<string, unknown>;
  children?: Array<string | TestNode>;
}

interface TestTree {
  root: {
    find: (predicate: (node: TestNode) => boolean) => TestNode;
  };
  unmount: () => void;
}

const SAMPLE_TASK: MaintenanceTask = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  node_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  task_type: 'BUFFER_INSPECT',
  urgency: 'HIGH',
  status: 'open',
  claimed_by: null,
  created_at: '2027-01-02T00:00:00Z',
  latitude: 35.775,
  longitude: -78.675,
  h3_index: '8a2a1072b59ffff',
  decay_state: 'yellow',
  distance_meters: 310,
};

describe('MapScreen task drawer integration', () => {
  const originalOS = Platform.OS;
  const originalFetch = globalThis.fetch;
  const originalLocation = window.location;

  beforeEach(() => {
    Platform.OS = 'web';
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { search: '' },
    });
    capturedOnBoundsChange = undefined;
    capturedOnMapReady = undefined;
    mockClaimTask.mockReset();
    mockClaimTask.mockResolvedValue({
      success: true,
      task: {
        ...SAMPLE_TASK,
        status: 'claimed',
        claimed_by: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      },
    });
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ tasks: [SAMPLE_TASK] }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    Platform.OS = originalOS;
    globalThis.fetch = originalFetch;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    jest.restoreAllMocks();
  });

  it('opens NodeTaskDrawer from the map, queries using viewport bounds, and routes claimed task to Camera', async () => {
    const navigate = jest.fn();
    let tree!: TestTree;

    await renderer.act(async () => {
      tree = renderer.create(<MapScreen navigation={{ navigate }} />) as unknown as TestTree;
    });

    const viewportBounds: MapBounds = {
      west: -78.75,
      south: 35.72,
      east: -78.6,
      north: 35.82,
    };

    await renderer.act(async () => {
      capturedOnMapReady?.({ lat: 35.77, lng: -78.675 });
      capturedOnBoundsChange?.(viewportBounds);
    });

    const drawerBefore = tree.root.find((n) => n.props?.['data-testid'] === 'node-task-drawer');
    expect((drawerBefore.props?.style as Record<string, unknown>).transform).toBe('translateX(100%)');

    const openBtn = tree.root.find((n) => n.props?.testID === 'open-task-drawer-btn');
    await renderer.act(async () => {
      (openBtn.props?.onPress as () => void)();
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/tasks?bbox=-78.75%2C35.72%2C-78.6%2C35.82',
      expect.objectContaining({ method: 'GET' })
    );

    const drawerAfter = tree.root.find((n) => n.props?.['data-testid'] === 'node-task-drawer');
    expect((drawerAfter.props?.style as Record<string, unknown>).transform).toBe('translateX(0)');

    const claimBtn = tree.root.find(
      (n) => n.props?.['data-testid'] === `claim-task-btn-${SAMPLE_TASK.id}`
    );
    await renderer.act(async () => {
      await (claimBtn.props?.onClick as () => Promise<void>)();
    });

    expect(mockClaimTask).toHaveBeenCalledWith(SAMPLE_TASK.id);

    const cameraBtn = tree.root.find((n) => n.props?.['data-testid'] === 'active-claim-open-camera');
    await renderer.act(async () => {
      (cameraBtn.props?.onClick as () => void)();
    });

    expect(navigate).toHaveBeenCalledWith('Camera', {
      node_id: SAMPLE_TASK.node_id,
      task_id: SAMPLE_TASK.id,
    });

    await renderer.act(async () => {
      tree.unmount();
    });
  });
});
