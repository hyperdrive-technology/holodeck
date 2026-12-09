/** The headless capture route: input validation and the run-mode canvas (ProcessEditor stubbed, as in EmbedRoute.test). */
import type { HolodeckHost } from '@holodeck/sdk';
import type { IsoPartDefinition, ProcessEditorProps } from '@holodeck/editor-2.5d-react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIsoDocument } from '../documents/new-document';
import { createStudioHost } from '../host/studio-host';
import { StudioProvider, type StudioServices } from '../studio-context';
import { NO_CHANNEL, withPart } from '../test-support';
import { HOLODECK_KINDS } from '@holodeck/sdk';
import { modelScene, RENDER_MODEL_PART_ID, RENDER_SIM_PREROLL_SECONDS, RenderRoute } from './RenderRoute';
import { createPackagingLineDocument } from '../samples/packaging-line';
import { withRequires } from '../host/document-checks';
import { readRenderInput, RENDER_INPUT_GLOBAL, RENDER_MODEL_FORMAT, RENDER_VIEW_GLOBAL } from './render-input';

const editor = vi.hoisted(() => ({ props: null as ProcessEditorProps | null }));

vi.mock('@holodeck/editor-2.5d-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@holodeck/editor-2.5d-react')>();
  function StubEditor(props: ProcessEditorProps) {
    editor.props = props;
    return <div data-testid="process-editor" data-host-mode={props.mode} data-object-count={props.scene.objects.length} />;
  }
  return { ...actual, ProcessEditor: StubEditor };
});

let host: HolodeckHost;
beforeAll(async () => {
  host = await createStudioHost();
});
beforeEach(() => {
  editor.props = null;
});

const services = () => ({ host, channel: NO_CHANNEL }) as unknown as StudioServices;
const mount = (input: Record<string, unknown>) =>
  render(
    <StudioProvider services={services()}>
      <RenderRoute input={input} />
    </StudioProvider>,
  );

function plant() {
  const doc = createIsoDocument('Plant', 'plant-1');
  doc.body = withPart(doc.body, host.registry, 'tank').scene;
  return doc;
}

describe('readRenderInput', () => {
  it('missing, invalid (every problem) and ok', () => {
    expect(readRenderInput(host, {})).toEqual({ kind: 'missing' });
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: null })).toEqual({ kind: 'missing' });
    const bad = readRenderInput(host, { [RENDER_INPUT_GLOBAL]: { format: 'holodeck.document.v1' } });
    expect(bad.kind).toBe('invalid');
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: 'junk' })).toMatchObject({ kind: 'invalid', problems: ['document: must be a JSON object'] });
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: plant() })).toMatchObject({ kind: 'ok' });
  });

  it('a model input (blender_preview) is checked field by field', () => {
    const model = { format: RENDER_MODEL_FORMAT, url: '/__holodeck_mcp__/model.glb', footprint: { w: 2, h: 1 }, height: 1.5 };
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: model })).toEqual({
      kind: 'model',
      model: { url: '/__holodeck_mcp__/model.glb', footprint: { w: 2, h: 1 }, height: 1.5, label: 'Model' },
    });
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: { ...model, label: 'Mixer' } })).toMatchObject({ kind: 'model', model: { label: 'Mixer' } });
    // Only same-origin paths: no scheme, no protocol-relative host, no "..".
    for (const url of ['https://example.com/x.glb', '//example.com/x.glb', 'data:model/gltf-binary;base64,AA', 'model.glb', '/a/../b.glb', '/a b.glb', 42]) {
      const read = readRenderInput(host, { [RENDER_INPUT_GLOBAL]: { ...model, url } });
      expect(read, String(url)).toMatchObject({ kind: 'invalid', problems: [expect.stringMatching(/^url:/)] });
    }
    const bad = readRenderInput(host, { [RENDER_INPUT_GLOBAL]: { format: RENDER_MODEL_FORMAT, url: '/m.glb', footprint: { w: 0, h: 1e9 }, height: Number.NaN, label: 'x'.repeat(201) } });
    expect(bad).toMatchObject({ kind: 'invalid' });
    expect(bad.kind === 'invalid' && bad.problems.map((p) => p.split(':')[0])).toEqual(['footprint', 'height', 'label']);
  });

  it('reads an optional view (holodeck#354) next to a document or a model', () => {
    const view = { mode: '3d', yaw: 2, elevation: 0.5, distance: 30 };
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: plant(), [RENDER_VIEW_GLOBAL]: view })).toMatchObject({ kind: 'ok', view });
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: plant(), [RENDER_VIEW_GLOBAL]: null })).not.toHaveProperty('view');
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: plant() })).not.toHaveProperty('view');
    const model = { format: RENDER_MODEL_FORMAT, url: '/m.glb', footprint: { w: 1, h: 1 }, height: 1 };
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: model, [RENDER_VIEW_GLOBAL]: { mode: '2d' } })).toMatchObject({ kind: 'model', view: { mode: '2d' } });
  });

  it('a bad view is invalid with every problem, after the document\'s own', () => {
    const read = readRenderInput(host, { [RENDER_INPUT_GLOBAL]: plant(), [RENDER_VIEW_GLOBAL]: { mode: 'iso', elevation: 0.5, distance: -2 } });
    expect(read).toMatchObject({ kind: 'invalid' });
    expect(read.kind === 'invalid' && read.problems.map((p) => p.split(':')[0])).toEqual(['view.distance', 'view.elevation', 'view.distance']);
    const both = readRenderInput(host, { [RENDER_INPUT_GLOBAL]: 'junk', [RENDER_VIEW_GLOBAL]: 'side' });
    expect(both).toEqual({ kind: 'invalid', problems: ['document: must be a JSON object', 'view: must be an object'] });
    // Nothing to draw: a view alone is still "missing".
    expect(readRenderInput(host, { [RENDER_VIEW_GLOBAL]: { mode: '3d' } })).toEqual({ kind: 'missing' });
  });

  it('refuses a document with credentials in a connection, like an import', () => {
    const doc = { ...plant(), connections: [{ id: 'api', provider: 'holodeck.http', config: { url: 'https://u:p@example.com/x' } }] };
    expect(readRenderInput(host, { [RENDER_INPUT_GLOBAL]: doc }).kind).toBe('invalid');
  });
});

describe('RenderRoute', () => {
  it('without input says what to set and renders no canvas', () => {
    mount({});
    expect(screen.getByTestId('render')).toHaveAttribute('data-render-input', 'missing');
    expect(screen.queryByTestId('process-editor')).toBeNull();
  });

  it('lists the problems of an invalid document', () => {
    mount({ [RENDER_INPUT_GLOBAL]: { format: 'holodeck.document.v1', id: 'x' } });
    expect(screen.getByTestId('render')).toHaveAttribute('data-render-input', 'invalid');
    expect(screen.getByTestId('render-problems').children.length).toBeGreaterThan(0);
    expect(editor.props).toBeNull();
  });

  it('draws a model input as one data-only part on its own registry, not the host\'s', () => {
    mount({ [RENDER_INPUT_GLOBAL]: { format: RENDER_MODEL_FORMAT, url: '/__holodeck_mcp__/model.glb', footprint: { w: 3, h: 2 }, height: 1.2, label: 'Mixer' } });
    expect(screen.getByTestId('render')).toHaveAttribute('data-render-input', 'model');
    expect(editor.props).toMatchObject({ mode: 'run', chrome: 'canvas' });
    expect(editor.props?.registry).not.toBe(host.registry);
    expect(editor.props?.scene.objects).toEqual([{ id: 'model', object: RENDER_MODEL_PART_ID, x: 0, y: 0 }]);
    const part = editor.props?.registry?.get<IsoPartDefinition>(HOLODECK_KINDS.isoPart, RENDER_MODEL_PART_ID);
    expect(part).toMatchObject({ model: '/__holodeck_mcp__/model.glb', footprint: { w: 3, h: 2 }, defaults: { height: 1.2 } });
    expect(part?.component).toBeUndefined();
    // The host registry never learns about the preview part.
    expect(host.registry.get(HOLODECK_KINDS.isoPart, RENDER_MODEL_PART_ID)).toBeUndefined();
  });

  it('modelScene keeps the editor built-ins (themes, animators) next to the model part', () => {
    const { registry } = modelScene({ url: '/m.glb', footprint: { w: 1, h: 1 }, height: 1, label: 'M' });
    expect(registry.get(HOLODECK_KINDS.isoPart, 'tank')).toBeDefined();
    expect(registry.list(HOLODECK_KINDS.isoTheme).length).toBeGreaterThan(0);
  });

  it('a view mounts the editor straight in its mode and fits from its direction', () => {
    const view = { mode: '3d', yaw: 2.5, elevation: 0.4 } as const;
    mount({ [RENDER_INPUT_GLOBAL]: plant(), [RENDER_VIEW_GLOBAL]: view });
    expect(editor.props).toMatchObject({ viewMode: '3d', homeView: view });
  });

  it('without a view the editor gets no view props (iso home, as before)', () => {
    mount({ [RENDER_INPUT_GLOBAL]: plant() });
    expect(editor.props?.viewMode).toBeUndefined();
    expect(editor.props?.homeView).toBeUndefined();
  });

  it('draws a valid document in run mode with the canvas chrome only', () => {
    mount({ [RENDER_INPUT_GLOBAL]: plant() });
    expect(screen.getByTestId('render')).toHaveAttribute('data-render-input', 'ok');
    expect(editor.props).toMatchObject({ mode: 'run', chrome: 'canvas' });
    expect(editor.props?.scene.objects.length).toBe(1);
    expect(editor.props?.registry).toBe(host.registry);
    // No discrete parts: nothing to simulate, nothing held back.
    expect(screen.getByTestId('render')).toHaveAttribute('data-render-simulation', 'none');
    expect(editor.props?.sceneChildren ?? null).toBeNull();
  });

  it('simulates a scene with discrete parts first (fixed preroll, paused) and only then mounts the canvas', async () => {
    const doc = createPackagingLineDocument('render-pl');
    withRequires(doc, host);
    mount({ [RENDER_INPUT_GLOBAL]: doc });
    // Until the world exists the editor is not mounted, so no frame without the cartons can report "ready".
    expect(screen.getByTestId('render')).toHaveAttribute('data-render-simulation', 'pending');
    expect(screen.queryByTestId('process-editor')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('render')).toHaveAttribute('data-render-simulation', 'ready'), { timeout: 10_000 });
    expect(editor.props?.sceneChildren).toBeTruthy();
    // 30 s at one carton per 2 s: ~15 spawned, the eye has counted the first ones, the stop holds the queue.
    expect(editor.props?.metrics?.spawner?.count).toBeGreaterThanOrEqual(12);
    expect(editor.props?.metrics?.stop1?.holding).toBe(true);
    expect(editor.props?.metrics?.pe1?.count).toBeGreaterThanOrEqual(5);
    expect(RENDER_SIM_PREROLL_SECONDS).toBe(30);
  });
});
