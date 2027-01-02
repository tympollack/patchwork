import React from 'react';
import renderer from 'react-test-renderer';
import { NodeTaskDrawer } from '../NodeTaskDrawer';
import type { MaintenanceTask } from '../../../src/types/tasks';

const mockClaim = jest.fn();
jest.mock('../../../apps/web/src/actions/claimMaintenanceTask', () => ({
  claimMaintenanceTask: (id: string) => mockClaim(id),
}));

const SAMPLE_TASK: MaintenanceTask = {
  id: '11111111-1111-4111-8111-111111111111',
  node_id: '22222222-2222-4222-8222-222222222222',
  task_type: 'AUDIT_VERIFY',
  urgency: 'CRITICAL',
  status: 'open',
  claimed_by: null,
  created_at: '2027-01-02T00:00:00Z',
  latitude: 35.78123,
  longitude: -78.64234,
  h3_index: '8a2a1072b59ffff',
  decay_state: 'red',
  distance_meters: 240,
};

interface TestNode {
  props?: Record<string, unknown>;
  children: Array<string | TestNode>;
}

function findByTestId(root: { find: (predicate: (node: TestNode) => boolean) => TestNode }, testId: string): TestNode {
  return root.find((node) => node.props?.['data-testid'] === testId);
}

describe('NodeTaskDrawer', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockClaim.mockReset();
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ tasks: [SAMPLE_TASK] }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('fetches bbox tasks, renders Tech-Blueprint card, claims task, and shows camera banner', async () => {
    const onOpenCamera = jest.fn();
    const onTaskClaimed = jest.fn();

    mockClaim.mockResolvedValue({
      success: true,
      task: { ...SAMPLE_TASK, status: 'claimed', claimed_by: '33333333-3333-4333-8333-333333333333' },
    });

    let tree!: { root: { find: (predicate: (node: TestNode) => boolean) => TestNode }; unmount: () => void };
    await renderer.act(async () => {
      tree = renderer.create(
        <NodeTaskDrawer
          isOpen={true}
          onClose={jest.fn()}
          bbox="-78.7,35.7,-78.6,35.8"
          onOpenCamera={onOpenCamera}
          onTaskClaimed={onTaskClaimed}
        />
      ) as unknown as typeof tree;
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/tasks?bbox=-78.7%2C35.7%2C-78.6%2C35.8',
      expect.objectContaining({ method: 'GET' })
    );

    const drawer = findByTestId(tree.root, 'node-task-drawer');
    const drawerStyle = drawer.props?.style as Record<string, unknown>;
    expect(drawerStyle.backgroundColor).toBe('#0B132B');
    expect(drawerStyle.borderRadius).toBe(0);
    expect(drawerStyle.position).toBe('fixed');
    expect(drawerStyle.transform).toBe('translateX(0)');

    expect(findByTestId(tree.root, 'task-card-distance').children.join('')).toBe('240 m');
    expect(findByTestId(tree.root, 'task-card-decay-badge').children.join('')).toContain('RED');
    expect(findByTestId(tree.root, 'task-card-category').children.join('')).toBe('Audit Verify');

    const claimBtn = findByTestId(tree.root, `claim-task-btn-${SAMPLE_TASK.id}`);
    await renderer.act(async () => {
      await (claimBtn.props?.onClick as () => Promise<void>)();
    });

    expect(mockClaim).toHaveBeenCalledWith(SAMPLE_TASK.id);
    expect(onTaskClaimed).toHaveBeenCalledWith(expect.objectContaining({ status: 'claimed' }));
    expect(findByTestId(tree.root, 'task-card-status').children.join('')).toBe('claimed');

    const openCameraBtn = findByTestId(tree.root, 'active-claim-open-camera');
    await renderer.act(async () => {
      (openCameraBtn.props?.onClick as () => void)();
    });
    expect(onOpenCamera).toHaveBeenCalledWith(expect.objectContaining({ id: SAMPLE_TASK.id }));

    await renderer.act(async () => {
      tree.unmount();
    });
  });

  it('renders empty state when API returns zero tasks', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ tasks: [] }),
    }) as unknown as typeof fetch;

    let tree!: { root: { find: (predicate: (node: TestNode) => boolean) => TestNode }; unmount: () => void };
    await renderer.act(async () => {
      tree = renderer.create(
        <NodeTaskDrawer isOpen={true} onClose={jest.fn()} bbox="-78.7,35.7,-78.6,35.8" />
      ) as unknown as typeof tree;
    });

    const empty = findByTestId(tree.root, 'task-drawer-empty');
    expect(empty).toBeTruthy();

    await renderer.act(async () => {
      tree.unmount();
    });
  });
});
