import React, { useEffect, useState } from "react";
import { Orbit, Tv } from "lucide-react";
import { CAST_NAMESPACE, type CastRoomMessage } from "../lib/useCastSender";
import { TvScreenView } from "./TvScreenView";
import type { ThemeMode } from "../lib/useTheme";

interface CastReceiverWindow extends Window {
  cast?: {
    framework?: {
      CastReceiverContext?: {
        getInstance: () => {
          addCustomMessageListener: (
            namespace: string,
            handler: (event: { data: unknown }) => void
          ) => void;
          start: (options?: { disableIdleTimeout?: boolean }) => void;
        };
      };
    };
  };
}

interface CastReceiverPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function CastReceiverPage({ theme, onToggleTheme }: CastReceiverPageProps) {
  const initialQueryPin = new URLSearchParams(window.location.search).get("pin")?.replace(/\D/g, "").slice(0, 6) || "";
  const [session, setSession] = useState<{ pin: string; kind?: "trivia" | "party" } | null>(
    initialQueryPin.length === 6 ? { pin: initialQueryPin } : null
  );

  useEffect(() => {
    // Force dark cosmic theme on TV receivers for high contrast
    document.documentElement.classList.add("dark");

    const initReceiver = () => {
      const win = window as CastReceiverWindow;
      const context = win.cast?.framework?.CastReceiverContext?.getInstance();
      if (!context) return;

      context.addCustomMessageListener(CAST_NAMESPACE, (event) => {
        const raw = typeof event.data === "string" ? safeParse(event.data) : event.data;
        const msg = raw as CastRoomMessage | null;
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "JOIN_ROOM" && typeof msg.pin === "string" && /^\d{6}$/.test(msg.pin)) {
          setSession({ pin: msg.pin, kind: msg.kind });
        } else if (msg.type === "LEAVE_ROOM") {
          setSession(null);
        }
      });

      context.start({ disableIdleTimeout: true });
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="cast_receiver_framework.js"]'
    );
    if (existing) {
      initReceiver();
      return;
    }

    const script = document.createElement("script");
    script.src = "https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js";
    script.async = true;
    script.onload = initReceiver;
    document.head.appendChild(script);
  }, []);

  if (session) {
    return (
      <TvScreenView
        initialPin={session.pin}
        initialKind={session.kind}
        isCastReceiver
        theme={theme}
        onToggleTheme={onToggleTheme}
        onExit={() => setSession(null)}
      />
    );
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-10 text-center bg-gradient-to-br from-[#1b0b3b] via-[#120826] to-[#070312] text-white">
      <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-violet-600 via-fuchsia-500 to-amber-400 flex items-center justify-center shadow-2xl shadow-violet-600/40 mb-6">
        <Orbit className="w-12 h-12 text-white" />
      </div>
      <h1 className="text-5xl sm:text-6xl font-black tracking-tight mb-3">Galaxy Button</h1>
      <p className="text-xl sm:text-2xl text-violet-200/80 max-w-2xl mb-8">
        Ask any question from the galaxy and share the button press with your friends.
      </p>
      <div className="inline-flex items-center gap-3 px-6 py-3 rounded-full bg-white/10 border border-white/20 text-lg font-bold">
        <Tv className="w-5 h-5 text-amber-300" />
        <span>Connected & Ready — Host a Trivia or Party game to begin!</span>
      </div>
    </div>
  );
}

function safeParse(str: string): unknown {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}
