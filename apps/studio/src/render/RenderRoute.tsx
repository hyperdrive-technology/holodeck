/**
 * `/render`: one document, drawn once, no chrome (no palette, inspector,
 * live values or provider data: params are exactly what the document says).
 * For headless capture by `@holodeck/mcp` `scene_render`.
 *
 * Signals for the capturing host (wait on these, never sleep):
 * - root `data-render-input`: `missing` | `invalid` | `ok`;
 * - when `ok`, the engine's `[data-testid="process-editor"]` carries
 *   `data-render-state` (`pending` | `ready` | `unsupported` without WebGPU).
 * Problems with the input are listed in `[data-testid="render-problems"]`.
 *
 * An optional view (`RENDER_VIEW_GLOBAL`, holodeck#354: mode, direction, 3D
 * elevation / distance) mounts the editor straight in that mode and fits it
 * from that direction; without one the picture is the iso home view.
 *
 * Discrete parts (`holodeck.physics.part`) are simulated before the one
 * drawing: a fixed `RENDER_SIM_PREROLL_SECONDS` of fixed steps, then paused,
 * so the same document always renders the same cartons in the same places
 * (deterministic). The editor mounts only once that world is ready, so the
 * rendered signal never reports a frame without them.
 *
 * A model input (`data-render-input="model"`, `blender_preview`) draws one GLB
 * as a data-only part in a one-object scene, on a fresh registry holding only
 * the editor built-ins plus that part: the host's packages are not involved,
 * and the look is the default theme's, as for any library part.
 */

import { HOLODECK_KINDS, type ContributionRegistry } from '@holodeck/sdk';
import { createIsoRegistryWithBuiltins, GRID_CELL_SIZE, ISO_ENGINE_ID, ProcessEditor } from '@holodeck/editor-2.5d-react';
import { useMemo } from 'react';
import { useIsoSimulation } from '@holodeck/library-discrete';
import type { EditorViewRequest, IsoPartDefinition, IsoSceneFile } from '@holodeck/editor-2.5d-react';
import { useStudio } from '../studio-context';
import { readRenderInput, RENDER_INPUT_GLOBAL, type RenderModel } from './render-input';

const noop = () => {};

/** Simulated seconds before a render of a scene with discrete parts (the first carton reaches the stop at ~20 s; the queue builds behind it). */
export const RENDER_SIM_PREROLL_SECONDS = 30;

/** Part id of the model being previewed (only ever in the preview's own registry). */
export const RENDER_MODEL_PART_ID = 'holodeck.render:model';

/** The registry and one-object scene that draw `model` (exported for tests). */
export function modelScene(model: RenderModel): { registry: ContributionRegistry; scene: IsoSceneFile } {
  const registry = createIsoRegistryWithBuiltins();
  const part: IsoPartDefinition = {
    id: RENDER_MODEL_PART_ID,
    label: model.label,
    footprint: { ...model.footprint },
    params: {},
    // Data-only part (no component): DataPart draws the GLB styled by the theme.
    model: model.url,
    defaults: { height: model.height },
    hideInPalette: true,
  };
  registry.install({ id: 'holodeck.render-model', version: '1.0.0', label: 'Model preview', contributions: { [HOLODECK_KINDS.isoPart]: [part] } });
  return { registry, scene: { id: 'render-model', name: model.label, gridCellSize: GRID_CELL_SIZE, objects: [{ id: 'model', object: RENDER_MODEL_PART_ID, x: 0, y: 0 }] } };
}

function ModelRender({ model, view, root }: { model: RenderModel; view?: EditorViewRequest; root: Record<string, string> }) {
  const { registry, scene } = useMemo(() => modelScene(model), [model]);
  return (
    <div {...root} data-render-input="model">
      <ProcessEditor scene={scene} onChange={noop} mode="run" chrome="canvas" registry={registry} viewMode={view?.mode} homeView={view} />
    </div>
  );
}

export function RenderRoute({ input: given }: { input?: Record<string, unknown> } = {}) {
  const { host } = useStudio();
  // Read once: the host sets the global before the app loads and never changes it.
  const input = useMemo(() => readRenderInput(host, given), [host, given]);
  const root = { 'data-testid': 'render', 'data-render-input': input.kind, className: 'relative flex h-full w-full flex-1 overflow-hidden bg-white' };
  if (input.kind === 'model') return <ModelRender model={input.model} view={input.view} root={root} />;
  if (input.kind === 'missing') {
    return (
      <div {...root}>
        <p role="status" className="m-auto p-6 text-sm text-muted-foreground">
          Nothing to render: set <code>window.{RENDER_INPUT_GLOBAL}</code> to a holodeck.document.v1 before the page loads.
        </p>
      </div>
    );
  }
  const problems = input.kind === 'invalid' ? input.problems : input.document.engine !== ISO_ENGINE_ID ? [`engine: no viewer for "${input.document.engine}"`] : [];
  if (input.kind === 'invalid' || problems.length) {
    return (
      <div {...root} data-render-input="invalid">
        <ul data-testid="render-problems" role="alert" className="m-auto list-disc p-6 text-sm text-destructive">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    );
  }
  return <DocumentRender scene={(input.document as { body: IsoSceneFile }).body} view={input.view} registry={host.registry} root={root} />;
}

/**
 * `view` (RENDER_VIEW_GLOBAL, holodeck#354): the editor mounts straight into
 * its mode (`viewMode`, no animation) and fits from its direction (`homeView`).
 */
function DocumentRender({ scene, view, registry, root }: { scene: IsoSceneFile; view?: EditorViewRequest; registry: ContributionRegistry; root: Record<string, string> }) {
  const sim = useIsoSimulation({ objects: scene.objects, registry, preroll: RENDER_SIM_PREROLL_SECONDS, startPaused: true });
  const waiting = sim.active && !sim.world;
  return (
    <div {...root} data-render-simulation={sim.active ? (sim.world ? 'ready' : 'pending') : 'none'}>
      {waiting ? null : (
        <ProcessEditor scene={scene} onChange={noop} mode="run" chrome="canvas" registry={registry} metrics={sim.metrics} sceneChildren={sim.layer} viewMode={view?.mode} homeView={view} />
      )}
    </div>
  );
}
