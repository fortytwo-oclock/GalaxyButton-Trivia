import React, { useEffect, useState } from "react";
import { Button } from "@heroui/react";
import { Sparkles, Plus, LogIn, Orbit, Sun, Moon, Coffee, Github } from "lucide-react";

export const DONATE_URL = "https://buy.stripe.com/14AfZi9H45Sq67R6JXenS03";
export const GITHUB_REPO_URL = "https://github.com/fortytwo-oclock/GalaxyButton-Trivia";
import type { Quiz } from "../shared/types";
import { useTheme } from "./lib/useTheme";
import { HomePage } from "./components/HomePage";
import { JoinPage } from "./components/JoinPage";
import { HostGameView } from "./components/HostGameView";
import { PlayerGameView } from "./components/PlayerGameView";
import { PartyHostView } from "./components/PartyHostView";
import { PartyPlayerView } from "./components/PartyPlayerView";
import { QuizEditor } from "./components/QuizEditor";
import { AIGeneratorPage } from "./components/AIGeneratorPage";
import { AdminPage } from "./components/AdminPage";
import { TvScreenView } from "./components/TvScreenView";
import { CastReceiverPage } from "./components/CastReceiverPage";

type Route =
  | { view: "home" }
  | { view: "join"; pin?: string }
  | { view: "host"; pin: string; hostToken: string }
  | { view: "play"; pin: string; playerId: string; playerToken: string; name: string; avatar: string }
  | { view: "party_host"; pin: string; hostToken: string }
  | { view: "party_play"; pin: string; playerId: string; playerToken: string; name: string; avatar: string }
  | { view: "editor"; quizId?: string; draftQuiz?: Quiz; notice?: string }
  | { view: "ai" }
  | { view: "admin" }
  | { view: "tv"; pin?: string }
  | { view: "cast_receiver" };

function parseInitialRoute(): Route {
  const path = window.location.pathname;

  const joinMatch = path.match(/^\/join\/(\d{6})\/?$/);
  if (joinMatch) return { view: "join", pin: joinMatch[1] };
  if (path === "/join") return { view: "join" };

  const hostMatch = path.match(/^\/host\/(\d{6})\/?$/);
  if (hostMatch) {
    const saved = sessionStorage.getItem(`quizspark_host_${hostMatch[1]}`);
    if (saved) return { view: "host", pin: hostMatch[1], hostToken: saved };
  }

  const partyHostMatch = path.match(/^\/party\/host\/(\d{6})\/?$/);
  if (partyHostMatch) {
    const saved = sessionStorage.getItem(`quizspark_host_${partyHostMatch[1]}`);
    if (saved) return { view: "party_host", pin: partyHostMatch[1], hostToken: saved };
  }

  const partyPlayMatch = path.match(/^\/party\/play\/(\d{6})\/?$/);
  if (partyPlayMatch) {
    const raw = sessionStorage.getItem(`quizspark_player_${partyPlayMatch[1]}`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return { view: "party_play", pin: partyPlayMatch[1], ...parsed };
      } catch {
        // ignore
      }
    }
    return { view: "join", pin: partyPlayMatch[1] };
  }

  const playMatch = path.match(/^\/play\/(\d{6})\/?$/);
  if (playMatch) {
    const raw = sessionStorage.getItem(`quizspark_player_${playMatch[1]}`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return { view: "play", pin: playMatch[1], ...parsed };
      } catch {
        // ignore
      }
    }
    return { view: "join", pin: playMatch[1] };
  }

  const editorMatch = path.match(/^\/editor\/([^/]+)\/?$/);
  if (editorMatch) return { view: "editor", quizId: decodeURIComponent(editorMatch[1]) };
  if (path === "/editor") return { view: "editor" };
  if (path === "/ai") return { view: "ai" };
  if (path === "/admin") return { view: "admin" };
  if (path === "/cast-receiver" || path === "/cast-receiver/") return { view: "cast_receiver" };
  const tvMatch = path.match(/^\/tv\/(\d{6})\/?$/);
  if (tvMatch) return { view: "tv", pin: tvMatch[1] };
  if (path === "/tv" || path === "/tv/") return { view: "tv" };

  return { view: "home" };
}

export function App() {
  const [route, setRoute] = useState<Route>(parseInitialRoute);
  const { theme, toggleTheme } = useTheme();

  const navigate = (next: Route, urlPath: string) => {
    window.history.pushState(null, "", urlPath);
    setRoute(next);
  };

  useEffect(() => {
    const onPop = () => setRoute(parseInitialRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openHost = (pin: string, hostToken: string) => {
    sessionStorage.setItem(`quizspark_host_${pin}`, hostToken);
    navigate({ view: "host", pin, hostToken }, `/host/${pin}`);
  };

  const openPartyHost = (pin: string, hostToken: string) => {
    sessionStorage.setItem(`quizspark_host_${pin}`, hostToken);
    navigate({ view: "party_host", pin, hostToken }, `/party/host/${pin}`);
  };

  const openPlay = (session: {
    kind?: "trivia" | "party";
    pin: string;
    playerId: string;
    playerToken: string;
    name: string;
    avatar: string;
  }) => {
    sessionStorage.setItem(
      `quizspark_player_${session.pin}`,
      JSON.stringify({
        playerId: session.playerId,
        playerToken: session.playerToken,
        name: session.name,
        avatar: session.avatar,
      })
    );
    if (session.kind === "party") {
      navigate({ view: "party_play", ...session }, `/party/play/${session.pin}`);
    } else {
      navigate({ view: "play", ...session }, `/play/${session.pin}`);
    }
  };

  const hideTopbar =
    route.view === "host" ||
    route.view === "play" ||
    route.view === "party_host" ||
    route.view === "party_play" ||
    route.view === "tv" ||
    route.view === "cast_receiver";

  return (
    <div className="min-h-dvh flex flex-col pb-[env(safe-area-inset-bottom)]">
      {!hideTopbar && (
        <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--background)]/80 backdrop-blur-lg">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigate({ view: "home" }, "/")}
              className="flex items-center gap-2.5 font-black text-lg sm:text-xl tracking-tight cursor-pointer bg-transparent border-0 p-0 shrink-0"
            >
              <span className="w-9 h-9 rounded-full flex items-center justify-center bg-gradient-to-br from-amber-300 via-rose-500 to-violet-700 text-white shadow-md ring-2 ring-sky-400/50">
                <Orbit size={19} strokeWidth={2.5} />
              </span>
              <span>Galaxy Button</span>
            </button>

            <nav className="flex items-center gap-1.5 sm:gap-2">
              <Button
                size="sm"
                variant={route.view === "join" ? "secondary" : "ghost"}
                onPress={() => navigate({ view: "join" }, "/join")}
              >
                <LogIn size={16} />
                <span>Join</span>
                <span className="hidden sm:inline">Game</span>
              </Button>
              <Button
                size="sm"
                variant={route.view === "ai" ? "secondary" : "ghost"}
                onPress={() => navigate({ view: "ai" }, "/ai")}
              >
                <Sparkles size={16} />
                <span>AI</span>
                <span className="hidden sm:inline">Studio</span>
              </Button>
              <Button
                size="sm"
                variant="primary"
                onPress={() => navigate({ view: "editor" }, "/editor")}
              >
                <Plus size={16} />
                <span>Create</span>
              </Button>
              <Button
                isIconOnly
                size="sm"
                variant="secondary"
                aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
                onPress={toggleTheme}
              >
                {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
              </Button>
            </nav>
          </div>
        </header>
      )}

      <main className="flex-1 w-full">
        {route.view === "home" && (
          <HomePage
            onJoinPin={(pin) => navigate({ view: "join", pin }, `/join/${pin}`)}
            onHostCreated={openHost}
            onPartyHostCreated={openPartyHost}
            onEditQuiz={(id) =>
              navigate({ view: "editor", quizId: id }, id ? `/editor/${id}` : "/editor")
            }
            onOpenAI={() => navigate({ view: "ai" }, "/ai")}
          />
        )}

        {route.view === "join" && (
          <JoinPage
            initialPin={route.pin}
            onJoined={openPlay}
            onBack={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "host" && (
          <HostGameView
            pin={route.pin}
            hostToken={route.hostToken}
            theme={theme}
            onToggleTheme={toggleTheme}
            onExit={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "play" && (
          <PlayerGameView
            pin={route.pin}
            playerId={route.playerId}
            playerToken={route.playerToken}
            playerName={route.name}
            playerAvatar={route.avatar}
            theme={theme}
            onToggleTheme={toggleTheme}
            onExit={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "party_host" && (
          <PartyHostView
            pin={route.pin}
            hostToken={route.hostToken}
            theme={theme}
            onToggleTheme={toggleTheme}
            onExit={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "party_play" && (
          <PartyPlayerView
            pin={route.pin}
            playerId={route.playerId}
            playerToken={route.playerToken}
            playerName={route.name}
            playerAvatar={route.avatar}
            theme={theme}
            onToggleTheme={toggleTheme}
            onExit={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "editor" && (
          <QuizEditor
            quizId={route.quizId}
            initialQuiz={route.draftQuiz}
            initialNotice={route.notice}
            onSaved={(saved) =>
              navigate({ view: "editor", quizId: saved.id }, `/editor/${saved.id}`)
            }
            onHostCreated={openHost}
            onCancel={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "ai" && (
          <AIGeneratorPage
            onGenerated={(quiz, note) =>
              navigate({ view: "editor", draftQuiz: quiz, notice: note }, "/editor")
            }
            onBack={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "admin" && (
          <AdminPage onBack={() => navigate({ view: "home" }, "/")} />
        )}

        {route.view === "tv" && (
          <TvScreenView
            initialPin={route.pin}
            theme={theme}
            onToggleTheme={toggleTheme}
            onExit={() => navigate({ view: "home" }, "/")}
          />
        )}

        {route.view === "cast_receiver" && (
          <CastReceiverPage theme={theme} onToggleTheme={toggleTheme} />
        )}
      </main>

      {!hideTopbar && (
        <footer className="border-t border-[var(--border)] mt-12 py-6 px-4">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-[var(--muted)]">
            <div className="flex items-center gap-2 font-semibold">
              <span>🪐 Galaxy Button</span>
              <span>•</span>
              <span>Open-source live trivia &amp; party games</span>
            </div>
            <div className="flex items-center gap-3 flex-wrap justify-center">
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] hover:text-[var(--foreground)] no-underline transition-colors"
              >
                <Github size={15} /> Open Source on GitHub
              </a>
              <button
                type="button"
                onClick={() => navigate({ view: "admin" }, "/admin")}
                className="text-xs font-semibold text-[var(--muted)] hover:text-[var(--foreground)] bg-transparent border-0 cursor-pointer"
              >
                Admin
              </button>
              <a
                href="/llms.txt"
                className="text-xs font-semibold text-[var(--muted)] hover:text-[var(--foreground)] no-underline transition-colors"
              >
                AI Agent? Read this
              </a>
              <a
                href={DONATE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-600 dark:text-amber-300 font-bold transition-colors no-underline"
              >
                <Coffee size={15} /> Support Galaxy Button
              </a>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
