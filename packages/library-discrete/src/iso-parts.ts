/**
 * `holodeck.iso.part` definitions of the discrete parts (drawn by the 2.5D
 * editor). Same ids as their physics parts (physics-parts.ts).
 *
 * Footprints: conveyors are `length` × 1 cells, centred on the placement
 * (`footprintOf`). The others are 1 × 1 and sit ON a conveyor, so they are
 * `floor` parts: never pipe-routing obstacles. None declares pipe `ports`:
 * conveyor ends are physics `ends` (snap.ts), so a pipe never attaches to a belt.
 */

import type { IsoPartDefinition } from '@holodeck/editor-2.5d-react';
import { conveyorDims } from './dims';
import {
  buildBeltConveyor,
  buildBladeStop,
  buildBoxSpawner,
  buildDespawner,
  buildPhotoEye,
  buildRollerConveyor,
} from './geometry';
import { proceduralComponent } from './components';
import { BELT_PARAMS, BLADE_STOP_PARAMS, DESPAWNER_PARAMS, PHOTO_EYE_PARAMS, ROLLER_PARAMS, SPAWNER_PARAMS } from './params';
import { BELT_CONVEYOR, BLADE_STOP, BOX_SPAWNER, DESPAWNER, PHOTO_EYE, ROLLER_CONVEYOR } from './physics-parts';

const CATEGORY = 'Discrete';

const conveyorFootprint: IsoPartDefinition['footprintOf'] = (placement) => ({ w: conveyorDims(placement.params ?? {}).length, h: 1 });

export const beltConveyorPart: IsoPartDefinition = {
  id: BELT_CONVEYOR,
  label: 'Belt conveyor',
  category: CATEGORY,
  hint: 'Powered belt; cartons ride at belt speed. Length and width are params; ends butt to the next conveyor',
  footprint: { w: 4, h: 1 },
  footprintOf: conveyorFootprint,
  params: BELT_PARAMS,
  component: proceduralComponent(buildBeltConveyor, 'BeltConveyor'),
};

export const rollerConveyorPart: IsoPartDefinition = {
  id: ROLLER_CONVEYOR,
  label: 'Roller conveyor',
  category: CATEGORY,
  hint: 'Powered roller bed (lower friction than a belt); same ends and params as the belt',
  footprint: { w: 4, h: 1 },
  footprintOf: conveyorFootprint,
  params: ROLLER_PARAMS,
  component: proceduralComponent(buildRollerConveyor, 'RollerConveyor'),
};

export const boxSpawnerPart: IsoPartDefinition = {
  id: BOX_SPAWNER,
  label: 'Box spawner',
  category: CATEGORY,
  hint: 'Drops a carton every interval onto the conveyor under it; waits while the space is taken',
  footprint: { w: 1, h: 1 },
  floor: true,
  params: SPAWNER_PARAMS,
  component: proceduralComponent(buildBoxSpawner, 'BoxSpawner'),
};

export const despawnerPart: IsoPartDefinition = {
  id: DESPAWNER,
  label: 'Despawner',
  category: CATEGORY,
  hint: 'Bin that removes every carton whose centre enters its zone; counts them',
  footprint: { w: 1, h: 1 },
  floor: true,
  params: DESPAWNER_PARAMS,
  component: proceduralComponent(buildDespawner, 'Despawner'),
};

export const photoEyePart: IsoPartDefinition = {
  id: PHOTO_EYE,
  label: 'Photo-eye',
  category: CATEGORY,
  hint: 'Through-beam across the conveyor; output `blocked` while a carton breaks it',
  footprint: { w: 1, h: 1 },
  floor: true,
  params: PHOTO_EYE_PARAMS,
  stateColors: [{ param: 'blocked', color: '#e0453a' }],
  component: proceduralComponent(buildPhotoEye, 'PhotoEye'),
};

export const bladeStopPart: IsoPartDefinition = {
  id: BLADE_STOP,
  label: 'Blade stop',
  category: CATEGORY,
  hint: 'Blade that rises through the conveyor to hold cartons while `raised`; cartons queue behind it',
  footprint: { w: 1, h: 1 },
  floor: true,
  params: BLADE_STOP_PARAMS,
  component: proceduralComponent(buildBladeStop, 'BladeStop'),
};

export const DISCRETE_ISO_PARTS: readonly IsoPartDefinition[] = [
  beltConveyorPart,
  rollerConveyorPart,
  boxSpawnerPart,
  despawnerPart,
  photoEyePart,
  bladeStopPart,
];
