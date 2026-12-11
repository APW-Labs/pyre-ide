import type { CSSProperties } from "react";

export interface AccentPreset {
  id: string;
  label: string;
  hex: string;
}

export const ATOM_ACCENT_PRESETS: AccentPreset[] = [
  { id: "default", label: "Theme Default", hex: "" },
  { id: "atom-blue", label: "Atom Blue", hex: "#528bff" },
  { id: "emerald", label: "Emerald", hex: "#3fb950" },
  { id: "orchid", label: "Orchid", hex: "#c678dd" },
  { id: "amber", label: "Amber", hex: "#e5c07b" },
  { id: "coral", label: "Coral", hex: "#e06c75" },
  { id: "cyan", label: "Cyan", hex: "#56b6c2" },
  { id: "rose", label: "Rose", hex: "#f778ba" },
];

function parseHex(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

function mixRgb(
  rgb: [number, number, number],
  target: [number, number, number],
  weight: number
): [number, number, number] {
  return [
    rgb[0] * (1 - weight) + target[0] * weight,
    rgb[1] * (1 - weight) + target[1] * weight,
    rgb[2] * (1 - weight) + target[2] * weight,
  ];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function getAccentCssVars(accentColor?: string): CSSProperties {
  if (!accentColor) return {};
  const rgb = parseHex(accentColor);
  if (!rgb) return {};

  const [r, g, b] = rgb;
  const darker = mixRgb(rgb, [0, 0, 0], 0.14);
  const lighter = mixRgb(rgb, [255, 255, 255], 0.22);
  const lum = relativeLuminance(r, g, b);
  const contrastText = lum > 0.45 ? "#121417" : "#ffffff";

  return {
    "--accent-color": toHex(r, g, b),
    "--accent-bg-color": toHex(darker[0], darker[1], darker[2]),
    "--accent-only-text-color": toHex(lighter[0], lighter[1], lighter[2]),
    "--accent-text": contrastText,
    "--accent-glow": `rgba(${r}, ${g}, ${b}, 0.28)`,
  } as CSSProperties;
}
