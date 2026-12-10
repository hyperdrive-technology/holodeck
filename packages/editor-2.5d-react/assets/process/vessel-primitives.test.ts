/**
 * Pure parts of the round-2 vessel primitives that pipes and valves share
 * (flange rings). The React wrappers are thin; their pixels are reviewed
 * through vessels-render.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { buildPipeGeometry } from './pipe-geometry';
import { buildValveBodyGeometry, VALVE_BODY_LEN, VALVE_FLANGE_R } from './valve-geometry';

describe('flange ring shared by pipes and valves', () => {
  it('pipe end flanges and valve flanges sit at the run ends, wider than the run', () => {
    const pipe = buildPipeGeometry({ length: 2, ends: { from: 'flange', to: 'flange' } });
    pipe.computeBoundingBox();
    expect(pipe.boundingBox!.max.y).toBeGreaterThan(1);
    const valve = buildValveBodyGeometry();
    valve.computeBoundingBox();
    // Flanges are on the barrel's X axis at +-VALVE_BODY_LEN / 2.
    expect(valve.boundingBox!.max.x).toBeGreaterThanOrEqual(VALVE_BODY_LEN / 2);
    expect(valve.boundingBox!.min.x).toBeLessThanOrEqual(-VALVE_BODY_LEN / 2);
    expect(valve.boundingBox!.max.z).toBeCloseTo(VALVE_FLANGE_R, 3);
    pipe.dispose();
    valve.dispose();
  });
});
