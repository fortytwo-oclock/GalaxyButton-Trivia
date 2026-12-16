import React, { useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { RotateCcw, Send, Trash2 } from "lucide-react";

const COLORS = ["#1b0b3b", "#e21b3c", "#1368ce", "#26890c", "#e67700", "#9c36b5"];

interface Stroke {
  color: string;
  size: number;
  points: Array<{ x: number; y: number }>;
}

interface DrawingCanvasProps {
  onSubmit: (imageDataUrl: string) => void;
}

export function DrawingCanvas({ onSubmit }: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(5);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);

  const redraw = (list: Stroke[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (const s of list) {
      if (s.points.length === 0) continue;
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.size;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (s.points.length === 1) {
        ctx.beginPath();
        ctx.arc(s.points[0].x, s.points[0].y, s.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y);
        }
        ctx.stroke();
      }
    }
  };

  useEffect(() => {
    redraw(strokes);
  }, [strokes]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    const stroke: Stroke = { color, size, points: [pt] };
    activeStrokeRef.current = stroke;
    redraw([...strokes, stroke]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeStrokeRef.current) return;
    activeStrokeRef.current.points.push(getPoint(e));
    redraw([...strokes, activeStrokeRef.current]);
  };

  const handlePointerUp = () => {
    if (!activeStrokeRef.current) return;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
  };

  const handleSubmit = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    onSubmit(canvas.toDataURL("image/jpeg", 0.82));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      <canvas
        ref={canvasRef}
        width={480}
        height={360}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          width: "100%",
          aspectRatio: "4 / 3",
          background: "#ffffff",
          borderRadius: 16,
          touchAction: "none",
          cursor: "crosshair",
          boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
        }}
      />

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.5rem",
        }}
      >
        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              onClick={() => setColor(c)}
              style={{
                width: 32,
                height: 32,
                borderRadius: "50%",
                background: c,
                border: color === c ? "3px solid #ffd43b" : "2px solid rgba(255,255,255,0.4)",
              }}
            />
          ))}
        </div>

        <div className="flex gap-1.5 items-center">
          <Button
            size="sm"
            variant={size === 4 ? "primary" : "secondary"}
            onPress={() => setSize(4)}
          >
            Thin
          </Button>
          <Button
            size="sm"
            variant={size === 10 ? "primary" : "secondary"}
            onPress={() => setSize(10)}
          >
            Bold
          </Button>
          <Button
            isIconOnly
            size="sm"
            variant="secondary"
            isDisabled={strokes.length === 0}
            aria-label="Undo"
            onPress={() => setStrokes((prev) => prev.slice(0, -1))}
          >
            <RotateCcw size={16} />
          </Button>
          <Button
            isIconOnly
            size="sm"
            variant="danger-soft"
            isDisabled={strokes.length === 0}
            aria-label="Clear"
            onPress={() => setStrokes([])}
          >
            <Trash2 size={16} />
          </Button>
        </div>
      </div>

      <Button
        size="lg"
        variant="primary"
        fullWidth
        isDisabled={strokes.length === 0}
        onPress={handleSubmit}
        className="font-black"
      >
        <Send size={18} /> Submit Drawing
      </Button>
    </div>
  );
}
