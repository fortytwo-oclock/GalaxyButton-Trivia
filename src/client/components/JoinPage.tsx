import React, { useEffect, useState } from "react";
import { Button, Card, Chip, Input } from "@heroui/react";
import { Shuffle, Zap } from "lucide-react";
import { COSMIC_TEAMS } from "../../shared/types";
import { checkRoom, joinRoom } from "../lib/api";

const AVATARS = [
  "🦊", "🐼", "🦁", "🐸", "🐙", "🦄", "🦖", "🐝",
  "🐧", "🦉", "🐢", "🐬", "🚀", "⚡", "🍕", "🎮",
];

const ADJECTIVES = [
  "Turbo", "Cosmic", "Clever", "Sneaky", "Lucky", "Mighty",
  "Zippy", "Golden", "Bouncy", "Jolly", "Pixel", "Sparky",
];

const NOUNS = [
  "Otter", "Falcon", "Waffle", "Wizard", "Ninja", "Panda",
  "Comet", "Dragon", "Badger", "Taco", "Yeti", "Fox",
];

function randomNickname(): string {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const n = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${a}${n}`;
}

interface JoinPageProps {
  initialPin?: string;
  onJoined: (session: {
    kind?: "trivia" | "party";
    pin: string;
    playerId: string;
    playerToken: string;
    name: string;
    avatar: string;
  }) => void;
  onBack: () => void;
}

export function JoinPage({ initialPin = "", onJoined, onBack }: JoinPageProps) {
  const [pin, setPin] = useState(initialPin.replace(/\D/g, "").slice(0, 6));
  const [roomTitle, setRoomTitle] = useState<string | null>(null);
  const [teamMode, setTeamMode] = useState(false);
  const [teamCount, setTeamCount] = useState<2 | 3 | 4>(2);
  const [safeNamesOnly, setSafeNamesOnly] = useState(false);
  const [selectedTeam, setSelectedTeam] = useState<string>("");
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState(AVATARS[0]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (pin.length !== 6) {
      setRoomTitle(null);
      setTeamMode(false);
      setSafeNamesOnly(false);
      return;
    }
    let cancelled = false;
    checkRoom(pin)
      .then((meta) => {
        if (!cancelled && meta.exists) {
          setRoomTitle(meta.quizTitle ?? "Live Game");
          setTeamMode(Boolean(meta.teamMode));
          setTeamCount(meta.teamCount ?? 2);
          setSafeNamesOnly(Boolean(meta.safeNamesOnly));
          setError(meta.locked ? "This room is currently locked by the host." : null);
        }
      })
      .catch(() => {
        if (!cancelled) setRoomTitle(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pin]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (pin.length !== 6) {
      setError("Enter a valid 6-digit Game PIN.");
      return;
    }
    const finalName = safeNamesOnly ? "" : name.trim() || randomNickname();
    setSubmitting(true);
    try {
      const joined = await joinRoom(pin, finalName, avatar, selectedTeam || undefined);
      onJoined(joined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join room.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-8">
      <Card className="shadow-xl">
        <Card.Header className="flex-col items-start gap-1">
          <Card.Title className="text-2xl font-black">Join Live Game</Card.Title>
          <Card.Description>
            {roomTitle ? (
              <>
                Joining <strong className="text-[var(--foreground)]">{roomTitle}</strong>
              </>
            ) : (
              "Enter your 6-digit PIN and pick an avatar."
            )}
          </Card.Description>
        </Card.Header>
        <Card.Content>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-300 text-sm font-semibold">
                {error}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-bold uppercase text-[var(--muted)]">Game PIN</label>
              <Input
                fullWidth
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="text-center text-2xl font-black tracking-[0.25em] h-14"
              />
            </div>

            {safeNamesOnly ? (
              <Chip color="accent" variant="soft" className="w-full py-2 h-auto">
                🛡️ Safe Names Mode is on — you&apos;ll get a cosmic nickname automatically!
              </Chip>
            ) : (
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase text-[var(--muted)]">Nickname</label>
                <div className="flex gap-2">
                  <Input
                    fullWidth
                    maxLength={20}
                    placeholder="Your nickname"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <Button
                    isIconOnly
                    variant="secondary"
                    aria-label="Random nickname"
                    onPress={() => setName(randomNickname())}
                  >
                    <Shuffle size={18} />
                  </Button>
                </div>
              </div>
            )}

            {teamMode && (
              <div className="space-y-2">
                <span className="text-xs font-bold uppercase text-[var(--muted)]">
                  Choose Team (or Auto)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {COSMIC_TEAMS.slice(0, teamCount).map((t) => (
                    <Button
                      key={t.id}
                      size="sm"
                      variant={selectedTeam === t.id ? "primary" : "secondary"}
                      style={selectedTeam === t.id ? { background: t.color, color: "#fff" } : undefined}
                      onPress={() => setSelectedTeam(selectedTeam === t.id ? "" : t.id)}
                      className="font-bold"
                    >
                      {t.emoji} {t.name}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <span className="text-xs font-bold uppercase text-[var(--muted)]">Pick an Avatar</span>
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                {AVATARS.map((a) => (
                  <Button
                    key={a}
                    isIconOnly
                    size="sm"
                    variant={avatar === a ? "primary" : "secondary"}
                    className="text-xl w-full h-11"
                    onPress={() => setAvatar(a)}
                  >
                    {a}
                  </Button>
                ))}
              </div>
            </div>

            <Button
              type="submit"
              size="lg"
              variant="primary"
              fullWidth
              isDisabled={submitting}
              className="font-black text-base"
            >
              <Zap size={20} /> {submitting ? "Joining..." : "OK, Go!"}
            </Button>

            <Button variant="ghost" fullWidth onPress={onBack}>
              Back to Home
            </Button>
          </form>
        </Card.Content>
      </Card>
    </div>
  );
}
