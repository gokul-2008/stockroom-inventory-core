import { io, Socket } from 'socket.io-client';
import type { RealtimeEvent, RealtimeEventType } from '../types/inventory';
import { IS_MOCK_ADAPTER_ACTIVE } from './apiClient';

export type SocketConnectionState =
  | 'CONNECTED'
  | 'CONNECTING'
  | 'DISCONNECTED'
  | 'DEV_ADAPTER_LOCAL';

type EventListener = (event: RealtimeEvent) => void;
type StatusListener = (status: SocketConnectionState) => void;

const env = (typeof import.meta !== 'undefined' && import.meta.env)
  ? (import.meta.env as Record<string, string | undefined>)
  : {};
const SOCKET_URL = env.VITE_SOCKET_URL || 'http://localhost:4000';

class SocketService {
  private socket: Socket | null = null;
  private status: SocketConnectionState = IS_MOCK_ADAPTER_ACTIVE
    ? 'DEV_ADAPTER_LOCAL'
    : 'DISCONNECTED';
  private eventListeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();

  getStatus(): SocketConnectionState {
    return this.status;
  }

  private setStatus(next: SocketConnectionState): void {
    this.status = next;
    this.statusListeners.forEach((cb) => cb(next));
  }

  connect(token?: string): void {
    if (IS_MOCK_ADAPTER_ACTIVE) {
      this.setStatus('DEV_ADAPTER_LOCAL');
      return;
    }

    if (this.socket?.connected) return;

    this.setStatus('CONNECTING');
    this.socket = io(SOCKET_URL, {
      auth: token ? { token } : undefined,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1500,
    });

    this.socket.on('connect', () => this.setStatus('CONNECTED'));
    this.socket.on('disconnect', () => this.setStatus('DISCONNECTED'));
    this.socket.on('connect_error', () => this.setStatus('DISCONNECTED'));

    const events: RealtimeEventType[] = [
      'inventory:updated',
      'receiving:confirmed',
      'transfer:dispatched',
      'transfer:received',
      'stockCount:updated',
      'import:progress',
      'service:updated',
    ];

    events.forEach((evtName) => {
      this.socket?.on(evtName, (payload: Omit<RealtimeEvent, 'type'>) => {
        const event: RealtimeEvent = {
          type: evtName,
          ...payload,
          timestamp: payload?.timestamp || new Date().toISOString(),
        };
        this.emitLocalEvent(event);
      });
    });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.setStatus(IS_MOCK_ADAPTER_ACTIVE ? 'DEV_ADAPTER_LOCAL' : 'DISCONNECTED');
  }

  reconnect(token?: string): void {
    this.disconnect();
    this.connect(token);
  }

  subscribeEvents(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  // Dispatches real transaction-driven updates to subscribers (never fabricates fake stock changes)
  emitLocalEvent(event: RealtimeEvent): void {
    this.eventListeners.forEach((cb) => cb(event));
  }
}

export const socketService = new SocketService();
