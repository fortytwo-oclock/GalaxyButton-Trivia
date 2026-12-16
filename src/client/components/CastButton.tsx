import React, { useState } from "react";
import { Button } from "@heroui/react";
import { Cast, Check, Maximize2, Minimize2, Tv } from "lucide-react";
import { useCastSender } from "../lib/useCastSender";

interface CastButtonProps {
  pin: string;
  kind: "trivia" | "party";
}

export function CastButton({ pin, kind }: CastButtonProps) {
  const { castAvailable, connected, deviceName, toggleCast } = useCastSender(pin, kind);
  const [copiedTv, setCopiedTv] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));

  const tvUrl = `${window.location.origin}/tv/${pin}`;

  const openOrCopyTv = () => {
    window.open(tvUrl, "_blank", "noopener,noreferrer");
    navigator.clipboard?.writeText(tvUrl).catch(() => {});
    setCopiedTv(true);
    window.setTimeout(() => setCopiedTv(false), 2000);
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Fullscreen not supported (e.g., iOS Safari)
    }
  };

  return (
    <>
      {castAvailable && (
        <Button
          size="sm"
          variant={connected ? "primary" : "tertiary"}
          onPress={toggleCast}
          aria-label={connected ? `Casting to ${deviceName}` : "Cast to Chromecast"}
        >
          <Cast className="w-4 h-4" />
          <span className="hidden sm:inline">
            {connected ? `Casting: ${deviceName}` : "Cast to TV"}
          </span>
        </Button>
      )}
      <Button
        size="sm"
        variant="tertiary"
        onPress={openOrCopyTv}
        aria-label="Open Big Screen TV view"
      >
        {copiedTv ? <Check className="w-4 h-4 text-emerald-400" /> : <Tv className="w-4 h-4" />}
        <span className="hidden sm:inline">{copiedTv ? "TV Link Copied" : "TV View"}</span>
      </Button>
      <Button
        size="sm"
        variant="tertiary"
        isIconOnly
        onPress={toggleFullscreen}
        aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
      >
        {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
      </Button>
    </>
  );
}
