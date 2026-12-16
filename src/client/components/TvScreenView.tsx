import React, { useEffect, useState } from "react";
import { Button, Card, Input, Spinner } from "@heroui/react";
import { Orbit, Tv } from "lucide-react";
import { HostGameView } from "./HostGameView";
import { PartyHostView } from "./PartyHostView";
import type { ThemeMode } from "../lib/useTheme";

interface TvScreenViewProps {
  initialPin?: string;
  initialKind?: "trivia" | "party";
  isCastReceiver?: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onExit: () => void;
}

export function TvScreenView({
  initialPin,
  initialKind,
  isCastReceiver = false,
  theme,
  onToggleTheme,
  onExit,
}: TvScreenViewProps) {
  const [pinInput, setPinInput] = useState(initialPin || "");
  const [activePin, setActivePin] = useState(initialPin || "");
  const [roomKind, setRoomKind] = useState<"trivia" | "party" | null>(initialKind ?? null);
  const [loading, setLoading] = useState(Boolean(initialPin && !initialKind));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialPin && initialPin !== activePin) {
      setActivePin(initialPin);
      setPinInput(initialPin);
      setRoomKind(initialKind ?? null);
      setError(null);
    } else if (!initialPin && isCastReceiver) {
      setActivePin("");
      setRoomKind(null);
    }
  }, [initialPin, initialKind, isCastReceiver, activePin]);

  useEffect(() => {
    if (!activePin) return;
    if (initialKind && activePin === initialPin) {
      setRoomKind(initialKind);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`/api/rooms/${encodeURIComponent(activePin)}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { kind?: "trivia" | "party"; error?: string };
        if (!res.ok) throw new Error(data.error || "Room not found. Check the 6-digit PIN.");
        if (!cancelled) {
          setRoomKind(data.kind === "party" ? "party" : "trivia");
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not connect to room.");
          setRoomKind(null);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activePin, initialPin, initialKind]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinInput.replace(/\D/g, "").slice(0, 6);
    if (cleaned.length !== 6) {
      setError("Enter a 6-digit Game PIN.");
      return;
    }
    setActivePin(cleaned);
    if (!isCastReceiver) {
      window.history.replaceState(null, "", `/tv/${cleaned}`);
    }
  };

  if (activePin && loading) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-4 p-8">
        <Spinner size="lg" />
        <p className="text-xl font-bold text-[var(--muted)]">Connecting Big Screen to room {activePin}...</p>
      </div>
    );
  }

  if (activePin && roomKind === "trivia") {
    return (
      <HostGameView
        pin={activePin}
        hostToken=""
        displayMode="tv"
        theme={theme}
        onToggleTheme={onToggleTheme}
        onExit={onExit}
      />
    );
  }

  if (activePin && roomKind === "party") {
    return (
      <PartyHostView
        pin={activePin}
        hostToken=""
        displayMode="tv"
        theme={theme}
        onToggleTheme={onToggleTheme}
        onExit={onExit}
      />
    );
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-6 sm:p-10">
      <Card className="w-full max-w-lg border border-[var(--border)] shadow-2xl">
        <Card.Content className="p-8 sm:p-10 text-center space-y-6">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-violet-600 via-fuchsia-500 to-amber-400 flex items-center justify-center shadow-lg shadow-violet-600/30">
            <Tv className="w-8 h-8 text-white" />
          </div>
          <div className="space-y-2">
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight">Big Screen TV Mode</h1>
            <p className="text-[var(--muted)]">
              Enter a live 6-digit Game PIN to display questions, drawings, and the leaderboard full-screen on this TV.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              aria-label="6-digit Game PIN"
              placeholder="123456"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              maxLength={6}
              className="text-center text-3xl font-black tracking-[0.25em] h-16"
            />
            {error && <p className="text-sm font-semibold text-red-500">{error}</p>}
            <Button type="submit" variant="primary" size="lg" fullWidth className="font-black text-base">
              <Orbit className="w-5 h-5" /> Connect Big Screen
            </Button>
          </form>

          {!isCastReceiver && (
            <Button variant="ghost" size="sm" onPress={onExit}>
              Back to Galaxy Button
            </Button>
          )}
        </Card.Content>
      </Card>
    </div>
  );
}
