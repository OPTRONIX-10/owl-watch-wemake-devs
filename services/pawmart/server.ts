import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { HttpError, readBody } from './http.ts';
import type { Log } from './log.ts';
import { findRoute, type Reply } from './routes.ts';
import { createStore, type Store } from './store.ts';

type App = { store: Store; log: Log };

type Visit = { requestId: string; route: string };

function parseUrl(raw: string): URL {
  const base = 'http://localhost';
  if (!URL.canParse(raw, base)) throw new HttpError(400, 'bad request URL');
  return new URL(raw, base);
}

async function dispatch(app: App, request: IncomingMessage, visit: Visit): Promise<Reply> {
  const url = parseUrl(request.url ?? '/');
  const found = findRoute(request.method ?? 'GET', url.pathname);
  if (!found) throw new HttpError(404, 'not found');
  visit.route = `${found.route.method} ${found.route.pattern}`;
  const body = await readBody(request);
  return found.route.handle({ store: app.store, params: found.params, query: url.searchParams, body });
}

function failureReply(app: App, error: unknown, visit: Visit): Reply {
  if (error instanceof HttpError) return { status: error.status, body: { error: error.message } };
  const failure = error instanceof Error ? error : new Error(String(error));
  app.log({
    level: 'error',
    type: failure.name,
    message: failure.message,
    stack: failure.stack,
    route: visit.route,
    requestId: visit.requestId,
  });
  return { status: 500, body: { error: 'something went wrong', requestId: visit.requestId } };
}

async function serve(app: App, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const started = Date.now();
  const visit: Visit = { requestId: randomUUID(), route: 'unmatched' };
  const reply = await dispatch(app, request, visit).catch((error: unknown) => failureReply(app, error, visit));
  app.log({
    level: 'info',
    requestId: visit.requestId,
    method: request.method,
    route: visit.route,
    status: reply.status,
    ms: Date.now() - started,
  });
  response.writeHead(reply.status, { 'content-type': 'application/json', 'x-request-id': visit.requestId });
  response.end(JSON.stringify(reply.body));
}

export function createPawMart(log: Log, store: Store = createStore()): Server {
  const app: App = { store, log };
  return createServer((request, response) => {
    serve(app, request, response).catch((error: unknown) => {
      console.error('pawmart could not answer a request', error);
      response.destroy();
    });
  });
}
