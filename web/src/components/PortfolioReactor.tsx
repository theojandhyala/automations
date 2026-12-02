import type { CSSProperties } from "react";

const signalColors: Record<string, string> = {
  connected: "#72edff",
  stale: "#ffc480",
  error: "#ffc480",
};

export default function PortfolioReactor({ statuses }: { statuses: string[] }) {
  const segmentColors = (statuses.length ? statuses : [""]).map(
    (status) => signalColors[status] ?? "#37515e",
  );
  const step = 360 / segmentColors.length;
  const gap = Math.min(step / 4, 4);
  const stops = segmentColors.map((color, index) => {
    const start = index * step;
    return `${color} ${start}deg ${(index + 1) * step - gap}deg, transparent ${(index + 1) * step - gap}deg ${(index + 1) * step}deg`;
  });

  return (
    <div className="pf-reactor" aria-hidden="true">
      <div className="pf-reactor-stage">
        <div className="pf-reactor-axis" />
        <div className="pf-reactor-metal" />
        <div className="pf-reactor-ticks" />
        <div
          className="pf-reactor-signal"
          style={
            {
              "--signal": `conic-gradient(from 0deg, ${stops.join(", ")})`,
            } as CSSProperties
          }
        />
        <div className="pf-reactor-orbit" />
        <img
          className="pf-reactor-core-image"
          src="/brand/portfolio/arc-reactor.webp"
          alt=""
          width="820"
          height="820"
          fetchPriority="high"
        />
      </div>
    </div>
  );
}
