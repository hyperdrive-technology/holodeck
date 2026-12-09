/**
 * Iso + physics definitions agree: same ids, every input is a declared param,
 * every output is a `reading` param of the same type, no output shadows an
 * input, the editor accepts every iso part, and params resolve like the editor.
 */
import { describe, expect, it } from 'vitest';
import { isIsoPartDefinition, resolveParams } from '@holodeck/editor-2.5d-react';
import { isPhysicsPartDefinition } from '@holodeck/physics';
import { DISCRETE_ISO_PARTS } from './iso-parts';
import { DISCRETE_PHYSICS_PARTS } from './physics-parts';
import { DISCRETE_PARAM_SPECS, discreteParams } from './scene';
import { conveyorDims } from './dims';

const iso = new Map(DISCRETE_ISO_PARTS.map((p) => [p.id, p]));

describe('discrete part definitions', () => {
  it('six parts, one iso + one physics definition each, same ids, editor- and physics-valid', () => {
    expect(DISCRETE_ISO_PARTS.map((p) => p.id)).toEqual([
      'discrete:belt-conveyor',
      'discrete:roller-conveyor',
      'discrete:box-spawner',
      'discrete:despawner',
      'discrete:photo-eye',
      'discrete:blade-stop',
    ]);
    expect(DISCRETE_PHYSICS_PARTS.map((p) => p.id)).toEqual(DISCRETE_ISO_PARTS.map((p) => p.id));
    for (const part of DISCRETE_ISO_PARTS) {
      expect(isIsoPartDefinition(part), part.id).toBe(true);
      expect(part.category).toBe('Discrete');
      expect(part.ports, `${part.id} declares no pipe ports`).toBeUndefined();
      expect(part.params).toBe(DISCRETE_PARAM_SPECS[part.id]);
    }
    for (const part of DISCRETE_PHYSICS_PARTS) expect(isPhysicsPartDefinition(part), part.id).toBe(true);
  });

  it.each(DISCRETE_PHYSICS_PARTS.map((p) => [p.id, p] as const))('%s: inputs are params, outputs are matching display-only params', (id, physics) => {
    const params = iso.get(id)!.params;
    for (const input of physics.inputs ?? []) {
      expect(params[input], `input ${input}`).toBeDefined();
      expect(params[input]!.reading || params[input]!.hidden, `input ${input} has an inspector control`).toBeFalsy();
    }
    for (const [name, spec] of Object.entries(physics.outputs ?? {})) {
      // Numbers are `reading` (shown, no input); booleans `hidden` (the editor allows reading on numbers only).
      expect(params[name], `output ${name}`).toMatchObject(spec.type === 'number' ? { type: 'number', reading: true } : { type: spec.type, hidden: true });
      expect(physics.inputs ?? []).not.toContain(name);
    }
    // Every display-only param is an output (no orphans).
    const displayOnly = Object.entries(params).filter(([, s]) => s.reading || s.hidden).map(([n]) => n);
    expect(displayOnly.sort()).toEqual(Object.keys(physics.outputs ?? {}).sort());
  });

  it('param specs have sane numeric ranges and defaults inside them', () => {
    for (const [id, specs] of Object.entries(DISCRETE_PARAM_SPECS)) {
      for (const [name, spec] of Object.entries(specs)) {
        if (spec.type !== 'number') continue;
        const where = `${id}.${name}`;
        expect(typeof spec.default, where).toBe('number');
        if (spec.min !== undefined) expect(spec.default as number, where).toBeGreaterThanOrEqual(spec.min);
        if (spec.max !== undefined) expect(spec.default as number, where).toBeLessThanOrEqual(spec.max);
      }
    }
  });

  it('discreteParams resolves exactly like the editor resolveParams', () => {
    for (const part of DISCRETE_ISO_PARTS) {
      const placement = { id: 'p', object: part.id, x: 0, y: 0, params: { height: 0.9, extra: 1 } };
      const metrics = { p: { enabled: false, speed: 1.5 } };
      expect(discreteParams(placement, metrics.p)).toEqual(resolveParams(part, placement, metrics));
    }
  });

  it('conveyor footprints follow the length param (whole cells, clamped)', () => {
    const belt = iso.get('discrete:belt-conveyor')!;
    const at = (params: Record<string, unknown>) => belt.footprintOf!({ id: 'b', object: belt.id, x: 0, y: 0, params });
    expect(at({ length: 6 })).toEqual({ w: 6, h: 1 });
    expect(at({ length: 2.4 })).toEqual({ w: 2, h: 1 });
    expect(at({ length: 0 })).toEqual({ w: 1, h: 1 });
    expect(at({ length: 999 })).toEqual({ w: 20, h: 1 });
    expect(at({})).toEqual({ w: 4, h: 1 });
    expect(conveyorDims({ width: 5, height: -1 })).toMatchObject({ width: 0.95, height: 0.2 });
  });
});
