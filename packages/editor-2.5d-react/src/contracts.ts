/**
 * Stable, dependency-light entry: `@holodeck/editor-2.5d-react/contracts`.
 *
 * The pure `holodeck.iso` contribution contracts (kind descriptors and their
 * validators) plus the default style tokens, for code that checks parts or
 * themes without rendering anything: library packages' tests (library-cloud,
 * assets-aws), CLIs, marketplace indexers.
 *
 * Rules for this file (enforced by contracts.test.ts):
 * - Runtime imports reach `@holodeck/sdk` only: no React, three or R3F, so a
 *   consumer needs neither installed nor a DOM. (The exported TYPES mention
 *   React/three types, e.g. a part's optional `component`; TypeScript
 *   consumers without @types/react see those fields as `any` under
 *   skipLibCheck. Nothing is loaded at runtime.)
 * - The names below are a public contract. Move the implementation freely,
 *   but keep re-exporting it from here; sibling packages import this entry by
 *   name (their vitest configs alias it to this file) instead of reaching into
 *   `src/registry/` or `assets/process/` by relative path (holodeck#137).
 */

export {
  ISO_ANIMATOR_KIND,
  ISO_INSPECTOR_KIND,
  ISO_KINDS,
  ISO_PART_KIND,
  ISO_THEME_KIND,
  isIsoAnimator,
  isIsoInspectorPanel,
  isIsoPartDefinition,
  isIsoTheme,
  isParamSpec,
  ISO_PART_ORIGINS,
  partConnectionProblems,
} from './registry/kinds';
export type {
  IsoAnimNode,
  IsoAnimator,
  IsoInspectorPanel,
  IsoPartDefinition,
  IsoPartOrigin,
  IsoPartParamSpec,
  IsoPartPort,
  IsoPartStateColor,
  IsoTheme,
} from './registry/types';
export { HOLODECK_STYLE, type HolodeckStyle } from '../assets/process/style';
// Connection contract: nozzles (3D pipe connection points) and pipe sizes.
export {
  DEFAULT_PIPE_SIZE,
  MAX_NOZZLE_OFFSET,
  NOZZLE_ENDS,
  NOZZLE_FACINGS,
  NOZZLE_ROLES,
  PIPE_SIZES,
  PIPE_SIZE_IDS,
  facingVector,
  gridPortOfNozzle,
  isPipeSize,
  nozzleMapProblems,
  nozzleOfGridPort,
  nozzleProblems,
  nozzleWorld,
  partNozzles,
  pipeAxisY,
  pipeSizeOfRadius,
  placementNozzlesWorld,
  portNozzleConflicts,
  type IsoNozzle,
  type IsoNozzles,
  type NozzleEnd,
  type NozzleFacing,
  type NozzleRole,
  type NozzleWorld,
  type PipeSize,
} from './registry/nozzles';
// Built-in animators and the pure planner: library packages drive their GLBs'
// anim nodes with the real animators in tests (no renderer, no React).
export { BUILTIN_ISO_ANIMATORS, fractionOf } from './anim/animators';
export { applyAnimations, planAnimations, type AnimationBinding } from './anim/plan';
