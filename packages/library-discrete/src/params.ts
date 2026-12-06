/**
 * Param specs of the discrete parts, as `IsoPartParamSpec` (editor-2.5d-react
 * `src/registry/types.ts`). Plain data so the headless simulation and tests
 * resolve params exactly like the editor (`resolveParams`: spec defaults, then
 * placement params, then live values).
 *
 * Outputs of the physics part appear here too, so hosts can show a part's own
 * outputs on it: number outputs as `reading` params (shown as a value, no
 * input), boolean outputs as `hidden` params (the editor allows `reading` on
 * numbers only; src/registry/kinds.ts).
 */

import { DECK_HEIGHT, MAX_CONVEYOR_LENGTH } from './dims';

export interface DiscreteParamSpec {
  type: 'number' | 'boolean' | 'string' | 'enum' | 'color';
  label: string;
  default: unknown;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: string[];
  reading?: boolean;
  hidden?: boolean;
}

type Specs = Record<string, DiscreteParamSpec>;

const height = (label = 'Deck height'): DiscreteParamSpec => ({ type: 'number', label, default: DECK_HEIGHT, min: 0.2, max: 2, step: 0.05, unit: 'm' });

const conveyorCommon: Specs = {
  length: { type: 'number', label: 'Length', default: 4, min: 1, max: MAX_CONVEYOR_LENGTH, step: 1, unit: 'm' },
  width: { type: 'number', label: 'Width', default: 0.6, min: 0.2, max: 0.95, step: 0.05, unit: 'm' },
  height: height(),
  running: { type: 'boolean', label: 'Running', default: true },
  speed: { type: 'number', label: 'Speed', default: 0.5, min: -2, max: 2, step: 0.05, unit: 'm/s' },
  accel: { type: 'number', label: 'Acceleration', default: 2, min: 0.1, max: 20, step: 0.1, unit: 'm/s²' },
  guards: { type: 'boolean', label: 'Side guards', default: true },
  color: { type: 'color', label: 'Belt colour', default: '' },
  surfaceSpeed: { type: 'number', label: 'Surface speed', default: 0, min: -2, max: 2, unit: 'm/s', reading: true },
};

export const BELT_PARAMS: Specs = { ...conveyorCommon };

export const ROLLER_PARAMS: Specs = {
  ...conveyorCommon,
  color: { type: 'color', label: 'Roller colour', default: '' },
  pitch: { type: 'number', label: 'Roller pitch', default: 0.1, min: 0.05, max: 0.3, step: 0.01, unit: 'm' },
};

export const SPAWNER_PARAMS: Specs = {
  enabled: { type: 'boolean', label: 'Enabled', default: true },
  interval: { type: 'number', label: 'Interval', default: 3, min: 0.2, max: 60, step: 0.1, unit: 's' },
  height: height('Drop onto height'),
  cartonLength: { type: 'number', label: 'Carton length', default: 0.4, min: 0.05, max: 0.95, step: 0.05, unit: 'm' },
  cartonWidth: { type: 'number', label: 'Carton width', default: 0.3, min: 0.05, max: 0.95, step: 0.05, unit: 'm' },
  cartonHeight: { type: 'number', label: 'Carton height', default: 0.3, min: 0.05, max: 0.95, step: 0.05, unit: 'm' },
  mass: { type: 'number', label: 'Carton mass', default: 10, min: 0.1, max: 100, step: 0.5, unit: 'kg' },
  color: { type: 'color', label: 'Carton colour', default: '' },
  count: { type: 'number', label: 'Spawned', default: 0, min: 0, reading: true },
};

export const DESPAWNER_PARAMS: Specs = {
  enabled: { type: 'boolean', label: 'Enabled', default: true },
  zoneLength: { type: 'number', label: 'Zone length', default: 1, min: 0.2, max: 3, step: 0.1, unit: 'm' },
  zoneWidth: { type: 'number', label: 'Zone width', default: 1, min: 0.2, max: 3, step: 0.1, unit: 'm' },
  zoneHeight: { type: 'number', label: 'Zone height', default: 2, min: 0.2, max: 4, step: 0.1, unit: 'm' },
  count: { type: 'number', label: 'Removed', default: 0, min: 0, reading: true },
};

export const PHOTO_EYE_PARAMS: Specs = {
  height: { type: 'number', label: 'Beam height', default: DECK_HEIGHT + 0.15, min: 0.05, max: 2.5, step: 0.05, unit: 'm' },
  span: { type: 'number', label: 'Beam span', default: 0.8, min: 0.2, max: 2, step: 0.05, unit: 'm' },
  blocked: { type: 'boolean', label: 'Beam blocked', default: false, hidden: true },
  count: { type: 'number', label: 'Cartons seen', default: 0, min: 0, reading: true },
};

export const BLADE_STOP_PARAMS: Specs = {
  raised: { type: 'boolean', label: 'Raised', default: true },
  height: height(),
  width: { type: 'number', label: 'Width', default: 0.6, min: 0.2, max: 0.95, step: 0.05, unit: 'm' },
  rise: { type: 'number', label: 'Blade rise', default: 0.12, min: 0.03, max: 0.5, step: 0.01, unit: 'm' },
  bladeUp: { type: 'boolean', label: 'Blade up', default: false, hidden: true },
  holding: { type: 'boolean', label: 'Holding a carton', default: false, hidden: true },
};

/** Spec defaults, then placement params, then live values (editor `resolveParams`). */
export function resolveSpecParams(
  specs: Specs,
  placementParams?: Readonly<Record<string, unknown>>,
  live?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(specs)) out[name] = spec.default;
  for (const layer of [placementParams, live]) {
    if (!layer) continue;
    for (const [name, value] of Object.entries(layer)) if (value !== undefined) out[name] = value;
  }
  return out;
}
