import type { Response } from 'express';
import { logger } from '../utils/logger.js';

interface SseClient {
  id: string;
  workspaceId: string;
  res: Response;
  heartbeat: NodeJS.Timeout;
}

class SseHub {
  private clients = new Map<string, SseClient>();

  subscribe(id: string, workspaceId: string, res: Response): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ clientId: id, ts: new Date().toISOString() })}\n\n`);

    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        this.unsubscribe(id);
      }
    }, 20_000);

    this.clients.set(id, { id, workspaceId, res, heartbeat });
    logger.info('SSE client subscribed', { clientId: id, workspaceId, total: this.clients.size });

    res.on('close', () => {
      this.unsubscribe(id);
    });
  }

  unsubscribe(id: string): void {
    const client = this.clients.get(id);
    if (!client) return;
    clearInterval(client.heartbeat);
    this.clients.delete(id);
  }

  broadcast(workspaceId: string, event: string, payload: unknown): void {
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.clients.values()) {
      if (client.workspaceId !== workspaceId) continue;
      try {
        client.res.write(data);
      } catch {
        this.unsubscribe(client.id);
      }
    }
  }

  closeAll(): void {
    for (const client of this.clients.values()) {
      clearInterval(client.heartbeat);
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}

export const sseHub = new SseHub();
