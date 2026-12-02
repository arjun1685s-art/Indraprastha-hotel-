import type { Server as HttpServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyToken } from './security.ts';

interface ClientMeta {
  ws: WebSocket;
  kind: 'customer' | 'staff';
  role?: 'admin' | 'waiter' | 'kitchen' | 'billing';
  tableId?: number;
}

const clients = new Set<ClientMeta>();

export function initWebSocketServer(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const meta: ClientMeta = { ws, kind: 'customer' };
    clients.add(meta);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          tableId?: number;
        };

        if (msg.type === 'subscribe:customer' && typeof msg.tableId === 'number') {
          meta.kind = 'customer';
          meta.tableId = msg.tableId;
          meta.role = undefined;
          ws.send(JSON.stringify({ type: 'subscribed', scope: 'customer', tableId: msg.tableId }));
        } else if (msg.type === 'subscribe:staff' && typeof msg.token === 'string') {
          const user = verifyToken(msg.token);
          if (!user) {
            ws.send(JSON.stringify({ type: 'auth_error', error: 'Invalid staff token' }));
            return;
          }
          meta.kind = 'staff';
          meta.role = user.role;
          meta.tableId = undefined;
          ws.send(JSON.stringify({ type: 'subscribed', scope: 'staff', role: user.role }));
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      clients.delete(meta);
    });
  });

  return wss;
}

export function broadcastToStaff(event: string, payload: unknown, roles?: Array<'admin' | 'waiter' | 'kitchen' | 'billing'>) {
  const data = JSON.stringify({ type: event, payload, timestamp: new Date().toISOString() });
  for (const client of clients) {
    if (client.kind === 'staff' && client.ws.readyState === WebSocket.OPEN) {
      if (!roles || (client.role && roles.includes(client.role))) {
        client.ws.send(data);
      }
    }
  }
}

export function broadcastToTable(tableId: number, event: string, payload: unknown) {
  const data = JSON.stringify({ type: event, payload, timestamp: new Date().toISOString() });
  for (const client of clients) {
    if (client.kind === 'customer' && client.tableId === tableId && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(data);
    }
  }
}

export function broadcastMenuUpdate() {
  const data = JSON.stringify({ type: 'menu:updated', payload: {}, timestamp: new Date().toISOString() });
  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(data);
    }
  }
}
