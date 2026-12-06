/**
 * Physics behaviour of the discrete parts (`holodeck.physics.part`,
 * @holodeck/physics). Each has the same id as its `holodeck.iso.part`
 * (iso-parts.tsx). Inputs are ordinary params a scene can bind to any
 * provider; outputs leave through the `holodeck.physics` provider.
 *
 * Behaviour sources (Open Industry Project, MIT, studied at e55a8d1; ideas
 * ported, no code copied):
 * - conveyors: `examples/parts/belt-conveyor/part.js` + `_shared/conveyorDrive.js`
 *   (surface velocity along local +X, ramped by an acceleration limit);
 *   friction values from `_shared/conveyorFriction.js`.
 * - spawner: `examples/parts/box-spawner/behavior.ts` (countdown in dt, the
 *   steady-interval hold: never bank a burst while blocked).
 * - despawner: `examples/parts/despawner/behavior.ts` (zone; centre inside = removed).
 * - photo-eye: `examples/parts/diffuse-sensor/part.js` (cast every tick, no debounce).
 * - blade stop: `examples/parts/blade-stop/part.js` (a blade link through the deck).
 */

import {
  BELT_FRICTION,
  ROLLER_FRICTION,
  bool,
  definePhysicsPart,
  num,
  type PartEnd,
  type PhysicsPartDefinition,
} from '@holodeck/physics';
import { beamDims, bladeDims, cartonDims, conveyorDims, DECK_THICKNESS, GUARD_HEIGHT, GUARD_THICKNESS, zoneDims } from './dims';

export const BELT_CONVEYOR = 'discrete:belt-conveyor';
export const ROLLER_CONVEYOR = 'discrete:roller-conveyor';
export const BOX_SPAWNER = 'discrete:box-spawner';
export const DESPAWNER = 'discrete:despawner';
export const PHOTO_EYE = 'discrete:photo-eye';
export const BLADE_STOP = 'discrete:blade-stop';

/** Deck edge radius: carries cartons over butted seams (see `StaticBoxSpec.rounding`). */
export const DECK_ROUNDING = 0.012;

/** Conveyor speed ramp default (m/s²): OIP rates a belt's accel time; 2 m/s² reaches 0.5 m/s in 0.25 s. */
export const CONVEYOR_ACCEL = 2;

/** A conveyor's ends: `in` at local -X facing back, `out` at +X facing forward, on the deck top. */
export function conveyorEnds(params: Readonly<Record<string, unknown>>): Record<string, PartEnd> {
  const { length, height } = conveyorDims(params);
  return {
    in: { at: { x: -length / 2, y: height, z: 0 }, heading: Math.PI },
    out: { at: { x: length / 2, y: height, z: 0 }, heading: 0 },
  };
}

function conveyor(id: string, label: string, friction: number): PhysicsPartDefinition {
  return definePhysicsPart({
    id,
    label,
    inputs: ['running', 'speed', 'accel', 'color'],
    // Output names never reuse an input param name: hosts show outputs on the part
    // itself, and an output shadowing an input would feed back into it.
    outputs: { surfaceSpeed: { type: 'number', label: 'Surface speed', unit: 'm/s' } },
    ends: conveyorEnds,
    build(ctx) {
      const { length, width, height, guards } = conveyorDims(ctx.params);
      ctx.addBox('deck', {
        size: { x: length, y: DECK_THICKNESS, z: width },
        center: { x: 0, y: height - DECK_THICKNESS / 2, z: 0 },
        conveys: { friction: num(ctx.params, 'friction', friction) },
        rounding: DECK_ROUNDING,
      });
      if (guards) {
        for (const side of [-1, 1] as const) {
          ctx.addBox(side < 0 ? 'guardL' : 'guardR', {
            size: { x: length, y: GUARD_HEIGHT, z: GUARD_THICKNESS },
            center: { x: 0, y: height + GUARD_HEIGHT / 2, z: side * (width / 2 + GUARD_THICKNESS / 2) },
            friction: 0, // OIP side rails: friction 0, cartons slide along them
          });
        }
      }
      let speed = 0;
      return {
        step(s) {
          const want = bool(s.params, 'running', true) ? num(s.params, 'speed', 0.5) : 0;
          const accel = Math.max(0.01, num(s.params, 'accel', CONVEYOR_ACCEL));
          speed = s.approach(speed, want, accel * s.dt);
          s.setSurfaceSpeed('deck', speed);
          s.output('surfaceSpeed', speed);
        },
      };
    },
  });
}

export const beltConveyorPhysics = conveyor(BELT_CONVEYOR, 'Belt conveyor', BELT_FRICTION);
export const rollerConveyorPhysics = conveyor(ROLLER_CONVEYOR, 'Roller conveyor', ROLLER_FRICTION);

export const boxSpawnerPhysics = definePhysicsPart({
  id: BOX_SPAWNER,
  label: 'Box spawner',
  inputs: ['enabled', 'interval', 'color'],
  outputs: { count: { type: 'number', label: 'Spawned' } },
  build(ctx) {
    const { size, mass } = cartonDims(ctx.params);
    const dropTop = num(ctx.params, 'height', 0.75);
    const center = { x: 0, y: dropTop + size.y / 2 + 0.005, z: 0 };
    let countdown = 0; // first carton on the first tick
    let count = 0;
    return {
      step(s) {
        if (!bool(s.params, 'enabled', true)) return;
        const interval = Math.max(0.1, num(s.params, 'interval', 3));
        countdown -= s.dt;
        if (countdown > 1e-9) return;
        const color = s.params.color;
        const id = s.spawn({ size, center, mass, color: typeof color === 'string' && color ? color : undefined });
        if (id === null) {
          countdown = 0; // held: retry next tick, never bank a burst (OIP steady interval)
          return;
        }
        countdown += interval;
        if (countdown < 0) countdown = 0;
        s.output('count', (count += 1));
      },
    };
  },
});

export const despawnerPhysics = definePhysicsPart({
  id: DESPAWNER,
  label: 'Despawner',
  inputs: ['enabled'],
  outputs: { count: { type: 'number', label: 'Removed' } },
  build(ctx) {
    const { size } = zoneDims(ctx.params);
    const zone = { center: { x: 0, y: size.y / 2, z: 0 }, size };
    let count = 0;
    return {
      step(s) {
        if (!bool(s.params, 'enabled', true)) return;
        const inside = s.zone(zone);
        if (inside.length) s.output('count', (count += s.despawn(inside)));
      },
    };
  },
});

export const photoEyePhysics = definePhysicsPart({
  id: PHOTO_EYE,
  label: 'Photo-eye',
  outputs: {
    blocked: { type: 'boolean', label: 'Beam blocked' },
    count: { type: 'number', label: 'Cartons seen' },
  },
  build(ctx) {
    const { height, span } = beamDims(ctx.params);
    const beam = { from: { x: 0, y: height, z: -span / 2 }, to: { x: 0, y: height, z: span / 2 } };
    let was = false;
    let count = 0;
    return {
      step(s) {
        const blocked = s.sense(beam).hit;
        if (blocked && !was) s.output('count', (count += 1));
        was = blocked;
        s.output('blocked', blocked);
      },
    };
  },
});

export const bladeStopPhysics = definePhysicsPart({
  id: BLADE_STOP,
  label: 'Blade stop',
  inputs: ['raised'],
  outputs: {
    bladeUp: { type: 'boolean', label: 'Blade up' },
    holding: { type: 'boolean', label: 'Holding a carton' },
  },
  build(ctx) {
    const { height, width, rise, thickness } = bladeDims(ctx.params);
    const blade = { center: { x: 0, y: height + rise / 2, z: 0 }, size: { x: thickness, y: rise, z: width } };
    ctx.addBox('blade', { ...blade, friction: 0.2, enabled: false });
    // Just upstream of the blade: a carton whose centre is here is resting on it.
    const queue = { center: { x: -0.3, y: height + 0.5, z: 0 }, size: { x: 0.6 - thickness, y: 1, z: width } };
    return {
      step(s) {
        const want = bool(s.params, 'raised', true);
        const up = s.isEnabled('blade');
        // Never raise into a carton (it would be launched): wait until the slot is clear.
        if (want && !up && s.isClear(blade)) s.setEnabled('blade', true);
        else if (!want && up) s.setEnabled('blade', false);
        const raised = s.isEnabled('blade');
        s.output('bladeUp', raised);
        s.output('holding', raised && s.zone(queue).length > 0);
      },
    };
  },
});

export const DISCRETE_PHYSICS_PARTS: readonly PhysicsPartDefinition[] = [
  beltConveyorPhysics,
  rollerConveyorPhysics,
  boxSpawnerPhysics,
  despawnerPhysics,
  photoEyePhysics,
  bladeStopPhysics,
];
