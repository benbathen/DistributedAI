import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {WebSocketServer} from 'ws';
import {createBackendRuntime, type BackendRuntime} from './server/api';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
app.set('trust proxy', 1);

const angularApp = new AngularNodeAppEngine();

// Lazily initialize SQLite, scheduler timers, and WebSocketServer on first runtime request
// so Angular build-time SSR route extraction exits cleanly without open handles.
let backendInstance: BackendRuntime | null = null;
let wssInstance: WebSocketServer | null = null;

function getBackend(): BackendRuntime {
  if (!backendInstance) {
    backendInstance = createBackendRuntime();
  }
  return backendInstance;
}

function getWss(): WebSocketServer {
  if (!wssInstance) {
    wssInstance = new WebSocketServer({noServer: true});
    wssInstance.on('connection', (ws, req) => {
      getBackend().handleWebSocketConnection(ws, req.url ?? '/api/ws');
    });
  }
  return wssInstance;
}

// Handle WebSocket upgrade and REST API requests BEFORE Angular SSR catch-all
app.use('/api', (req, res, next) => {
  if (req.path === '/ws' && req.headers.upgrade?.toLowerCase() === 'websocket') {
    const wss = getWss();
    wss.handleUpgrade(req, req.socket, Buffer.alloc(0), (ws) => {
      wss.emit('connection', ws, req);
    });
    return;
  }
  getBackend().router(req, res, next);
});

// Serve static files from /browser
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

// Angular SSR catch-all MUST be last
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) => (response ? writeResponseToNodeResponse(response, res) : next()))
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = Number(process.env['PORT'] || 4000);
  const server = createServer(app);
  getBackend();

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/api/ws') {
      const wss = getWss();
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`ComputeShare AI server listening on http://0.0.0.0:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
