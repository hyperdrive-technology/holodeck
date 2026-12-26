import { HolodeckEditor2D } from '@holodeck/editor-2d-react';
import '@holodeck/editor-2d-react/style.css';
import type { SceneFile } from '@holodeck/sdk';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

function Preview() {
  const [scene, setScene] = useState<SceneFile>();
  useEffect(() => {
    const load = async () => setScene(await (await fetch('scene.json')).json());
    void load();
    const events = new EventSource('events');
    events.onmessage = () => void load();
    return () => events.close();
  }, []);
  return scene ? <HolodeckEditor2D scene={scene} height="100%" interactive={false} /> : <p>Loading…</p>;
}

createRoot(document.getElementById('root')!).render(<Preview />);
