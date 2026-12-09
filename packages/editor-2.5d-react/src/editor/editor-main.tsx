import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PROCESS_SCENE } from '../iso/load-process-scene';
import type { IsoSceneFile } from '../iso/scene';
import { emptyScene } from './editor-state';
import type { EditorCamera } from './camera';
import { ProcessEditor, type ProcessEditorHandle, type ProcessEditorProps } from './ProcessEditor';
import { imageAspect, setImageAspect } from '../objects/image-aspect';
import { isViewMode, type ViewMode } from '../iso/view-mode';
import { HOLODECK_KINDS } from '@holodeck/sdk';
import { createIsoRegistryWithBuiltins } from '../registry/default';
import type { IsoPartDefinition, IsoPartProps } from '../registry/types';

const root = document.getElementById('root');
if (!root) {
  throw new Error('missing #root');
}

/** `?scene=routing`: three tanks in a row (middle one is the obstacle) for the auto-route browser test. */
const params = new URLSearchParams(window.location.search);

/** `?scene=editing`: three tanks on a row plus a valve, for the E3 editing-UX browser test. */
function editingScene(): IsoSceneFile {
  return {
    ...emptyScene('editing'),
    objects: [
      { id: 'tank-a', object: 'tank', x: 0, y: 0, height: 3.05, params: { level: 0.6 } },
      { id: 'tank-b', object: 'tank', x: 6, y: 0, height: 3.05, params: { level: 0.3 } },
      { id: 'tank-c', object: 'tank', x: 12, y: 0, height: 3.05, params: { level: 0.8 } },
      { id: 'valve-a', object: 'valve', x: 6, y: 6 },
    ],
  };
}

/**
 * `?scene=follow`: drag-and-drop building (pipes follow a dragged vessel).
 * Tank a's east port feeds tank b's west port through a valve; tank c stands
 * south of b as an obstacle the re-route has to go around, and tank w walls
 * off cell (8, 9) so b's west port cannot be reached at (10, 9).
 */
function followScene(): IsoSceneFile {
  return {
    ...emptyScene('follow'),
    objects: [
      { id: 'tank-a', object: 'tank', x: 0, y: 0, height: 3.05, params: { level: 0.6 } },
      { id: 'tank-b', object: 'tank', x: 10, y: 0, height: 3.05, params: { level: 0.3 } },
      { id: 'pipe-1', object: 'pipe', x: 1, y: 0, toX: 9, toY: 0, band: '#e74c3c', attach: { from: { object: 'tank-a', port: 'east' }, to: { object: 'tank-b', port: 'west' } } },
      { id: 'valve-1', object: 'valve', x: 4, y: 0, onPipe: 'pipe-1', at: 0.375 },
      { id: 'tank-c', object: 'tank', x: 5, y: 4, height: 3.05, params: { level: 0.8 } },
      { id: 'tank-w', object: 'tank', x: 7, y: 9, height: 3.05, params: { level: 0.5 } },
    ],
  };
}

/**
 * `?scene=palette`: tank a with a pipe stub on its east port ending free at
 * (6, 0), for dragging a tank from the palette onto that free end.
 */
function paletteScene(): IsoSceneFile {
  return {
    ...emptyScene('palette'),
    objects: [
      { id: 'tank-a', object: 'tank', x: 0, y: 0, height: 3.05, params: { level: 0.6 } },
      { id: 'stub', object: 'pipe', x: 1, y: 0, toX: 6, toY: 0, band: '#e74c3c' },
      { id: 'tank-c', object: 'tank', x: 4, y: 5, height: 3.05, params: { level: 0.4 } },
    ],
  };
}

/**
 * `?scene=cutaway[&vessel=<part id>]`: one vessel (default `tank`; `mixer`, or
 * any vessel part) alone at the origin, for the cutaway-faces-the-camera
 * browser test (cutaway-facing-render.test.ts).
 */
function cutawayScene(): IsoSceneFile {
  const vessel = params.get('vessel') ?? 'tank';
  return {
    ...emptyScene('cutaway'),
    objects: [{ id: 'vessel', object: vessel, x: 0, y: 0, params: { level: 0.6 } }],
  };
}

/**
 * `?scene=flat`: a large, flat plant (a 36 x 36 floor pad) with a red 2 x 2
 * marker pad at each corner and one tank in the middle, for the 3D
 * fit-to-scene browser test (holodeck#356): every marker must be in frame.
 */
function flatScene(): IsoSceneFile {
  const red = { fill: '#ff0000', outline: '#ff0000' };
  return {
    ...emptyScene('flat'),
    objects: [
      { id: 'pad', object: 'area', x: 0, y: 0, width: 36, height: 36 },
      { id: 'nw', object: 'area', x: -17, y: -17, width: 2, height: 2, params: red },
      { id: 'ne', object: 'area', x: 17, y: -17, width: 2, height: 2, params: red },
      { id: 'sw', object: 'area', x: -17, y: 17, width: 2, height: 2, params: red },
      { id: 'se', object: 'area', x: 17, y: 17, width: 2, height: 2, params: red },
      { id: 'tank-1', object: 'tank', x: 0, y: 0, height: 3.05, params: { level: 0.5 } },
    ],
  };
}

/**
 * `?scene=resize`: one resizable column (`test:column`, radius / height
 * handles) at the origin, for the 3D height-handle drag browser test
 * (holodeck#357). The built-in tank has no resize handles; installed vessels do.
 */
function resizeScene(): IsoSceneFile {
  return { ...emptyScene('resize'), objects: [{ id: 'column-1', object: 'test:column', x: 0, y: 0, params: { r: 1, h: 3 } }] };
}

function Column({ params: p }: IsoPartProps) {
  const r = Number(p.r ?? 1);
  const h = Number(p.h ?? 3);
  return (
    <mesh position={[0, h / 2, 0]}>
      <cylinderGeometry args={[r, r, h, 32]} />
      <meshStandardMaterial color="#d8d8d8" />
    </mesh>
  );
}

const COLUMN: IsoPartDefinition = {
  id: 'test:column',
  label: 'Column',
  footprint: { w: 2, h: 2 },
  params: {
    r: { type: 'number', label: 'Radius', default: 1, min: 0.25, max: 8, step: 0.01 },
    h: { type: 'number', label: 'Height', default: 3, min: 0.5, max: 40, step: 0.01 },
  },
  resize: { radius: 'r', height: 'h' },
  footprintOf: (p) => {
    const d = Math.max(1, Math.round(Number(p.params?.r ?? 1) * 2));
    return { w: d, h: d };
  },
  component: Column,
};

const registry = (() => {
  if (params.get('scene') !== 'resize') return undefined;
  const r = createIsoRegistryWithBuiltins();
  r.install({ id: 'editor-harness', version: '1', contributions: { [HOLODECK_KINDS.isoPart]: [COLUMN] } });
  return r;
})();

/**
 * `?image=<url>`: add an `image` placement (width 2, `height` from
 * `?imageHeight=`, default 0 = keep the loaded aspect) at grid (3, -10), for
 * the late-aspect refit browser test (holodeck#108 / #127).
 */
function withImage(scene: IsoSceneFile): IsoSceneFile {
  const src = params.get('image');
  if (!src) return scene;
  const height = Number(params.get('imageHeight') ?? 0);
  return { ...scene, objects: [...scene.objects, { id: 'image-1', object: 'image', x: 3, y: -10, params: { src, width: 2, height } }] };
}

function initialScene(): IsoSceneFile {
  return withImage(baseScene());
}

function baseScene(): IsoSceneFile {
  if (params.get('scene') === 'editing') return editingScene();
  if (params.get('scene') === 'follow') return followScene();
  if (params.get('scene') === 'palette') return paletteScene();
  if (params.get('scene') === 'cutaway') return cutawayScene();
  if (params.get('scene') === 'flat') return flatScene();
  if (params.get('scene') === 'resize') return resizeScene();
  if (params.get('scene') !== 'routing') {
    return PROCESS_SCENE;
  }
  return {
    ...emptyScene('routing'),
    objects: [
      { id: 'tank-1', object: 'tank', x: 0, y: 0, height: 3.05, params: { level: 0.6 } },
      { id: 'tank-2', object: 'tank', x: 6, y: 0, height: 3.05, params: { level: 0.3 } },
      { id: 'tank-3', object: 'tank', x: 12, y: 0, height: 3.05, params: { level: 0.8 } },
    ],
  };
}

type HostWindow = {
  __scene: IsoSceneFile;
  /** Every onCameraChange report, oldest first. */
  __cameras: EditorCamera[];
  /** Every onPlaced id. */
  __placed: string[];
  /** Host-side tool arm (holodeck#100 `placing`), set from Playwright. */
  __setPlacing?: (partId: string | null) => void;
  /** The host's current `placing` (what onPlacingChange last reported / __setPlacing set). */
  __placing?: string | null;
  /** The editor's imperative handle (dispatch / getState / getCamera). */
  __editor?: ProcessEditorHandle | null;
  /** Every onViewModeChange report, oldest first. */
  __viewModes: ViewMode[];
  /** Host-side view request (the `viewMode` prop), set from Playwright. */
  __setViewMode?: (mode: ViewMode | undefined) => void;
  /** The shared image-aspect store, so a test can record an aspect "loaded elsewhere". */
  __setImageAspect?: typeof setImageAspect;
  __imageAspect?: typeof imageAspect;
};

function Host() {
  const [scene, setScene] = useState(initialScene);
  const [placing, setPlacing] = useState<string | null | undefined>(undefined);
  // `?view=iso|2d|3d`: the requested view mode (holodeck view-3d lane).
  const [viewMode, setViewMode] = useState<ViewMode | undefined>(() => {
    const v = params.get('view');
    return isViewMode(v) ? v : undefined;
  });
  const w = window as unknown as HostWindow;
  // Test hooks: the committed scene and host callbacks, readable from Playwright.
  w.__scene = scene;
  w.__cameras ??= [];
  w.__placed ??= [];
  w.__viewModes ??= [];
  w.__setViewMode = setViewMode;
  w.__setPlacing = setPlacing;
  w.__placing = placing;
  w.__setImageAspect = setImageAspect;
  w.__imageAspect = imageAspect;
  // `?mode=run`: the read-only host mode (pan browser test).
  const mode = params.get('mode') === 'run' ? 'run' : 'edit';
  // `?chrome=canvas`: Studio-style canvas only (holodeck#100).
  const chrome = (params.get('chrome') ?? undefined) as ProcessEditorProps['chrome'];
  // `?camera=<json>`: open on a stored camera instead of fitting.
  const cameraParam = params.get('camera');
  const [camera, setCamera] = useState<EditorCamera | undefined>(() => (cameraParam ? (JSON.parse(cameraParam) as EditorCamera) : undefined));
  // `?echoCamera=1`: hand every reported camera back as the `camera` prop, as Studio does.
  const echoCamera = params.get('echoCamera') === '1';
  return (
    <ProcessEditor
      scene={scene}
      onChange={setScene}
      registry={registry}
      mode={mode}
      chrome={chrome}
      camera={camera}
      onCameraChange={(c) => {
        w.__cameras.push(c);
        if (echoCamera) setCamera(c);
      }}
      placing={placing}
      onPlacingChange={setPlacing}
      onPlaced={(p) => w.__placed.push(p.id)}
      viewMode={viewMode}
      onViewModeChange={(m) => {
        w.__viewModes.push(m);
        setViewMode(m);
      }}
      editorRef={(handle) => {
        w.__editor = handle;
      }}
    />
  );
}

createRoot(root).render(<Host />);
