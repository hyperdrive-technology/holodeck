/**
 * mixer.glb turns its windowed shell to face the camera (AgitatedVessel, like Tank's shell group,
 * holodeck#387). Pins the GLB side of that contract: the shell is the `shell.*` nodes, authored on the
 * vessel axis with identity transforms (so writing rotation.y turns them about it), and nothing else
 * (housing, nozzles, ports, agitator, liquid) matches the prefix. Caught by cutaway-facing-render.test.ts
 * when #228 first met main: the GLB mixer kept a fixed window, so a Q turn hid its liquid.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Group, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { MIXER_SHELL_PREFIX, mixerShellNodes } from '../../assets/process/AgitatedVessel';

type GltfNode = { name?: string; translation?: number[]; rotation?: number[]; scale?: number[] };

function gltfJson(file: string): { nodes: GltfNode[] } {
  const bytes = readFileSync(file);
  const jsonLength = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
}

describe('mixer.glb shell nodes (cutaway facing)', () => {
  const nodes = gltfJson(path.resolve(import.meta.dirname, '../../assets/models/mixer.glb')).nodes;
  const shell = nodes.filter((n) => n.name?.startsWith(MIXER_SHELL_PREFIX));

  it('the windowed shell is shell.band / shell.lower / shell.upper', () => {
    expect(shell.map((n) => n.name).sort()).toEqual(['shell.band', 'shell.lower', 'shell.upper']);
  });

  it('each sits on the vessel axis with no authored transform, so rotation.y turns it about the axis', () => {
    for (const n of shell) {
      const [x, , z] = n.translation ?? [0, 0, 0];
      expect([x, z], n.name).toEqual([0, 0]);
      expect(n.rotation, n.name).toBeUndefined();
      expect(n.scale, n.name).toBeUndefined();
    }
  });

  it('the nozzles, ports, housing, agitator and liquid are not shell (they stay fixed)', () => {
    for (const name of ['inlet', 'outlet', 'port.in', 'port.out', 'housing', 'anim.agitator', 'anim.liquid']) {
      expect(nodes.some((n) => n.name === name), name).toBe(true);
      expect(name.startsWith(MIXER_SHELL_PREFIX)).toBe(false);
    }
  });

  it('mixerShellNodes collects only shell.* nodes, at any depth', () => {
    const root = new Group();
    const wrapper = new Group();
    root.add(wrapper);
    for (const name of ['shell.band', 'shell.upper', 'inlet', 'housing', 'shellfish']) {
      const o = new Object3D();
      o.name = name;
      wrapper.add(o);
    }
    expect(mixerShellNodes(root).map((o) => o.name)).toEqual(['shell.band', 'shell.upper']);
    expect(mixerShellNodes(null)).toEqual([]);
  });

  it('matches the authored name GLTFLoader keeps in userData (object.name has the dots stripped)', () => {
    // GLTFLoader: PropertyBinding.sanitizeNodeName('shell.band') === 'shellband'; userData.name = 'shell.band'.
    // Matching object.name found nothing in the browser, so the GLB mixer kept a fixed window.
    const root = new Group();
    for (const authored of ['shell.lower', 'inlet.flange']) {
      const o = new Object3D();
      o.name = authored.split('.').join('');
      o.userData.name = authored;
      root.add(o);
    }
    expect(mixerShellNodes(root).map((o) => o.userData.name)).toEqual(['shell.lower']);
  });
});
