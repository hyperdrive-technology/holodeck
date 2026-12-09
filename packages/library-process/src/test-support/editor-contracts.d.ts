/**
 * Types for the editor's dependency-light `./contracts` entry, as the tests
 * here use it. Vitest aliases the module to the real source
 * (vitest.config.ts), but `tsc` must not follow that alias: the editor's
 * source types reach React and R3F, which this package does not install. So
 * the subset the tests touch is declared here; the editor's
 * `contracts.test.ts` pins the entry's export names, and a signature drift
 * shows up as a failing test run here rather than a type error.
 *
 * Test-only: not under `dist/`, not published.
 */
declare module '@holodeck/editor-2.5d-react/contracts' {
  import type { ContributionKind } from '@holodeck/sdk';
  import type { Object3D } from 'three';

  export interface IsoPartParamSpec {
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

  export interface IsoAnimatorContext {
    node: Object3D;
    value: unknown;
    dt: number;
    elapsed: number;
    settings: Record<string, unknown>;
    params?: Readonly<Record<string, unknown>>;
  }

  export interface IsoAnimator {
    id: string;
    label: string;
    param: string;
    apply(ctx: IsoAnimatorContext): void;
    settings?: Record<string, IsoPartParamSpec>;
  }

  export interface AnimationBinding {
    param: string;
    nodeName: string;
    animator: IsoAnimator;
    settings: Record<string, unknown>;
  }

  export type IsoPartOrigin = 'floor' | 'pipe-axis';

  export type PipeSize = 'DN15' | 'DN25' | 'DN40' | 'DN50' | 'DN80' | 'DN100' | 'DN150';
  export interface IsoNozzle {
    at: readonly [number, number, number];
    facing: '+x' | '-x' | '+y' | '-y' | '+z' | '-z';
    size: PipeSize;
    mouth?: 'round' | 'rect';
    end?: 'flange' | 'weld' | 'thread' | 'clamp';
    role?: 'inlet' | 'outlet' | 'process' | 'drain' | 'vent' | 'instrument';
    label?: string;
  }
  export interface IsoPartPort {
    x: number;
    y: number;
    dir: 'n' | 'e' | 's' | 'w';
  }
  export function gridPortOfNozzle(nozzle: IsoNozzle, origin?: IsoPartOrigin, scale?: number): IsoPartPort | null;
  export function nozzleMapProblems(nozzles: unknown, where?: string): string[];
  export function partConnectionProblems(item: Record<string, unknown>): string[];
  export function pipeSizeOfRadius(radius: number): PipeSize | undefined;

  export const ISO_KINDS: readonly ContributionKind[];
  export const ISO_PART_ORIGINS: readonly IsoPartOrigin[];
  export const BUILTIN_ISO_ANIMATORS: readonly IsoAnimator[];
  export function isIsoPartDefinition(item: unknown): boolean;
  export function isParamSpec(item: unknown): item is IsoPartParamSpec;
  export function fractionOf(value: unknown, scale: unknown): number;
  export function planAnimations(
    def: { animNodes?: Record<string, { node: string; animator: string; settings?: Record<string, unknown> }> },
    animation: Record<string, { animator: string; settings?: Record<string, unknown> }> | undefined,
    getAnimator: (id: string) => IsoAnimator | undefined,
  ): AnimationBinding[];
  export function applyAnimations(
    bindings: readonly AnimationBinding[],
    nodes: Record<string, Object3D>,
    params: Record<string, unknown>,
    dt: number,
    elapsed: number,
  ): void;
}
