import { useCallback, useEffect, useRef, useState } from "react";

export const CAST_NAMESPACE = "urn:x-cast:com.galaxybutton.cast";

export type CastRoomMessage =
  | { type: "JOIN_ROOM"; pin: string; kind: "trivia" | "party" }
  | { type: "LEAVE_ROOM" };

interface CastFrameworkWindow extends Window {
  __onGCastApiAvailable?: (isAvailable: boolean) => void;
  chrome?: {
    cast?: {
      AutoJoinPolicy: { ORIGIN_SCOPED: string };
      isAvailable?: boolean;
    };
  };
  cast?: {
    framework?: {
      CastContextEventType: {
        CAST_STATE_CHANGED: string;
        SESSION_STATE_CHANGED: string;
      };
      CastState: {
        NO_DEVICES_AVAILABLE: string;
        NOT_CONNECTED: string;
        CONNECTING: string;
        CONNECTED: string;
      };
      CastContext: {
        getInstance: () => {
          setOptions: (opts: { receiverApplicationId: string; autoJoinPolicy: string }) => void;
          getCastState: () => string;
          getCurrentSession: () => CastSessionLike | null;
          requestSession: () => Promise<void>;
          endCurrentSession: (stopCasting: boolean) => void;
          addEventListener: (type: string, handler: () => void) => void;
          removeEventListener: (type: string, handler: () => void) => void;
        };
      };
    };
  };
}

interface CastSessionLike {
  sendMessage: (namespace: string, message: unknown) => Promise<void>;
  getCastDevice?: () => { friendlyName?: string };
}

let cachedCastAppIdPromise: Promise<string | null> | null = null;
let castScriptRequested = false;
let castInitializedAppId: string | null = null;

function fetchCastAppId(): Promise<string | null> {
  if (!cachedCastAppIdPromise) {
    cachedCastAppIdPromise = fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { castAppId?: string | null } | null) => data?.castAppId || null)
      .catch(() => null);
  }
  return cachedCastAppIdPromise;
}

export function useCastSender(pin: string, kind: "trivia" | "party") {
  const [castAppId, setCastAppId] = useState<string | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const [hasDevices, setHasDevices] = useState(false);
  const [connected, setConnected] = useState(false);
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [castError, setCastError] = useState<string | null>(null);
  const lastSentRef = useRef<string>("");

  useEffect(() => {
    let active = true;
    fetchCastAppId().then((id) => {
      if (active) setCastAppId(id);
    });
    return () => {
      active = false;
    };
  }, []);

  const syncCastState = useCallback(() => {
    const win = window as CastFrameworkWindow;
    const fw = win.cast?.framework;
    if (!fw) return;
    const ctx = fw.CastContext.getInstance();
    const state = ctx.getCastState();
    setHasDevices(state !== fw.CastState.NO_DEVICES_AVAILABLE);
    const isConnected = state === fw.CastState.CONNECTED;
    setConnected(isConnected);
    const session = ctx.getCurrentSession();
    setDeviceName(isConnected ? session?.getCastDevice?.()?.friendlyName || "Chromecast" : null);
    if (!isConnected) {
      lastSentRef.current = "";
    }
  }, []);

  useEffect(() => {
    if (!castAppId) return;
    const win = window as CastFrameworkWindow;

    const initFramework = () => {
      const fw = win.cast?.framework;
      const chromeCast = win.chrome?.cast;
      if (!fw || !chromeCast) return;
      const ctx = fw.CastContext.getInstance();
      if (castInitializedAppId !== castAppId) {
        ctx.setOptions({
          receiverApplicationId: castAppId,
          autoJoinPolicy: chromeCast.AutoJoinPolicy.ORIGIN_SCOPED,
        });
        castInitializedAppId = castAppId;
      }
      setSdkReady(true);
      syncCastState();
      ctx.addEventListener(fw.CastContextEventType.CAST_STATE_CHANGED, syncCastState);
      ctx.addEventListener(fw.CastContextEventType.SESSION_STATE_CHANGED, syncCastState);
    };

    if (win.cast?.framework && win.chrome?.cast) {
      initFramework();
    } else {
      const prevCallback = win.__onGCastApiAvailable;
      win.__onGCastApiAvailable = (isAvailable: boolean) => {
        prevCallback?.(isAvailable);
        if (isAvailable) initFramework();
      };
      if (!castScriptRequested) {
        castScriptRequested = true;
        const script = document.createElement("script");
        script.src = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
        script.async = true;
        document.head.appendChild(script);
      }
    }

    return () => {
      const fw = win.cast?.framework;
      if (fw) {
        try {
          const ctx = fw.CastContext.getInstance();
          ctx.removeEventListener(fw.CastContextEventType.CAST_STATE_CHANGED, syncCastState);
          ctx.removeEventListener(fw.CastContextEventType.SESSION_STATE_CHANGED, syncCastState);
        } catch {
          // ignore cleanup errors
        }
      }
    };
  }, [castAppId, syncCastState]);

  // Whenever connected to a Cast receiver, send the active room PIN
  useEffect(() => {
    if (!connected || !pin) return;
    const key = `${kind}:${pin}`;
    if (lastSentRef.current === key) return;
    const win = window as CastFrameworkWindow;
    const session = win.cast?.framework?.CastContext.getInstance().getCurrentSession();
    if (!session) return;

    const msg: CastRoomMessage = { type: "JOIN_ROOM", pin, kind };
    session
      .sendMessage(CAST_NAMESPACE, msg)
      .then(() => {
        lastSentRef.current = key;
        setCastError(null);
      })
      .catch(() => {
        // Retry once after brief delay if receiver is still finishing startup
        window.setTimeout(() => {
          const retrySession = win.cast?.framework?.CastContext.getInstance().getCurrentSession();
          retrySession?.sendMessage(CAST_NAMESPACE, msg).then(() => {
            lastSentRef.current = key;
          }).catch(() => {});
        }, 1200);
      });
  }, [connected, pin, kind]);

  const toggleCast = useCallback(async () => {
    const win = window as CastFrameworkWindow;
    const fw = win.cast?.framework;
    if (!fw) return;
    setCastError(null);
    const ctx = fw.CastContext.getInstance();
    try {
      if (connected) {
        const session = ctx.getCurrentSession();
        if (session) {
          await session.sendMessage(CAST_NAMESPACE, { type: "LEAVE_ROOM" } satisfies CastRoomMessage).catch(() => {});
        }
        ctx.endCurrentSession(true);
      } else {
        await ctx.requestSession();
      }
    } catch (err) {
      const code = typeof err === "string" ? err : err instanceof Error ? err.message : "";
      if (code && code !== "cancel") {
        setCastError("No Chromecast found on this network.");
      }
    }
  }, [connected]);

  return {
    castAvailable: Boolean(castAppId && sdkReady),
    hasDevices,
    connected,
    deviceName,
    castError,
    toggleCast,
  };
}
