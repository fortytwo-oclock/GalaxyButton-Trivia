import { useEffect, useRef, useState, useCallback } from "react";
import type { ClientMessage, GameStateSnapshot, ServerMessage } from "../../shared/types";

interface UseRoomSocketOptions {
  pin: string;
  role: "host" | "player" | "screen";
  token: string;
  playerId?: string;
  onKicked?: (reason: string) => void;
  onReaction?: (reaction: { id: string; emoji: string; playerName: string }) => void;
}

export function useRoomSocket({
  pin,
  role,
  token,
  playerId,
  onKicked,
  onReaction,
}: UseRoomSocketOptions) {
  const [state, setState] = useState<GameStateSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const onKickedRef = useRef(onKicked);
  onKickedRef.current = onKicked;
  const onReactionRef = useRef(onReaction);
  onReactionRef.current = onReaction;

  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const params = new URLSearchParams({ role, token });
      if (playerId) params.set("playerId", playerId);
      const url = `${proto}//${window.location.host}/api/rooms/${pin}/ws?${params.toString()}`;

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setError(null);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 15000);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerMessage;
          if (msg.type === "state") {
            setClockOffsetMs(msg.state.serverTime - Date.now());
            setState(msg.state);
          } else if (msg.type === "reaction") {
            onReactionRef.current?.({ id: msg.id, emoji: msg.emoji, playerName: msg.playerName });
          } else if (msg.type === "pong") {
            setClockOffsetMs(msg.serverTime - Date.now());
          } else if (msg.type === "error") {
            setError(msg.message);
          } else if (msg.type === "kicked") {
            closed = true;
            onKickedRef.current?.(msg.reason);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        setError("Connection interrupted — reconnecting...");
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (pingTimer !== null) window.clearInterval(pingTimer);
      wsRef.current?.close();
    };
  }, [pin, role, token, playerId]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  return { state, connected, error, send, clockOffsetMs };
}

export function useCountdown(phaseEndsAt: number | null, clockOffsetMs: number): number {
  const [remainingMs, setRemainingMs] = useState(0);

  useEffect(() => {
    if (!phaseEndsAt) {
      setRemainingMs(0);
      return;
    }
    const update = () => {
      const serverNow = Date.now() + clockOffsetMs;
      setRemainingMs(Math.max(0, phaseEndsAt - serverNow));
    };
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [phaseEndsAt, clockOffsetMs]);

  return remainingMs;
}
