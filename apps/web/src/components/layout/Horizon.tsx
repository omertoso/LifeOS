import { memo } from "react";

// 固定种子的山脊轮廓。每层只生成一个 path，页面更新时不重复采样。
function ridge(points: number[], roughness: number, seed: number) {
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const line: string[] = ["M0 180"];
  const segment = (x: number, width: number, a: number, b: number, spread: number) => {
    if (width <= 2) {
      line.push("L" + x + " " + Math.round(a));
      return;
    }
    const mid = (a + b) / 2 + random() * spread;
    segment(x, width / 2, a, mid, spread * 0.64);
    segment(x + width / 2, width / 2, mid, b, spread * 0.64);
  };
  points.slice(1).forEach((y, i) => segment(i * 64, 64, points[i]!, y, roughness));
  return line.join("") + "L1024 " + points.at(-1) + "V180Z";
}

const distant = ridge([88, 70, 73, 60, 99, 66, 81, 42, 87, 72, 35, 79, 71, 88, 64, 76, 58], 21, 17);
const middle = ridge([83, 76, 106, 84, 79, 104, 55, 87, 114, 85, 71, 45, 95, 92, 74, 100, 74], 19, 73);
const near = ridge([109, 107, 101, 128, 93, 77, 101, 125, 139, 124, 95, 108, 71, 91, 143, 102, 90], 13, 5);
const foothills = ridge([164, 158, 152, 108, 128, 122, 137, 152, 165, 136, 127, 121, 114,  90, 137, 134, 130], 10, 49);

export const Horizon = memo(function Horizon({ hour }: { hour: number }) {
  const night = hour < 6 || hour >= 19;
  const dusk = hour >= 16 && !night;
  return (
    <div className="horizon" data-sky={night ? "night" : dusk ? "dusk" : "day"} aria-hidden="true">
      <svg viewBox="0 0 1024 180" preserveAspectRatio="xMidYMax slice" focusable="false">
        <defs>
          <radialGradient id="sky-light" cy="50%" r="50%">
            <stop stopColor="var(--sun)" stopOpacity=".5" />
            <stop offset=".45" stopColor="var(--sky-haze)" stopOpacity=".32" />
            <stop offset="1" stopColor="var(--sky-haze)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="slope" x2="0" y2="1">
            <stop stopColor="var(--ridge)" />
            <stop offset="1" stopColor="var(--sky-haze)" />
          </linearGradient>
          <pattern id="sky-grid" width="35" height="35" patternUnits="userSpaceOnUse">
            <path d="M0 3V0H3" fill="none" stroke="var(--text)" strokeOpacity=".32" />
          </pattern>
        </defs>
        <ellipse cx="514" cy="97" rx="352" ry="169" fill="url(#sky-light)" />
        <path fill="url(#sky-grid)" d="M0 0H1024V180H0Z" />
        <g className="horizon-orbit" stroke="var(--sun)" opacity=".38" fill="none">
          <circle cx="514" cy="68" r="50" strokeWidth=".65" />
          <circle cx="514" cy="68" r="60" strokeDasharray="1 5" strokeWidth="2" />
          <path d="M514 4v8m-70 56h16m108 0h16" />
        </g>
        <circle className="horizon-sun" cx="514" cy="68" r={night ? 23 : 32} fill="var(--sun)" />
        <path className="horizon-cloud" d="M353 52h116l-40 2h-88zm99 6h44l-27 1zm95-17h100l-85 2zm-33 29h108l-102 2z" fill="var(--sky-haze)" />
        <g className="horizon-back">
          <path d={distant} fill="var(--sky-haze)" opacity=".76" />
          <path d={middle} fill="url(#slope)" stroke="var(--sky-haze)" strokeWidth=".7" />
          <path d="M384 55l-15 22 8-6-5 14 14-19 14 7zm320-10-14 19 3-10-20 19 5-10-29 16z" fill="var(--sky-haze)" opacity=".75" />
        </g>
        <path d={near} fill="var(--ridge)" />
        <g className="horizon-front" fill="var(--bg-2)">
          <path d={foothills} />
          <g transform="translate(410 105)">
            <path d="M-2 32V7h4v25M-12 7h24v3h-24zM-8 0h16v7H-8zM-10 0l4-3H6l4 3z" />
            <path d="M0 0v-18M-3 10l-7 29m13-29 7 29M-8 30 6 17M8 30-6 17M-12 7V4h24v3M-10 7V4M10 7V4" stroke="var(--bg-2)" fill="none" strokeWidth="1.6" />
            <path d="M-6 2h4v3h-4zm6 0h5v3h-5z" fill="var(--sun)" />
            <circle cy="-18" r="1.6" fill="var(--sun)" />
          </g>
        </g>
      </svg>
    </div>
  );
});
