/**
 * React renderers for the discrete parts: build the procedural group for the
 * current params, style it with the editor's `applyHolodeckStyle` (the same
 * path GLB parts take), and place it at the placement's cell and yaw.
 */

import { useEffect, useMemo } from 'react';
import type { Group } from 'three';
import { applyHolodeckStyle, gridToWorld, type IsoPartProps } from '@holodeck/editor-2.5d-react';
import { disposeGroup } from './geometry';

type Build = (params: Readonly<Record<string, unknown>>) => Group;

/** Params that change only the simulation, never the picture; ignored when deciding to rebuild the mesh. */
const NON_VISUAL = new Set(['running', 'speed', 'accel', 'surfaceSpeed', 'count', 'enabled', 'interval', 'mass', 'holding', 'bladeUp']);

export function visualKey(params: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(
    Object.keys(params)
      .filter((k) => !NON_VISUAL.has(k))
      .sort()
      .map((k) => [k, params[k]]),
  );
}

function ProceduralPart({ placement, params, style, build }: IsoPartProps & { build: Build }) {
  const [wx, , wz] = gridToWorld(placement.x, placement.y);
  const yaw = placement.rotation ?? 0;
  const key = visualKey(params);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the visual params
  const group = useMemo(() => build(params), [build, key]);
  const unstyle = useMemo(() => applyHolodeckStyle(group, style), [group, style]);
  useEffect(() => unstyle, [unstyle]);
  useEffect(() => () => disposeGroup(group), [group]);
  return (
    <group position={[wx, 0, wz]} rotation={[0, yaw, 0]}>
      <primitive object={group} />
    </group>
  );
}

/** A part `component` for one builder (stable identity per builder). */
export function proceduralComponent(build: Build, displayName: string) {
  const Component = (props: IsoPartProps) => <ProceduralPart {...props} build={build} />;
  Component.displayName = displayName;
  return Component;
}
