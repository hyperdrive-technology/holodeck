/**
 * The `holodeck dev` server: the built preview page, the current scene at
 * /scene.json, and server-sent events at /events when the input file changes.
 * Listens on loopback only.
 */
import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import type { SceneFile } from '@holodeck/sdk';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

export interface DevServer {
  url: string;
  close(): Promise<void>;
}

export async function startDevServer(options: {
  /** File to watch. */
  input: string;
  /** Read it again and return the scene to show. */
  load: () => Promise<SceneFile>;
  /** Folder holding the built preview page. */
  assets: string;
  port: number;
  onError?: (error: unknown) => void;
}): Promise<DevServer> {
  const root = resolve(options.assets);
  const listeners = new Set<ServerResponse>();
  let scene = await options.load(); // fail before listening if the input is bad

  const server = createServer(async (req, res) => {
    const send = (status: number, type: string, body: string | Buffer) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    try {
      // Only answer to a loopback Host, so another site cannot read the scene by DNS rebinding.
      const host = req.headers.host?.replace(/:\d+$/, '');
      if (host !== 'localhost' && host !== '127.0.0.1') return send(403, 'text/plain', 'forbidden');
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      if (path === '/scene.json') return send(200, TYPES['.json']!, JSON.stringify(scene));
      if (path === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(': connected\n\n');
        listeners.add(res);
        return void req.on('close', () => listeners.delete(res));
      }
      const file = resolve(join(root, path === '/' ? 'index.html' : path));
      if (!file.startsWith(root + sep)) return send(404, 'text/plain', 'not found');
      return send(200, TYPES[extname(file)] ?? 'application/octet-stream', await readFile(file));
    } catch {
      return send(404, 'text/plain', 'not found');
    }
  });
  await new Promise<void>((done, failed) => {
    server.once('error', failed);
    server.listen(options.port, '127.0.0.1', done);
  });

  // Watch the folder: editors often replace a file, which a watch on the file itself loses.
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(dirname(options.input), (_event, name) => {
    if (name !== null && name !== basename(options.input)) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        scene = await options.load();
        for (const res of listeners) res.write('data: changed\n\n');
      } catch (error) {
        options.onError?.(error); // keep showing the last good scene
      }
    }, 100);
  });

  const address = server.address();
  return {
    url: `http://localhost:${typeof address === 'object' && address ? address.port : options.port}/`,
    close: () =>
      new Promise((done) => {
        clearTimeout(timer);
        watcher.close();
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
