import type { HolodeckPackageContext } from '@holodeck/sdk';
import definitions from './parts.json';
import { PROCESS_MODELS, type ProcessModelPort } from './models';

/** A param spec, as `IsoPartParamSpec` in the 2.5D editor. */
export interface ProcessParamSpec {
  type: 'number' | 'boolean' | 'string' | 'enum' | 'color';
  label: string;
  default: unknown;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: string[];
  reading?: boolean;
}

/**
 * The data-only subset of E2's `IsoPartDefinition` these parts use (no React
 * component: E2 renders them with `DataPart`, which loads the GLB, applies the
 * theme and runs the animators). Kept structural so this package depends on
 * the SDK only; the tests check every definition with the editor's
 * `isIsoPartDefinition`.
 */
export interface ProcessPartDefinition {
  id: string;
  label: string;
  category: string;
  hint: string;
  footprint: { w: number; h: number };
  params: Record<string, ProcessParamSpec>;
  /** Asset-relative until installation, then a resolved URL. */
  model: string;
  /** `'pipe-axis'` for inline parts: the model's origin is on the pipe axis. */
  origin?: 'floor' | 'pipe-axis';
  /** Along-pipe body length of inline parts (routing clearance). */
  inlineLength?: number;
  /** Grid ports a pipe can snap to: offsets from the part centre (cells) + outward direction. */
  ports?: Record<string, { x: number; y: number; dir: 'n' | 'e' | 's' | 'w' }>;
  /**
   * Where pipes connect in 3D (the editor's `IsoNozzle`): built from the model
   * contract (`models.json`, the mirror of each Blender script's `port.*`
   * empties), never authored twice. See `nozzlesOfModel`.
   */
  nozzles?: Record<string, ProcessNozzle>;
  /** param -> `anim.*` node + animator + part-level animator settings. */
  animNodes?: Record<string, { node: string; animator: string; settings?: Record<string, unknown> }>;
  /** Boolean param that tints `hd.accent` with the theme's alarm colour. */
  alarmParam?: string;
  /** Boolean params that tint `hd.accent` while true (first wins, after the alarm). */
  stateColors?: Array<{ param: string; color: string }>;
  /** Number param lifting the model per placement (mounted parts: floor, pipe top, nozzle). */
  heightParam?: string;
  /** Never a routing obstacle (small mounted instruments). */
  floor?: boolean;
  instanced: false;
}

/** The editor's `IsoNozzle`, structurally (this package depends on the SDK only). */
export interface ProcessNozzle {
  at: readonly [number, number, number];
  facing: ProcessModelPort['facing'];
  size: ProcessPipeSize;
  mouth?: 'round' | 'rect';
  role?: 'inlet' | 'outlet' | 'process' | 'drain' | 'vent' | 'instrument';
}

/**
 * Bore radius in `models.json` -> nominal size. Mirrors the editor's
 * `PIPE_SIZES` (parts.test.ts checks every entry against `pipeSizeOfRadius`);
 * absent = the standard pipe.
 */
const SIZE_OF_BORE: Readonly<Record<string, ProcessPipeSize>> = { '0.2': 'DN50', '0.1': 'DN25' };
export type ProcessPipeSize = 'DN15' | 'DN25' | 'DN40' | 'DN50' | 'DN80' | 'DN100' | 'DN150';

/** Nozzle role by port name: what the process catalogue's port names mean. */
const ROLE_OF_PORT: Readonly<Record<string, ProcessNozzle['role']>> = {
  in: 'inlet',
  'tube-in': 'inlet',
  'shell-in': 'inlet',
  feed: 'inlet',
  out: 'outlet',
  'tube-out': 'outlet',
  'shell-out': 'outlet',
  steam: 'outlet',
  solids: 'outlet',
  process: 'process',
  branch: 'process',
};

/** One model's `port.*` nozzles as editor nozzles. Throws on a bore no pipe size has. */
export function nozzlesOfModel(slug: string): Record<string, ProcessNozzle> {
  const model = PROCESS_MODELS[slug];
  if (!model) throw new Error(`unknown process model "${slug}"`);
  const out: Record<string, ProcessNozzle> = {};
  for (const [name, port] of Object.entries(model.ports)) {
    const size = SIZE_OF_BORE[String(port.radius ?? 0.2)];
    if (!size) throw new Error(`${slug}: port.${name} bore ${port.radius} matches no pipe size`);
    const nozzle: ProcessNozzle = { at: [...port.at] as [number, number, number], facing: port.facing, size };
    if (port.mouth) nozzle.mouth = port.mouth;
    const role = ROLE_OF_PORT[name];
    if (role) nozzle.role = role;
    out[name] = nozzle;
  }
  return out;
}

/**
 * Paths are relative to the manifest's assets directory, until installation.
 * `parts.json` holds the authored data; nozzles are added from the model
 * contracts here so the two cannot drift.
 */
export const PROCESS_PART_DEFINITIONS: readonly ProcessPartDefinition[] = (definitions as unknown as ProcessPartDefinition[]).map(
  (definition) => {
    const nozzles = nozzlesOfModel(definition.id.slice('process:'.length));
    return Object.keys(nozzles).length ? { ...definition, nozzles } : definition;
  },
); // shape checked by parts.test.ts

/** Resolve every asset through the host and isolate mutable data per installation. */
export function createProcessParts(assetUrl: HolodeckPackageContext['assetUrl']): ProcessPartDefinition[] {
  return PROCESS_PART_DEFINITIONS.map((definition) => {
    const part = structuredClone(definition);
    part.model = assetUrl(part.model);
    return part;
  });
}
