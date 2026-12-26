// Source of the throwaway app built by verify-clean-app.mjs. It imports @holodeck/* by package name
// only; what resolves them is whatever the app installed from the registry.
import { ISO_PACKAGE_MANIFEST, ProcessEditor, isoEngine, isoPackage, type IsoSceneFile } from '@holodeck/editor-2.5d-react';
import { HolodeckEditor2D } from '@holodeck/editor-2d-react';
import '@holodeck/editor-2d-react/style.css';
import { processPackage, PROCESS_PACKAGE_MANIFEST } from '@holodeck/library-process/holodeck-package';
import { HolodeckHost, type SceneFile } from '@holodeck/sdk';
import { HolodeckViewer3D } from '@holodeck/viewer-3d-react';
import { createRoot } from 'react-dom/client';
import sceneJson from './scene.json';

declare global {
  interface Window {
    __rendered?: boolean;
  }
}

const models = import.meta.glob<string>('/node_modules/@holodeck/library-process/assets/models/*.glb', {
  query: '?url',
  import: 'default',
  eager: true,
});
const assetUrl = (path: string) => {
  const url = models[`/node_modules/@holodeck/library-process/assets/${path}`];
  if (!url) throw new Error(`missing asset ${path}`);
  return url;
};

const node = (id: string, x: number) => ({
  id,
  type: 'server',
  name: id,
  transform: { position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
});
const flat: SceneFile = {
  version: '0.2.0',
  metadata: { name: 'clean app' },
  scene: { nodes: [node('web', -2), node('db', 2)], edges: [] },
};

async function main() {
  const host = new HolodeckHost({ name: 'clean-app' });
  host.registerEngine(isoEngine);
  await host.installPackage(ISO_PACKAGE_MANIFEST, isoPackage);
  await host.installPackage(PROCESS_PACKAGE_MANIFEST, {
    ...processPackage,
    createExtension: (context) => processPackage.createExtension({ ...context, assetUrl }),
  });

  createRoot(document.getElementById('root')!).render(
    <>
      <div style={{ width: 1400, height: 650 }}>
        <ProcessEditor
          registry={host.registry}
          scene={sceneJson as unknown as IsoSceneFile}
          onChange={() => {}}
          mode="edit"
          onRendered={() => {
            window.__rendered = true;
          }}
        />
      </div>
      <div style={{ display: 'flex', height: 250 }}>
        <HolodeckEditor2D scene={flat} width={700} height={250} />
        <HolodeckViewer3D scene={flat} width={700} height={250} />
      </div>
    </>,
  );
}

main().catch((error) => console.error(String(error?.stack ?? error)));
