import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import type { Task } from './types';
import { getAccessToken } from './api';

const getSocketUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  
  const { protocol, hostname } = window.location;
  if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
    // When accessed via Tailscale/external, connect to port 3000
    const wsProtocol = protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${hostname}:3000`;
  }
  
  return 'http://localhost:3000';
};

const API_URL = getSocketUrl();

interface TaskEvents {
  'task:created': (data: { task: Task }) => void;
  'task:updated': (data: { task: Task }) => void;
  'task:deleted': (data: { taskId: string }) => void;
  'task:claimed': (data: { task: Task; agentId: string }) => void;
  'task:completed': (data: { task: Task; agentId: string }) => void;
  'task:blocked': (data: { task: Task; agentId: string; reason: string }) => void;
  'task:released': (data: { task: Task }) => void;
  'tasks:released': (data: { count: number }) => void;
}

export function useSocket(handlers: Partial<TaskEvents>) {
  const socketRef = useRef<Socket | null>(null);
  const handlersRef = useRef(handlers);
  const lastTokenRef = useRef<string | null>(getAccessToken());
  const createSocketRef = useRef<() => Socket>(() => {
    throw new Error('createSocket not initialized');
  });
  const [connected, setConnected] = useState(false);
  
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const createSocket = useCallback(() => {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    const token = getAccessToken();
    lastTokenRef.current = token;
    
    const socket = io(API_URL, {
      transports: ['websocket', 'polling'],
      auth: { token },
    });
    
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('🔌 WebSocket connected');
      setConnected(true);
    });

    socket.on('disconnect', () => {
      console.log('🔌 WebSocket disconnected');
      setConnected(false);
    });

    socket.on('connect_error', (error) => {
      console.error('🔌 WebSocket connection error:', error.message);
      setConnected(false);

      // The server rejects the handshake when the access token is
      // missing or expired. If the token changed since we connected
      // (e.g. after a refresh), reconnect with the new one instead of
      // looping on the stale token.
      const currentToken = getAccessToken();
      if (currentToken !== lastTokenRef.current) {
        lastTokenRef.current = currentToken;
        socket.disconnect();
        createSocketRef.current();
      }
    });

    const events: (keyof TaskEvents)[] = [
      'task:created',
      'task:updated', 
      'task:deleted',
      'task:claimed',
      'task:completed',
      'task:blocked',
      'task:released',
      'tasks:released',
    ];

    events.forEach((event) => {
      socket.on(event, (data: unknown) => {
        const handler = handlersRef.current[event];
        if (handler) {
          (handler as (data: unknown) => void)(data);
        }
      });
    });

    return socket;
  }, []);

  useEffect(() => {
    createSocketRef.current = createSocket;
  }, [createSocket]);

  const reconnect = useCallback(() => {
    createSocket();
  }, [createSocket]);

  useEffect(() => {
    createSocket();

    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [createSocket]);

  return { connected, reconnect };
}
