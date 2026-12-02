/**
 * Box-on-a-floor harness for `@holodeck/physics` (`pnpm harness`): an
 * orthographic iso view like the 2.5D editor's, cartons dropping onto a floor
 * and a plinth, with pause / step / reset. Screenshot loops wait for
 * `#root[data-tick]` to pass a value. Uses a WebGL canvas (the editor's canvas
 * is WebGPU; the physics layer is renderer-agnostic).
 */
import { Canvas } from '@react-three/fiber';
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PhysicsLayer, useSimStatus, useSimWorld } from '../src/react';
import type { SimWorld, SimWorldOptions } from '../src';

const CARTON = { x: 0.4, y: 0.3, z: 0.3 };

function setup(world: SimWorld): void {
  world.addStaticBox({ id: 'plinth', size: { x: 1, y: 0.5, z: 1 }, position: { x: 1.5, y: 0.25, z: 0 } });
  for (let i = 0; i < 12; i += 1) {
    world.spawnCargo({
      size: CARTON,
      position: { x: -1 + (i % 4) * 0.55 + (i % 3) * 0.03, y: 0.6 + Math.floor(i / 4) * 0.5, z: -0.6 + (i % 3) * 0.4 },
      yaw: (i % 5) * 0.3,
      color: i % 4 === 0 ? '#e9b44c' : undefined,
    });
  }
}

function Floor() {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[12, 12]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
      <gridHelper args={[12, 12, '#cccccc', '#eeeeee']} position={[0, 0.001, 0]} />
      <mesh position={[1.5, 0.25, 0]}>
        <boxGeometry args={[1, 0.5, 1]} />
        <meshBasicMaterial color="#d9dde3" />
      </mesh>
    </group>
  );
}

function App() {
  const options = useMemo<SimWorldOptions>(() => ({ setup }), []);
  const world = useSimWorld(options, (e) => console.error(e));
  const status = useSimStatus(world);
  const [tick, setTick] = useState(0);
  return (
    <div id="harness" data-tick={tick} style={{ height: '100%' }}>
      <div className="bar">
        <button onClick={() => (status.paused ? world?.resume() : world?.pause())}>{status.paused ? 'Run' : 'Pause'}</button>
        <button onClick={() => world?.stepOnce()}>Step</button>
        <button onClick={() => world?.reset()}>Reset</button>
        <span>tick {tick}</span>
      </div>
      <Canvas orthographic camera={{ position: [10, 10, 10], zoom: 90, near: 0.1, far: 100 }} onCreated={({ camera }) => camera.lookAt(0.5, 0, 0)}>
        <Floor />
        {world && <PhysicsLayer world={world} onFrame={(w) => setTick(w.tick)} />}
      </Canvas>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
