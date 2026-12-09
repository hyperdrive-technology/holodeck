import { describe, expect, it } from 'vitest';
import { initialIsoPose } from '../iso/pose';
import { ISO_ELEVATION, MAX_ELEVATION, MIN_ELEVATION } from '../iso/view-mode';
import { MAX_VIEW_DISTANCE, requestHomePose, requestOrbit, requestPoseForMode, sameViewRequest, viewRequestProblems } from './view-request';

const home = initialIsoPose(18);

describe('viewRequestProblems', () => {
  it('accepts undefined, an empty request and every valid field', () => {
    expect(viewRequestProblems(undefined)).toEqual([]);
    expect(viewRequestProblems({})).toEqual([]);
    expect(viewRequestProblems({ mode: '3d', yaw: -7.5, elevation: 0.6, distance: 40 })).toEqual([]);
    expect(viewRequestProblems({ mode: 'iso', yaw: 1 })).toEqual([]);
    expect(viewRequestProblems({ mode: '2d' })).toEqual([]);
    expect(viewRequestProblems({ elevation: MIN_ELEVATION, distance: MAX_VIEW_DISTANCE }, { requireMode3d: false })).toEqual([]);
    expect(viewRequestProblems({ mode: '3d', elevation: MAX_ELEVATION }, { requireMode3d: true })).toEqual([]);
  });

  it('lists every problem at once', () => {
    const problems = viewRequestProblems({ mode: 'top', yaw: 'north', elevation: 2, distance: -1, zoom: 3 });
    expect(problems).toEqual([
      'view.zoom: unknown field',
      'view.mode: must be "iso", "2d" or "3d"',
      'view.yaw: must be a finite number (radians)',
      expect.stringContaining('view.elevation: must be radians in'),
      expect.stringContaining('view.distance: must be a number in (0, 2000]'),
    ]);
  });

  it('refuses non-objects, NaN / Infinity and a too-far distance', () => {
    expect(viewRequestProblems(null)).toEqual(['view: must be an object']);
    expect(viewRequestProblems([1])).toEqual(['view: must be an object']);
    expect(viewRequestProblems('3d')).toEqual(['view: must be an object']);
    expect(viewRequestProblems({ yaw: Number.NaN })).toHaveLength(1);
    expect(viewRequestProblems({ yaw: Number.POSITIVE_INFINITY })).toHaveLength(1);
    expect(viewRequestProblems({ distance: MAX_VIEW_DISTANCE + 1 })).toHaveLength(1);
    expect(viewRequestProblems({ distance: 0 })).toHaveLength(1);
    expect(viewRequestProblems({ elevation: MIN_ELEVATION - 0.01 })).toHaveLength(1);
  });

  it('requireMode3d: elevation and distance only with mode 3d', () => {
    expect(viewRequestProblems({ elevation: 0.5 }, { requireMode3d: true })).toEqual([expect.stringContaining('view.elevation: only for mode "3d"')]);
    expect(viewRequestProblems({ mode: 'iso', distance: 10 }, { requireMode3d: true })).toEqual([expect.stringContaining('view.distance: only for mode "3d"')]);
    expect(viewRequestProblems({ mode: '2d', elevation: 0.5, distance: 10 }, { requireMode3d: true })).toHaveLength(2);
  });
});

describe('request poses', () => {
  it('no request = the home pose and the iso-direction orbit', () => {
    expect(requestHomePose(home, undefined)).toBe(home);
    expect(requestHomePose(home, {})).toBe(home);
    const orbit = requestOrbit(home, undefined);
    expect(orbit.yaw).toBeCloseTo(Math.PI / 4, 12);
    expect(orbit.elevation).toBeCloseTo(ISO_ELEVATION, 12);
  });

  it('yaw turns the iso pose and the orbit; radius and height stay home', () => {
    const pose = requestHomePose(home, { yaw: 2 });
    expect(pose).toEqual({ ...home, yaw: 2 });
    expect(requestOrbit(home, { yaw: 2 }).yaw).toBe(2);
  });

  it('2D is the top-down view of the requested iso direction (yaw + pi/4, radius 0)', () => {
    const pose = requestPoseForMode(home, { yaw: 1 }, '2d');
    expect(pose.radius).toBe(0);
    expect(pose.yaw).toBeCloseTo(1 + Math.PI / 4, 12);
    expect(requestPoseForMode(home, { yaw: 1 }, 'iso')).toEqual({ ...home, yaw: 1 });
    expect(requestPoseForMode(home, undefined, '3d')).toBe(home);
  });

  it('elevation is clamped into the orbit range', () => {
    expect(requestOrbit(home, { elevation: 0.7 }).elevation).toBe(0.7);
    expect(requestOrbit(home, { elevation: 3 }).elevation).toBe(MAX_ELEVATION);
    expect(requestOrbit(home, { elevation: -1 }).elevation).toBe(MIN_ELEVATION);
  });

  it('sameViewRequest compares field by field', () => {
    expect(sameViewRequest(undefined, undefined)).toBe(true);
    expect(sameViewRequest({}, undefined)).toBe(false);
    expect(sameViewRequest({ mode: '3d', yaw: 1 }, { mode: '3d', yaw: 1 })).toBe(true);
    expect(sameViewRequest({ mode: '3d', yaw: 1 }, { mode: '3d', yaw: 1, distance: 5 })).toBe(false);
  });
});
