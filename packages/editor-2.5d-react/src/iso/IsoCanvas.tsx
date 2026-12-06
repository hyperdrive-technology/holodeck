/**
 * 2.5D canvas: white floor, #EEE cell lines, #CCC section lines, and three
 * view modes (view-mode.ts): `iso` (orthographic, 90-degree yaw snaps), `2d`
 * (orthographic, top-down) and `3d` (perspective camera the user orbits,
 * pans and dollies). One orthographic and one perspective camera live for the
 * canvas's lifetime; `ViewCameras` makes one of them R3F's default camera
 * (raycasting, labels, export all read the default camera).
 */

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { SceneCapture, type IsoCanvasCapture } from '../export/capture';
import { OrthographicCamera, PerspectiveCamera, type Vector3Tuple } from 'three';
import type { WebGPURendererParameters } from 'three/webgpu';
import type { ContributionRegistry } from '@holodeck/sdk';
import { HolodeckStyleProvider } from '../../assets/process/style-context';
import type { HolodeckStyle } from '../../assets/process/style';
import { IsoRegistryProvider, useIsoRegistry, useIsoRegistryVersion } from '../registry/react';
import { FloorGrid } from './FloorGrid';
import { useWebGPUSupport, WebGPUMissing } from './use-webgpu';
import { createWebGPURenderer } from './webgpu-renderer';
import { cameraOffset } from './pan';
import {
  createRenderTracker,
  RenderSignal,
  RenderTrackerContext,
  renderState,
  useRevision,
} from './render-signal';
import { useViewPan } from './use-view-pan';
import {
  initialIsoPose,
  lerpPose,
  rotatePose,
  toggleTopDown,
  type IsoPose,
} from './pose';
import {
  clampZoomFor,
  effectiveViewMode,
  FLAT_FOV_DEG,
  flatFrameForPose,
  frameFromOffset,
  lerpFrame,
  orbitCameraPosition,
  orbitDistance,
  orbitFrame,
  orbitFromPose,
  ORBIT_FOV_DEG,
  clampOrbit,
  resetOrbit,
  perspectiveClip,
  prefersReducedMotion,
  viewTransition,
  VIEW_ANIM_SECONDS,
  VIEW_MODES,
  type OrbitPose,
  type PerspectiveFrame,
  type ViewMode,
} from './view-mode';

const VIEW_DISTANCE = 18;
/** Module-level so the default does not change identity every render (IsoRig effects depend on it). */
const DEFAULT_TARGET: Vector3Tuple = [0, 0, 0];
const ANIM_SECONDS = VIEW_ANIM_SECONDS;
const ORTHO_NEAR = 0.5;
const ORTHO_FAR = 4000;

/** Labels of the segmented view toggle (IsoCanvas controls and ProcessEditor's bottom bar). */
export const VIEW_MODE_LABELS: Record<ViewMode, string> = { iso: 'Iso', '2d': '2D', '3d': '3D' };

/**
 * Owns which camera is R3F's default. Both cameras are sized here on every
 * canvas resize: R3F only resizes the CURRENT default camera, and it does not
 * re-size a camera that becomes the default later (fiber's store subscription
 * only updates the viewport on a camera swap), so the inactive one would
 * come back with a stale aspect.
 */
function ViewCameras({ perspective, ortho, persp }: { perspective: boolean; ortho: OrthographicCamera; persp: PerspectiveCamera }) {
  const set = useThree((state) => state.set);
  const size = useThree((state) => state.size);
  useLayoutEffect(() => {
    ortho.left = size.width / -2;
    ortho.right = size.width / 2;
    ortho.top = size.height / 2;
    ortho.bottom = size.height / -2;
    ortho.updateProjectionMatrix();
    persp.aspect = size.width / Math.max(1, size.height);
    persp.updateProjectionMatrix();
  }, [size, ortho, persp]);
  useLayoutEffect(() => {
    set({ camera: perspective ? persp : ortho });
  }, [perspective, ortho, persp, set]);
  return null;
}

function IsoRig({
  camera,
  active,
  pose,
  zoom,
  target,
}: {
  camera: OrthographicCamera;
  /** False while the perspective camera shows (3D, or the 3D -> iso animation): place, never animate. */
  active: boolean;
  pose: IsoPose;
  zoom: number;
  target: Vector3Tuple;
}) {
  // A pose animation holds the rendered signal until it lands (render-signal.tsx).
  const tracker = useContext(RenderTrackerContext);
  const releaseHold = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseHold.current?.(), []);
  const from = useRef(pose);
  const to = useRef(pose);
  const started = useRef(0);
  const animating = useRef(false);
  const snapped = useRef(false);
  // Target the camera was last placed around. The animation start pose is
  // measured against this, not the new prop: a pan changes `target` before
  // the camera has moved, and measuring against it read as a yaw/radius jump.
  const placedAt = useRef<Vector3Tuple>(target);
  const lastPose = useRef(pose);

  useEffect(() => {
    if (!snapped.current || !active) {
      const [x, y, z] = cameraOffset(pose);
      camera.position.set(x + target[0], y + target[1], z + target[2]);
      camera.lookAt(target[0], target[1], target[2]);
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      placedAt.current = target;
      from.current = pose;
      lastPose.current = pose;
      snapped.current = true;
      animating.current = false;
      releaseHold.current?.();
      releaseHold.current = null;
      return;
    }
    // Only a pose change (rotate / 2D toggle / fit) animates. Zoom and pan
    // apply directly in useFrame so dragging stays glued to the pointer.
    if (pose === lastPose.current) return;
    lastPose.current = pose;
    if (prefersReducedMotion()) {
      animating.current = false;
      from.current = pose;
      return;
    }
    const dx = camera.position.x - placedAt.current[0];
    const dz = camera.position.z - placedAt.current[2];
    from.current = {
      yaw: dx === 0 && dz === 0 ? pose.yaw : Math.atan2(dz, dx),
      radius: Math.hypot(dx, dz),
      height: pose.height,
    };
    to.current = pose;
    started.current = performance.now();
    animating.current = true;
    releaseHold.current ??= tracker?.hold() ?? null;
  }, [pose, camera, zoom, target, tracker, active]);

  useFrame(() => {
    if (!active) return;
    camera.zoom = zoom;
    placedAt.current = target;
    if (!animating.current) {
      const [x, y, z] = cameraOffset(pose);
      camera.position.set(x + target[0], y + target[1], z + target[2]);
      camera.lookAt(target[0], target[1], target[2]);
      camera.updateProjectionMatrix();
      return;
    }
    const t = (performance.now() - started.current) / (ANIM_SECONDS * 1000);
    const next = lerpPose(from.current, to.current, t);
    const [x, y, z] = cameraOffset(next);
    camera.position.set(x + target[0], y + target[1], z + target[2]);
    camera.lookAt(target[0], target[1], target[2]);
    camera.updateProjectionMatrix();
    if (t >= 1) {
      animating.current = false;
      from.current = to.current;
      releaseHold.current?.();
      releaseHold.current = null;
    }
  });

  return null;
}

/**
 * Drives the perspective camera: the steady 3D view, and three animations
 * (view-mode.ts `lerpFrame`):
 * - enter (-> 3d): from the orthographic camera's direction at a near-flat
 *   fov to the orbit at `ORBIT_FOV_DEG`, keeping the scale at the target;
 * - exit (3d -> iso / 2d): back to the pose's direction at the flat fov,
 *   then `onExitDone` lets IsoCanvas swap to the orthographic camera;
 * - turn (holodeck#355): an orbit change the host asked to animate by bumping
 *   `animateKey` together with it (Q / E, reset view). It is an explicit
 *   request, not a guess from the size of the change, so an orbit drag (many
 *   small changes, no key bump) stays glued to the pointer.
 * The rendered-signal hold of an exit lasts until that swap has happened.
 * No damping / inertia: when no animation runs, a frame changes nothing, so
 * the rendered signal settles.
 */
function OrbitRig({
  camera,
  ortho,
  perspective,
  mode,
  pose,
  orbit,
  zoom,
  target,
  animateKey,
  dragMark,
  onTakeover,
  onExitDone,
}: {
  camera: PerspectiveCamera;
  ortho: OrthographicCamera;
  perspective: boolean;
  mode: ViewMode;
  pose: IsoPose;
  orbit: OrbitPose;
  zoom: number;
  target: Vector3Tuple;
  /** Bumped by the host together with an orbit change that should animate (see the turn animation above). */
  animateKey: number;
  /** Set by the orbit-drag callback before its orbit change commits; cleared after every commit. */
  dragMark: { current: boolean };
  /** An orbit drag took over mid-turn: the orbit it should continue from (see the takeover effect). */
  onTakeover: (orbit: OrbitPose) => void;
  onExitDone: () => void;
}) {
  const height = useThree((state) => state.size.height);
  const tracker = useContext(RenderTrackerContext);
  const releaseHold = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseHold.current?.(), []);
  const anim = useRef<{ kind: 'enter' | 'exit' | 'turn'; from: PerspectiveFrame; start: number } | null>(null);
  const current = useRef<PerspectiveFrame>(orbitFrame(orbit));
  const prevMode = useRef<ViewMode | null>(null);
  const exitDone = useRef(onExitDone);
  exitDone.current = onExitDone;
  const latest = useRef({ zoom, target, height });
  latest.current = { zoom, target, height };

  const place = useCallback(
    (frame: PerspectiveFrame) => {
      const { zoom: z, target: t, height: h } = latest.current;
      const distance = orbitDistance(z, Math.max(1, h), frame.fovDeg);
      const { near, far } = perspectiveClip(distance);
      const [x, y, zz] = orbitCameraPosition(t, frame, distance);
      camera.fov = frame.fovDeg;
      camera.near = near;
      camera.far = far;
      camera.position.set(x, y, zz);
      camera.up.set(0, 1, 0);
      camera.lookAt(t[0], t[1], t[2]);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      current.current = frame;
    },
    [camera],
  );

  useLayoutEffect(() => {
    const prev = prevMode.current;
    prevMode.current = mode;
    if (prev === null) {
      // Mounted straight into 3D (a stored preference, a render request): no animation.
      if (mode === '3d') place(orbitFrame(orbit));
      return;
    }
    const entering = prev !== '3d' && mode === '3d';
    const leaving = prev === '3d' && mode !== '3d';
    if (!entering && !leaving) return; // iso <-> 2d is the orthographic rig's job
    let from = current.current;
    if (entering && !anim.current) {
      // From wherever the orthographic camera is now, mid-rotation included.
      const t = latest.current.target;
      from = frameFromOffset([ortho.position.x - t[0], ortho.position.y - t[1], ortho.position.z - t[2]], FLAT_FOV_DEG);
    }
    if (prefersReducedMotion()) {
      anim.current = null;
      if (entering) {
        place(orbitFrame(orbit));
        // A hold from an animation this jump cut short (an exit, a turn) has nothing left to wait for.
        releaseHold.current?.();
        releaseHold.current = null;
      }
      // Leaving: the hold (if any) ends once the orthographic camera is the default again (effect below).
      if (leaving) exitDone.current();
      return;
    }
    anim.current = { kind: entering ? 'enter' : 'exit', from, start: performance.now() };
    if (entering) place(from);
    releaseHold.current ??= tracker?.hold() ?? null;
    // Only a mode change starts an animation; orbit / pose are read live in useFrame.
  }, [mode]);

  // An animated orbit change (Q / E, reset view): from wherever the camera is
  // now (mid-turn included, so a second Q continues smoothly) to the live orbit.
  const lastAnimateKey = useRef(animateKey);
  useLayoutEffect(() => {
    if (lastAnimateKey.current === animateKey) return;
    lastAnimateKey.current = animateKey;
    // Only in steady 3D: an enter animation already heads for the live orbit, an exit leaves it.
    if (mode !== '3d' || !perspective || (anim.current && anim.current.kind !== 'turn')) return;
    if (prefersReducedMotion()) {
      // useFrame places the new orbit directly. A turn this cuts short (reduced motion switched on
      // mid-turn) loses its landing, so release its hold here or the rendered signal stays pending.
      anim.current = null;
      releaseHold.current?.();
      releaseHold.current = null;
      return;
    }
    anim.current = { kind: 'turn', from: current.current, start: performance.now() };
    releaseHold.current ??= tracker?.hold() ?? null;
  }, [animateKey]);

  // An orbit change WITHOUT a key bump while a turn runs stops the turn. Two kinds:
  // - an orbit DRAG (`dragMark`, set by IsoCanvas's pan hook callback): the drag hook applies its
  //   delta to the requested orbit (the turn's destination), which would jump the camera there, so
  //   the delta is re-based on what is ON SCREEN (review of holodeck#364). `onTakeover` hands the
  //   re-based orbit back to the host; `override` shows it until that orbit arrives as a prop.
  // - anything else (fit, a host setting the orbit) is absolute: the camera goes straight there
  //   (re-basing it left Fit up to 90 degrees off home, review of holodeck#364).
  // Declared after the key effect, which runs first in the same commit; a bump that came with
  // the change (Q / E, reset) is not a takeover.
  const keyAtOrbit = useRef(animateKey);
  const orbitAtCommit = useRef(orbit);
  const override = useRef<OrbitPose | null>(null);
  const takeover = useRef(onTakeover);
  takeover.current = onTakeover;
  useLayoutEffect(() => {
    if (override.current) {
      const done = override.current.yaw === orbit.yaw && override.current.elevation === orbit.elevation;
      override.current = null;
      if (done) return;
    }
    const bumped = keyAtOrbit.current !== animateKey;
    if (bumped || anim.current?.kind !== 'turn') return;
    anim.current = null;
    releaseHold.current?.();
    releaseHold.current = null;
    if (!dragMark.current) return;
    const prev = orbitAtCommit.current;
    const shown = current.current;
    const next = clampOrbit({ yaw: shown.yaw + (orbit.yaw - prev.yaw), elevation: shown.elevation + (orbit.elevation - prev.elevation) });
    override.current = next;
    takeover.current(next);
  }, [orbit.yaw, orbit.elevation]);
  // The key and orbit as of the last commit, updated on EVERY commit (after the effect above), so
  // a bump that changed no orbit (reset view while already home) does not read as a bump later.
  useLayoutEffect(() => {
    keyAtOrbit.current = animateKey;
    orbitAtCommit.current = orbit;
    dragMark.current = false;
  });

  // The exit's hold ends once the orthographic camera is the default again.
  useEffect(() => {
    if (perspective || anim.current) return;
    releaseHold.current?.();
    releaseHold.current = null;
  }, [perspective]);

  useFrame(() => {
    if (!perspective) return;
    const a = anim.current;
    if (!a) {
      place(orbitFrame(override.current ?? orbit));
      return;
    }
    const to = a.kind === 'exit' ? flatFrameForPose(pose) : orbitFrame(orbit);
    const t = (performance.now() - a.start) / (VIEW_ANIM_SECONDS * 1000);
    if (t < 1) {
      place(lerpFrame(a.from, to, t, a.kind !== 'turn'));
      return;
    }
    place(to);
    anim.current = null;
    if (a.kind === 'exit') {
      exitDone.current();
    } else {
      releaseHold.current?.();
      releaseHold.current = null;
    }
  });

  return null;
}

export interface IsoCanvasProps {
  children?: ReactNode;
  className?: string;
  /**
   * CSS px per world unit at the look-at point. Orthographic views: the
   * frustum scale (distance is fixed). 3D: the camera distance follows from it
   * (view-mode.ts `orbitDistance`), so the same zoom keeps the same scale.
   */
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
  /** World-space look-at. Camera sits on the isometric offset from this point. */
  target?: Vector3Tuple;
  /**
   * Enables panning: left drag on unclaimed canvas (see `claimPointer`),
   * right / middle drag, two-finger trackpad scroll, Shift + wheel. Wheel and
   * pinch zoom also keep the point under the cursor fixed when this is set.
   * Mapping and math: use-view-pan.ts / pan.ts.
   */
  onTargetChange?: (target: Vector3Tuple) => void;
  /** Pan with any button even when a scene handler claimed the press (Space held). */
  forcePan?: boolean;
  pose?: IsoPose;
  onPoseChange?: (pose: IsoPose) => void;
  /**
   * `iso` | `2d` | `3d` (view-mode.ts). Controlled when set, else internal
   * (default: whatever the pose is, i.e. `iso`). `iso` and `2d` are both the
   * orthographic camera and the POSE decides between them (radius 0 = 2D);
   * a controlled `iso` / `2d` that disagrees with the pose toggles the pose
   * through `onPoseChange`. `3d` switches to the perspective free camera.
   * Mode switches go through `switchViewMode` and animate (not with
   * `prefers-reduced-motion`).
   */
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
  /** 3D camera direction around `target`. Controlled when set, else internal (set from the pose on each switch to 3D). */
  orbit?: OrbitPose;
  onOrbitChange?: (orbit: OrbitPose) => void;
  /**
   * Bump (any new value) in the same update as an `orbit` change to animate
   * the camera to the new orbit instead of jumping: Q / E turns and "reset
   * view" (holodeck#355). Drags never bump it, so they stay glued to the
   * pointer. Instant under `prefers-reduced-motion`; the rendered signal is
   * held until the turn lands. IsoCanvas's own "reset view" button does this
   * itself.
   */
  orbitAnimationKey?: number;
  /** Hide the view toggle (Iso | 2D | 3D) and rotate / reset buttons. Snapshot renders turn this off. */
  showControls?: boolean;
  /** Idle cursor. While a pan is in progress the canvas shows `grabbing`. */
  cursor?: string;
  showGrid?: boolean;
  /** Style tokens for code-built parts inside the canvas. Default: `HOLODECK_STYLE`. */
  holodeckStyle?: HolodeckStyle;
  /** Registry for hooks inside the canvas. Default: the one from context, else the built-ins. */
  registry?: ContributionRegistry;
  /**
   * Content revision for the rendered signal (render-signal.tsx). Bump it whenever
   * anything that changes the picture changes; `ProcessEditor` does. When omitted,
   * IsoCanvas derives one from its own inputs (zoom, target, pose, style, grid,
   * registry contents, canvas dimensions and `children` identity), so a re-render with new children counts
   * as a new revision.
   * A supplied revision covers content; readiness also waits for the current
   * canvas dimensions and registry version, even if that revision stays fixed.
   */
  revision?: number;
  /** Holds the rendered signal (e.g. while the host has not fitted the view yet). */
  holdRender?: boolean;
  /**
   * Called after a presented frame shows `revision` with every HolodeckModel
   * GLB loaded (including direct children in `Suspense fallback={null}`) and no
   * camera animation running. Hosts with custom loaders must keep `holdRender`
   * true until those models mount. Also mirrored as `data-holodeck-rendered` and
   * `data-render-state` on the canvas container.
   */
  onRendered?: (revision: number) => void;
  /**
   * Tiled PNG export of what this canvas shows (export/capture.tsx). Call
   * `capture()` only after the rendered signal reports the current revision;
   * `ProcessEditorHandle.exportImage` does that wait for you.
   */
  captureRef?: Ref<IsoCanvasCapture | null>;
}

export function IsoCanvas({
  children,
  className,
  zoom = 42,
  onZoomChange,
  target = DEFAULT_TARGET,
  onTargetChange,
  forcePan = false,
  pose: poseProp,
  onPoseChange,
  viewMode: viewModeProp,
  onViewModeChange,
  orbit: orbitProp,
  onOrbitChange,
  orbitAnimationKey = 0,
  showControls = true,
  cursor,
  showGrid = true,
  holodeckStyle,
  registry: registryProp,
  revision: revisionProp,
  holdRender = false,
  onRendered,
  captureRef,
}: IsoCanvasProps) {
  const contextRegistry = useIsoRegistry();
  const registry = registryProp ?? contextRegistry;
  const registryVersion = useIsoRegistryVersion(registry);
  const home = useMemo(() => initialIsoPose(VIEW_DISTANCE), []);
  const [poseInternal, setPoseInternal] = useState<IsoPose>(home);
  const pose = poseProp ?? poseInternal;
  const setPose = onPoseChange ?? setPoseInternal;
  // Applied view mode (iso / 2d defer to the pose). A controlled `viewMode`
  // is a request: the effect below runs the same transition as the buttons.
  const [applied, setApplied] = useState<ViewMode>(() => viewModeProp ?? 'iso');
  const mode = effectiveViewMode(applied, pose);
  const [orbitInternal, setOrbitInternal] = useState<OrbitPose>(() => orbitFromPose(pose));
  const orbit = orbitProp ?? orbitInternal;
  const setOrbit = onOrbitChange ?? setOrbitInternal;
  const orbitDragMark = useRef(false);
  // The built-in "reset view" button's own animation requests, added to the host's key.
  const [ownTurns, setOwnTurns] = useState(0);
  // The perspective camera shows in 3D and during the 3D -> iso / 2D animation
  // (`exiting`, cleared by OrbitRig when it lands). Adjusted while rendering
  // (React's "storing information from previous renders" pattern), so the
  // first frame after the switch already knows.
  const [prevMode, setPrevMode] = useState(mode);
  const [exiting, setExiting] = useState(false);
  if (prevMode !== mode) {
    setPrevMode(mode);
    // Into 3D: perspective anyway. Out of 3D: animate out. iso <-> 2D while
    // an exit is still animating: keep it (OrbitRig retargets to the new pose).
    if (mode === '3d') setExiting(false);
    else if (prevMode === '3d') setExiting(true);
  }
  const perspective = mode === '3d' || exiting;
  const onExitDone = useCallback(() => setExiting(false), []);
  const [cameras] = useState(() => ({
    ortho: new OrthographicCamera(-1, 1, 1, -1, ORTHO_NEAR, ORTHO_FAR),
    persp: new PerspectiveCamera(ORBIT_FOV_DEG, 1, 0.1, 4000),
  }));
  const transition = (next: ViewMode, notify: boolean) => {
    const t = viewTransition({ mode, pose, orbit }, zoom, next, home);
    setApplied(next);
    if (t.pose) setPose(t.pose);
    if (t.orbit) setOrbit(t.orbit);
    if (t.zoom !== undefined) onZoomChange?.(t.zoom);
    if (notify && next !== mode) onViewModeChange?.(next);
  };
  const transitionRef = useRef(transition);
  transitionRef.current = transition;
  // Controlled `viewMode` changes go through the same conversion as the buttons
  // (orbit from the current pose, snap back to a pose, zoom clamp).
  useEffect(() => {
    if (viewModeProp && viewModeProp !== mode) transitionRef.current(viewModeProp, false);
  }, [viewModeProp, mode]);
  const switchMode = (next: ViewMode) => {
    if (next !== mode) transition(next, true);
  };
  const webgpu = useWebGPUSupport();
  const container = useRef<HTMLDivElement>(null);
  const [tracker] = useState(createRenderTracker);
  const targetKey = target.join(',');
  const [dimensions, setDimensions] = useState('');
  // Even a host-supplied content revision needs a local identity for canvas
  // size and live registry changes. With a controlled revision, children are
  // covered by that revision (their JSX identity changes on host reports too).
  const identity = useRevision([revisionProp ?? children, zoom, targetKey, pose, mode, orbit, perspective, holodeckStyle, showGrid, registry, registryVersion, dimensions, holdRender]);
  const revision = revisionProp ?? identity;
  const [renderedRevision, setRenderedRevision] = useState<number | null>(null);
  const [renderedIdentity, setRenderedIdentity] = useState<number | null>(null);
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;
  const reportRendered = useCallback((done: number) => {
    setRenderedIdentity(done);
    setRenderedRevision(revision);
    onRenderedRef.current?.(revision);
  }, [revision]);
  const { onPointerDown, panning, orbiting } = useViewPan(container, {
    zoom,
    target,
    pose,
    onTargetChange,
    onZoomChange,
    forcePan,
    mode,
    orbit,
    onOrbitChange: (o) => {
      // Tells OrbitRig this orbit change is a drag (re-based if it lands mid-turn).
      orbitDragMark.current = true;
      setOrbit(o);
    },
  });

  return (
    <div
      ref={container}
      className={className}
      data-iso-target={target.map((v) => v.toFixed(3)).join(',')}
      data-panning={panning ? 'true' : 'false'}
      data-orbiting={orbiting ? 'true' : 'false'}
      data-view-mode={mode}
      data-projection={perspective ? 'perspective' : 'orthographic'}
      data-orbit={`${orbit.yaw.toFixed(4)},${orbit.elevation.toFixed(4)}`}
      data-holodeck-revision={revision}
      data-holodeck-rendered={renderedRevision ?? ''}
      data-render-state={webgpu === 'pending' ? 'pending' : renderState(identity, renderedIdentity, webgpu === 'ready')}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: '#fff',
        cursor: panning || orbiting ? 'grabbing' : cursor,
        // Trackpad gestures belong to the canvas, not to page scroll / overscroll navigation.
        touchAction: 'none',
        overscrollBehavior: 'contain',
      }}
      onPointerDown={onPointerDown}
    >
      {webgpu === 'missing' ? <WebGPUMissing /> : null}
      {webgpu === 'ready' ? (
      <Canvas
        orthographic
        flat
        dpr={[1, 2]}
        gl={(props) => createWebGPURenderer(props as WebGPURendererParameters)}
        style={{ width: '100%', height: '100%', background: '#fff' }}
      >
        <color attach="background" args={['#ffffff']} />
        <ViewCameras perspective={perspective} ortho={cameras.ortho} persp={cameras.persp} />
        <RenderTrackerContext.Provider value={tracker}>
        <RenderSignal revision={identity} hold={holdRender} dimensions={dimensions} onDimensions={setDimensions} onRendered={reportRendered} />
        <IsoRig camera={cameras.ortho} active={!perspective} pose={pose} zoom={zoom} target={target} />
        <OrbitRig
          camera={cameras.persp}
          ortho={cameras.ortho}
          perspective={perspective}
          mode={mode}
          pose={pose}
          orbit={orbit}
          zoom={zoom}
          target={target}
          animateKey={orbitAnimationKey + ownTurns}
          dragMark={orbitDragMark}
          onTakeover={setOrbit}
          onExitDone={onExitDone}
        />
        {captureRef ? <SceneCapture captureRef={captureRef} /> : null}
        {/* Key from the camera-right so the leftmost tank segment is
            darkest, the right is a bit lighter, and the interior back
            wall (facing the key) stays near-white. Ambient 0.5 is the
            Arcentry default — 1.0 flattened the gradient. */}
        <ambientLight color="#ffffff" intensity={0.5} />
        <directionalLight color="#ffffff" intensity={1} position={[50, 50, 30]} />
        <directionalLight color="#ffffff" intensity={0.2} position={[-50, 50, -30]} />
        {/* Sit the floor slightly below y=0 so pipe undersides don't
            z-fight the plane (that read as a thin shade band only
            where the tube kissed the ground). */}
        {showGrid ? <FloorGrid /> : null}
        {/* Providers go INSIDE the Canvas: R3F renders a separate React root,
            so context set outside does not reach these children. */}
        <IsoRegistryProvider registry={registry}>
          {holodeckStyle ? <HolodeckStyleProvider style={holodeckStyle}>{children}</HolodeckStyleProvider> : children}
        </IsoRegistryProvider>
        </RenderTrackerContext.Provider>
      </Canvas>
      ) : null}
      {showControls ? <div
        style={{
          position: 'absolute',
          right: 12,
          bottom: 12,
          display: 'flex',
          gap: 6,
          font: '12px/1 system-ui, sans-serif',
        }}
      >
        <div role="group" aria-label="View" style={{ display: 'flex' }}>
          {VIEW_MODES.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              data-view={m}
              title={m === '3d' ? '3D: drag to orbit, right-drag or Shift+drag to pan, wheel to dolly' : undefined}
              onClick={() => switchMode(m)}
              style={{ fontWeight: mode === m ? 600 : 400 }}
            >
              {VIEW_MODE_LABELS[m]}
            </button>
          ))}
        </div>
        {mode === '3d' ? (
          // Rotation in 3D is a drag; "reset view" goes back to the direction 3D was entered from.
          <button
            type="button"
            onClick={() => {
              setOwnTurns((n) => n + 1);
              setOrbit(resetOrbit(orbit, pose));
            }}
          >
            reset view
          </button>
        ) : (
          <>
            <button type="button" onClick={() => setPose(rotatePose(pose, 1))}>
              rotate left
            </button>
            <button type="button" onClick={() => setPose(rotatePose(pose, -1))}>
              rotate right
            </button>
          </>
        )}
      </div> : null}
    </div>
  );
}
