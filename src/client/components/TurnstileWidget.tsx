import { useEffect, useRef, useState } from "react";

const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileRenderOptions {
  sitekey: string;
  theme?: "light" | "dark" | "auto";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  remove: (widgetId: string) => void;
  reset: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let cachedSiteKey: string | null | undefined;
let cachedSiteKeyPromise: Promise<string | null> | null = null;
let scriptPromise: Promise<void> | null = null;

export function fetchTurnstileSiteKey(): Promise<string | null> {
  if (cachedSiteKey !== undefined) return Promise.resolve(cachedSiteKey);
  if (!cachedSiteKeyPromise) {
    cachedSiteKeyPromise = fetch("/api/health")
      .then(async (res) => {
        if (!res.ok) {
          cachedSiteKeyPromise = null;
          return null;
        }
        const data = (await res.json()) as { turnstileSiteKey?: unknown };
        const key =
          typeof data?.turnstileSiteKey === "string" && data.turnstileSiteKey.trim()
            ? data.turnstileSiteKey.trim()
            : null;
        cachedSiteKey = key;
        return key;
      })
      .catch(() => {
        cachedSiteKeyPromise = null;
        return null;
      });
  }
  return cachedSiteKeyPromise;
}

function useTurnstileSiteKey(): string | null {
  const [siteKey, setSiteKey] = useState<string | null>(cachedSiteKey ?? null);

  useEffect(() => {
    if (cachedSiteKey !== undefined) {
      setSiteKey(cachedSiteKey);
      return;
    }
    let active = true;
    fetchTurnstileSiteKey().then((key) => {
      if (active) setSiteKey(key);
    });
    return () => {
      active = false;
    };
  }, []);

  return siteKey;
}

export function useTurnstileEnabled(): boolean {
  return Boolean(useTurnstileSiteKey());
}

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Turnstile requires a browser environment."));
  }
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src^="${TURNSTILE_SCRIPT_SRC}"]`
    );
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          scriptPromise = null;
          reject(new Error("Failed to load Cloudflare Turnstile."));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Failed to load Cloudflare Turnstile."));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

interface TurnstileWidgetProps {
  onToken: (token: string) => void;
  theme?: "light" | "dark" | "auto";
  className?: string;
}

export function TurnstileWidget({ onToken, theme = "auto", className }: TurnstileWidgetProps) {
  const siteKey = useTurnstileSiteKey();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    const container = containerRef.current;
    if (!siteKey || !container) return;

    let cancelled = false;
    let widgetId: string | null = null;

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !window.turnstile) return;
        widgetId = window.turnstile.render(container, {
          sitekey: siteKey,
          theme,
          callback: (token: string) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(""),
          "error-callback": () => onTokenRef.current(""),
        });
      })
      .catch(() => {
        if (!cancelled) onTokenRef.current("");
      });

    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // ignore cleanup errors if widget was already removed
        }
      }
    };
  }, [siteKey, theme]);

  if (!siteKey) return null;

  return <div ref={containerRef} className={className} />;
}
