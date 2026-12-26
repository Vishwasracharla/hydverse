import { createReadStream, statSync } from 'node:fs';
import { createServer as createSecure } from 'node:https';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { ROOM_NAME } from '@hydverse/protocol';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { BridgeRoom, roomCount, stepTimes, type RoomConfig } from './room';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bin': 'application/octet-stream',
};

/** Serves the built game, so a friend needs one address and one port. */
function serveFile(root: string, req: IncomingMessage, res: ServerResponse): void {
  let name: string;
  try {
    name = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const file = path.join(root, name === '/' ? 'index.html' : name);
  const inside = file.startsWith(root + path.sep) && !name.includes('\0');
  const info = inside ? statSync(file, { throwIfNoEntry: false }) : undefined;
  if (!info?.isFile() || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'content-length': info.size,
    'x-content-type-options': 'nosniff',
    'cache-control': name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
}

export interface RunningServer {
  port: number;
  colyseus: Server;
  close(): Promise<void>;
}

export async function startServer(options: RoomConfig & { host: string; port: number; web?: string; tls?: { key: string; cert: string } | null }): Promise<RunningServer> {
  BridgeRoom.config = options;
  const http = options.tls ? createSecure(options.tls) : createServer();
  const colyseus = new Server({ transport: new WebSocketTransport({ server: http, maxPayload: 16_384 }), greet: false, gracefullyShutdown: false });
  colyseus.define(ROOM_NAME, BridgeRoom);
  await colyseus.listen(options.port, options.host);

  const web = options.web ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
  const rooms = http.listeners('request') as ((req: IncomingMessage, res: ServerResponse) => void)[];
  http.removeAllListeners('request');
  http.on('request', (req, res) => {
    if (req.url?.startsWith('/matchmake/')) {
      for (const listener of rooms) listener(req, res);
    } else if (req.url === '/health') {
      const sorted = [...stepTimes].sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, build: options.build, rooms: roomCount(), voice: options.voice?.running ?? false, stepMsP95: Math.round(p95 * 1000) / 1000 }));
    } else {
      serveFile(web, req, res);
    }
  });
  const address = http.address();
  return {
    port: typeof address === 'object' && address ? address.port : options.port,
    colyseus,
    close: async () => {
      await colyseus.gracefullyShutdown(false);
      options.voice?.close();
    },
  };
}
