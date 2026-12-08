/**
 * Run discrete parts without the editor: resolve params like the editor does
 * (spec defaults, placement params, live values) and build a `PhysicsScene`.
 * Hosts that have a registry use `physicsPartsFrom` + their own param
 * resolution instead; tests and headless tools use this.
 */

import { PhysicsScene, type PhysicsPartDefinition, type PhysicsPlacement } from '@holodeck/physics';
import { DISCRETE_PHYSICS_PARTS } from './physics-parts';
import { BELT_PARAMS, BLADE_STOP_PARAMS, DESPAWNER_PARAMS, PHOTO_EYE_PARAMS, ROLLER_PARAMS, SPAWNER_PARAMS, resolveSpecParams, type DiscreteParamSpec } from './params';
import { BELT_CONVEYOR, BLADE_STOP, BOX_SPAWNER, DESPAWNER, PHOTO_EYE, ROLLER_CONVEYOR } from './physics-parts';

export const DISCRETE_PARAM_SPECS: Readonly<Record<string, Record<string, DiscreteParamSpec>>> = {
  [BELT_CONVEYOR]: BELT_PARAMS,
  [ROLLER_CONVEYOR]: ROLLER_PARAMS,
  [BOX_SPAWNER]: SPAWNER_PARAMS,
  [DESPAWNER]: DESPAWNER_PARAMS,
  [PHOTO_EYE]: PHOTO_EYE_PARAMS,
  [BLADE_STOP]: BLADE_STOP_PARAMS,
};

const PHYSICS_BY_ID = new Map(DISCRETE_PHYSICS_PARTS.map((p) => [p.id, p]));

export const discretePhysicsPart = (id: string): PhysicsPartDefinition | undefined => PHYSICS_BY_ID.get(id);

/** Resolved params of a discrete placement (defaults < placement.params < live). */
export function discreteParams(placement: PhysicsPlacement, live?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const specs = DISCRETE_PARAM_SPECS[placement.object];
  return specs ? resolveSpecParams(specs, placement.params, live) : { ...placement.params, ...live };
}

/** A scene of discrete parts; `live` (placement id -> param -> value) is read every tick. */
export function createDiscreteScene(
  placements: readonly PhysicsPlacement[],
  live: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
): PhysicsScene {
  return new PhysicsScene({ placements, part: discretePhysicsPart, params: (p) => discreteParams(p, live[p.id]) });
}
