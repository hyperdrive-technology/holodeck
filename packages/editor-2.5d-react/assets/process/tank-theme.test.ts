/**
 * Theme tokens and tank params. A code-built tank's liquid writes depth, so it keeps
 * TANK_LIQUID_OPACITY whatever the theme says; the theme's `finishes.liquid.opacity`
 * is for GLB liquid drawn with depth writes off (mixer.glb, holodeck#239), which
 * Tank's mixer.glb branch hands it (tank-glb-wiring.test.tsx). An explicit
 * `liquidOpacity` param wins for both.
 */
import { describe, expect, it } from 'vitest';
import { HOLODECK_STYLE, LIQUID_FINISH, type HolodeckStyle } from './style';
import { tankParamsFromStyle } from './Tank';
import { mergeTankParams, TANK_LIQUID_OPACITY } from './tank-params';

const faint: HolodeckStyle = { ...HOLODECK_STYLE, finishes: { ...HOLODECK_STYLE.finishes, liquid: { ...LIQUID_FINISH, opacity: 0.2 } } };

describe('tank params from the theme', () => {
  it('a code-built tank keeps its own liquid opacity under any theme (a different render mode from GLB liquid)', () => {
    expect(mergeTankParams(tankParamsFromStyle(faint)).liquidOpacity).toBe(TANK_LIQUID_OPACITY);
    const { liquid: _l, ...shell } = HOLODECK_STYLE.finishes;
    expect(mergeTankParams(tankParamsFromStyle({ ...HOLODECK_STYLE, finishes: shell })).liquidOpacity).toBe(TANK_LIQUID_OPACITY);
  });
  it('an explicit liquidOpacity param still wins', () => {
    expect(mergeTankParams({ ...tankParamsFromStyle(faint), liquidOpacity: 0.5 }).liquidOpacity).toBe(0.5);
  });
  it('carries the theme edge / liquid colours and vessel shade', () => {
    expect(tankParamsFromStyle(faint)).toMatchObject({
      edgeColor: faint.colors.edge,
      fillColor: faint.colors.liquid,
      shadeMin: faint.finishes.vessel.shadeMin,
    });
  });
});
