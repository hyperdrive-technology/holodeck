/**
 * R3F layer for a `SimWorld`: steps it from the render loop and draws its
 * cartons as one instanced mesh. Mount it inside any R3F canvas — in the 2.5D
 * editor through `ProcessEditor`'s `sceneChildren` slot:
 *
 *   const world = useSimWorld(setup);
 *   <ProcessEditor ... sceneChildren={world && <PhysicsLayer world={world} />} />
 *
 * Stepping: `world.advance(delta * timeScale)` runs the fixed ticks that are
 * due (FixedStepClock: at most 4 per frame, backlog shed), so frame rate never
 * changes what a tick computes. A paused world draws but does not advance.
 */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MeshBasicMaterial, type InstancedMesh } from 'three';
import { POSE_STRIDE, type SimWorld } from '../world';
import { CARGO_COLOR, createCargoGeometry, writeCargoInstances } from './instances';

export interface PhysicsLayerProps {
  world: SimWorld;
  /** Sim seconds per wall second. Default 1. 0 freezes like pause. */
  timeScale?: number;
  /** Carton colour when the cargo sets none. */
  cargoColor?: string;
  /** Step the world here (default). False = draw only (another loop steps it, e.g. a Worker host). */
  drive?: boolean;
  /** Called after each frame's ticks, with how many ran (HUDs, signal publishing). */
  onFrame?: (world: SimWorld, ticks: number) => void;
}

/** Instances allocated up front; the mesh is rebuilt at double size when cargo outgrows it. */
const INITIAL_CAPACITY = 64;

export function PhysicsLayer({ world, timeScale = 1, cargoColor = CARGO_COLOR, drive = true, onFrame }: PhysicsLayerProps) {
  const [capacity, setCapacity] = useState(INITIAL_CAPACITY);
  const mesh = useRef<InstancedMesh>(null);
  const poses = useMemo(() => new Float32Array(capacity * POSE_STRIDE), [capacity]);
  const geometry = useMemo(() => createCargoGeometry(), []);
  const material = useMemo(() => new MeshBasicMaterial({ vertexColors: true }), []);
  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  useFrame((_, delta) => {
    if (world.isDisposed) return;
    const ticks = drive ? world.advance(delta * timeScale) : 0;
    if (world.cargoCount > capacity) {
      // Grow on the next render; draw what fits this frame.
      setCapacity((c) => Math.max(c * 2, world.cargoCount));
    }
    const target = mesh.current;
    if (target) {
      const count = world.writePoses(poses);
      writeCargoInstances(target, poses, count, world.cargoColors(), cargoColor);
    }
    onFrame?.(world, ticks);
  });

  return (
    <instancedMesh
      // A new capacity needs a new InstancedMesh (its instance buffers are fixed-size).
      key={capacity}
      ref={mesh}
      args={[geometry, material, capacity]}
      frustumCulled={false}
      raycast={() => undefined}
    />
  );
}
