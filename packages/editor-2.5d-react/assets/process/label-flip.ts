/**
 * Floor text stays readable from every side (holodeck#358).
 *
 * Floor labels lie flat on the floor in a fixed direction. In the iso home
 * view they read left-to-right; after the 3D camera orbits behind them (or the
 * iso view turns 180 degrees) they read upside down. `FloorText` turns the
 * text block 180 degrees about the vertical axis through its centre when the
 * camera is on the far side, so the label keeps its footprint and the
 * Arcentry "printed on the floor" look, and only its reading direction flips.
 *
 * Which side the camera is on: the text's reading direction (its local +X in
 * world space) dotted with the camera's screen-right. Positive = reads
 * left-to-right. Near zero the camera looks along the text (it reads up or
 * down the screen) and a hard threshold would flicker as an orbit drag wobbles
 * across it, so the flip has hysteresis: it changes only once the dot passes
 * `LABEL_FLIP_HYSTERESIS` the other way.
 *
 * Pure maths (no React), unit-tested in label-flip.test.ts.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';

/** sin(10 deg): the camera has to be 10 degrees past side-on before a label flips (or flips back). */
export const LABEL_FLIP_HYSTERESIS = Math.sin((10 * Math.PI) / 180);

/** Text planes whose normal is within ~25 degrees of vertical count as "on the floor". */
const FLAT_NORMAL_Y = 0.9;

/**
 * Next flip state from the current one and `facing` (text direction . camera
 * right, -1..1). `null` facing (not a floor text) never flips.
 */
export function readableFlip(flipped: boolean, facing: number | null): boolean {
  if (facing === null) return false;
  if (flipped) return facing < LABEL_FLIP_HYSTERESIS;
  return facing < -LABEL_FLIP_HYSTERESIS;
}

const _x = new Vector3();
const _n = new Vector3();
const _right = new Vector3();

/**
 * `facing` for a text plane whose unflipped world frame is `textWorld` (its
 * local XY is the text plane, +X the reading direction), seen by a camera with
 * orientation `cameraQuaternion`. Null when the plane is not lying flat
 * (upright labels already face the camera through `FaceCamera`).
 */
export function floorTextFacing(textWorld: Matrix4, cameraQuaternion: Quaternion): number | null {
  const e = textWorld.elements;
  _n.set(e[8]!, e[9]!, e[10]!);
  if (_n.lengthSq() === 0 || Math.abs(_n.normalize().y) < FLAT_NORMAL_Y) return null;
  _x.set(e[0]!, e[1]!, e[2]!);
  if (_x.lengthSq() === 0) return null;
  _x.normalize();
  _right.set(1, 0, 0).applyQuaternion(cameraQuaternion);
  return _x.dot(_right);
}
