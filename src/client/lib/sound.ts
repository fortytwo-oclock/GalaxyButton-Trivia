// Zero-dependency Web Audio API synthesizer for lobby music, countdown, and SFX

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private loopTimer: number | null = null;
  private currentLoop: "none" | "lobby" | "question" = "none";
  private step = 0;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(mute: boolean): void {
    this.muted = mute;
    if (mute) {
      this.stopMusic();
    }
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType = "triangle",
    volume = 0.14,
    delaySec = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playJoin(): void {
    this.playTone(523.25, 0.12, "sine", 0.14, 0);
    this.playTone(659.25, 0.14, "sine", 0.14, 0.07);
    this.playTone(783.99, 0.18, "triangle", 0.12, 0.14);
  }

  playLockIn(): void {
    this.playTone(587.33, 0.08, "triangle", 0.14, 0);
    this.playTone(880, 0.12, "sine", 0.12, 0.05);
  }

  playTick(urgent = false): void {
    this.playTone(urgent ? 1046.5 : 740, urgent ? 0.09 : 0.06, "square", urgent ? 0.1 : 0.05);
  }

  playCorrect(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => this.playTone(n, 0.22, "triangle", 0.16, i * 0.07));
  }

  playWrong(): void {
    this.playTone(311.13, 0.2, "sawtooth", 0.1, 0);
    this.playTone(233.08, 0.35, "sawtooth", 0.1, 0.15);
  }

  playResults(): void {
    this.playTone(440, 0.15, "triangle", 0.13, 0);
    this.playTone(554.37, 0.15, "triangle", 0.13, 0.08);
    this.playTone(659.25, 0.3, "triangle", 0.15, 0.16);
  }

  playPodium(): void {
    const fanfare = [
      { f: 523.25, d: 0.15, t: 0 },
      { f: 659.25, d: 0.15, t: 0.12 },
      { f: 783.99, d: 0.15, t: 0.24 },
      { f: 1046.5, d: 0.45, t: 0.36 },
      { f: 783.99, d: 0.15, t: 0.65 },
      { f: 1046.5, d: 0.6, t: 0.8 },
    ];
    fanfare.forEach((n) => this.playTone(n.f, n.d, "triangle", 0.18, n.t));
  }

  startLobbyMusic(): void {
    if (this.muted || this.currentLoop === "lobby") return;
    this.stopMusic();
    this.currentLoop = "lobby";
    this.step = 0;

    // Bouncy upbeat pentatonic lobby groove
    const bass = [130.81, 130.81, 164.81, 196.0, 146.83, 146.83, 196.0, 164.81];
    const lead = [523.25, 0, 659.25, 587.33, 523.25, 783.99, 659.25, 0];

    const tick = () => {
      if (this.muted || this.currentLoop !== "lobby") return;
      const idx = this.step % bass.length;
      this.playTone(bass[idx], 0.22, "triangle", 0.08);
      if (lead[idx] > 0) {
        this.playTone(lead[idx], 0.16, "sine", 0.07);
      }
      this.step++;
      this.loopTimer = window.setTimeout(tick, 320);
    };
    tick();
  }

  startQuestionMusic(): void {
    if (this.muted || this.currentLoop === "question") return;
    this.stopMusic();
    this.currentLoop = "question";
    this.step = 0;

    // Driving game-show pulse
    const pulse = [196.0, 246.94, 293.66, 246.94, 220.0, 261.63, 329.63, 261.63];

    const tick = () => {
      if (this.muted || this.currentLoop !== "question") return;
      const idx = this.step % pulse.length;
      this.playTone(pulse[idx], 0.15, "triangle", 0.07);
      if (this.step % 2 === 0) {
        this.playTone(pulse[idx] / 2, 0.18, "sine", 0.08);
      }
      this.step++;
      this.loopTimer = window.setTimeout(tick, 240);
    };
    tick();
  }

  stopMusic(): void {
    this.currentLoop = "none";
    if (this.loopTimer !== null) {
      window.clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
  }
}

export const sound = new SoundEngine();
