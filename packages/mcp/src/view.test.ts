import { describe, expect, it } from 'vitest';
import { ToolError } from './errors';
import { HOME_VIEW_YAW, viewMeta, viewRequestFromArgs } from './view';

const DEG = Math.PI / 180;

describe('viewRequestFromArgs', () => {
  it('no view params = no request (the tool behaves as before)', () => {
    expect(viewRequestFromArgs({})).toBeUndefined();
  });

  it('azimuth is degrees from the home view, Q-wise: 0 = home, 90 = one Q turn, 180 = behind', () => {
    expect(viewRequestFromArgs({ azimuth: 0 })).toEqual({ yaw: HOME_VIEW_YAW });
    expect(viewRequestFromArgs({ azimuth: 90 })!.yaw).toBeCloseTo(HOME_VIEW_YAW + Math.PI / 2, 12);
    expect(viewRequestFromArgs({ azimuth: -90 })!.yaw).toBeCloseTo(HOME_VIEW_YAW - Math.PI / 2, 12);
    expect(viewRequestFromArgs({ azimuth: 180, view: 'iso' })).toEqual({ mode: 'iso', yaw: HOME_VIEW_YAW + Math.PI });
  });

  it('3d: elevation in degrees, distance in world units', () => {
    const r = viewRequestFromArgs({ view: '3d', elevation: 45, distance: 12 })!;
    expect(r.mode).toBe('3d');
    expect(r.elevation).toBeCloseTo(45 * DEG, 12);
    expect(r.distance).toBe(12);
    expect(r.yaw).toBeUndefined();
  });

  it('a mode alone', () => {
    expect(viewRequestFromArgs({ view: '2d' })).toEqual({ mode: '2d' });
  });

  it('refuses elevation / distance without view 3d, listing both', () => {
    for (const view of [undefined, 'iso', '2d'] as const) {
      let caught: unknown;
      try {
        viewRequestFromArgs({ view, elevation: 30, distance: 5 });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ToolError);
      expect((caught as ToolError).code).toBe('invalid_view');
      expect((caught as ToolError).problems).toEqual([
        expect.stringMatching(/^elevation: only with view "3d"/),
        expect.stringMatching(/^distance: only with view "3d"/),
        'pass view: "3d" to set elevation or distance',
      ]);
    }
  });

  it('viewMeta echoes only the params given', () => {
    expect(viewMeta({})).toEqual({});
    expect(viewMeta({ view: '3d', azimuth: 0 })).toEqual({ view: '3d', azimuth: 0 });
  });
});
