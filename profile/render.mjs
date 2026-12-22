import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const configPath = resolve(__dirname, "config.json");
const dataPath = resolve(__dirname, "data", "github.json");
const cardsDir = resolve(__dirname, "cards");
const readmePath = resolve(rootDir, "README.md");

const config = JSON.parse(await readFile(configPath, "utf8"));

// ── Load fonts (JetBrains Mono 400 & 700 from @fontsource/jetbrains-mono) ────
const font400Path = resolve(
  rootDir,
  "node_modules",
  "@fontsource",
  "jetbrains-mono",
  "files",
  "jetbrains-mono-latin-400-normal.woff2"
);
const font700Path = resolve(
  rootDir,
  "node_modules",
  "@fontsource",
  "jetbrains-mono",
  "files",
  "jetbrains-mono-latin-700-normal.woff2"
);

const font400Buf = await readFile(font400Path);
const font700Buf = await readFile(font700Path);

async function buildFontCss(text, { bold = true, regular = true } = {}) {
  const uniqueChars = [...new Set([" ", ...text])].join("");
  const rules = [];
  if (regular) {
    const sub400 = await subsetFont(font400Buf, uniqueChars, { targetFormat: "woff2" });
    rules.push(
      `@font-face{font-family:"JetBrains Mono";font-style:normal;font-weight:400;src:url("data:font/woff2;base64,${sub400.toString("base64")}") format("woff2");}`
    );
  }
  if (bold) {
    const sub700 = await subsetFont(font700Buf, uniqueChars, { targetFormat: "woff2" });
    rules.push(
      `@font-face{font-family:"JetBrains Mono";font-style:normal;font-weight:700;src:url("data:font/woff2;base64,${sub700.toString("base64")}") format("woff2");}`
    );
  }
  return rules.join("");
}

// ── XML & Text Utilities ─────────────────────────────────────────────────────
function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shortHash(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 7);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrapText(text, maxChars, maxLines = 3) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  let idx = 0;
  for (; idx < words.length; idx++) {
    const w = words[idx];
    if (!line) {
      line = w;
    } else if (line.length + 1 + w.length <= maxChars) {
      line += " " + w;
    } else {
      lines.push(line);
      line = w;
      if (lines.length === maxLines - 1) {
        idx += 1;
        break;
      }
    }
  }
  if (line && lines.length < maxLines) {
    for (; idx < words.length; idx++) {
      const w = words[idx];
      if (line.length + 1 + w.length <= maxChars) {
        line += " " + w;
      } else {
        line = line.length > maxChars - 1 ? line.slice(0, maxChars - 1) + "…" : line + "…";
        break;
      }
    }
    lines.push(line);
  }
  return lines;
}

// ── Color Utilities ──────────────────────────────────────────────────────────
function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

function lerpColor(hexA, hexB, t) {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/**
 * Generates 7 shades interpolated smoothly across the theme's accent ramp.
 * index 0 = softest accent tint, index 6 = strongest accent tone.
 */
function buildSevenShades(themeSquares) {
  // themeSquares = [empty, lvl1, lvl2, lvl3, lvl4]
  const stops = [
    themeSquares[1],
    themeSquares[2],
    themeSquares[3],
    themeSquares[4],
  ];
  const shades = [];
  for (let i = 0; i < 7; i++) {
    const pos = (i / 6) * (stops.length - 1);
    const idx = Math.floor(pos);
    const nextIdx = Math.min(stops.length - 1, idx + 1);
    const frac = pos - idx;
    shades.push(lerpColor(stops[idx], stops[nextIdx], frac));
  }
  return shades;
}

// ── Simple Icons + Clean Line Icon Fallbacks ─────────────────────────────────
const iconBySlug = new Map();
for (const value of Object.values(simpleIcons)) {
  if (value && typeof value === "object" && value.slug && value.path) {
    iconBySlug.set(value.slug.toLowerCase(), value);
  }
}

const SLUG_ALIASES = {
  css3: "css",
  visualstudiocode: "vscodium",
  vscode: "vscodium",
};

const CUSTOM_LINE_ICONS = {
  visualstudiocode: {
    viewBox: "0 0 24 24",
    svg: `<path d="M17.5 3.5L8.2 12l9.3 8.5L21 18.8V5.2l-3.5-1.7zM17.5 7.4v9.2L11.8 12l5.7-4.6zM4.2 8.2L3 9.4l3.2 2.6L3 14.6l1.2 1.2L8.2 12 4.2 8.2z" fill="none" stroke="COLOR" stroke-width="1.6" stroke-linejoin="round"/>`,
  },
  vscode: {
    viewBox: "0 0 24 24",
    svg: `<path d="M17.5 3.5L8.2 12l9.3 8.5L21 18.8V5.2l-3.5-1.7zM17.5 7.4v9.2L11.8 12l5.7-4.6zM4.2 8.2L3 9.4l3.2 2.6L3 14.6l1.2 1.2L8.2 12 4.2 8.2z" fill="none" stroke="COLOR" stroke-width="1.6" stroke-linejoin="round"/>`,
  },
  linkedin: {
    viewBox: "0 0 24 24",
    svg: `<rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="COLOR" stroke-width="1.8"/><line x1="8" y1="10.5" x2="8" y2="17" stroke="COLOR" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="7.5" r="1" fill="COLOR"/><path d="M12 17v-4a2.5 2.5 0 0 1 5 0v4M12 10.5v6.5" fill="none" stroke="COLOR" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  gmail: {
    viewBox: "0 0 24 24",
    svg: `<rect x="2.5" y="5" width="19" height="14" rx="2" fill="none" stroke="COLOR" stroke-width="1.8"/><path d="M3 6.5l9 6.5 9-6.5" fill="none" stroke="COLOR" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  css3: {
    viewBox: "0 0 24 24",
    svg: `<path d="M4 3h16l-1.5 15L12 21l-6.5-3L4 3z" fill="none" stroke="COLOR" stroke-width="1.8" stroke-linejoin="round"/><path d="M7.5 8h9l-.5 4H8.5l.3 3 3.2 1.2 3.2-1.2.2-1.5" fill="none" stroke="COLOR" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
};

function renderIconSvg(slug, x, y, size, color) {
  const key = String(slug || "").toLowerCase();
  const custom = CUSTOM_LINE_ICONS[key];
  let si = iconBySlug.get(key);
  if (!si && SLUG_ALIASES[key]) {
    si = iconBySlug.get(SLUG_ALIASES[key]);
  }
  if (si && key !== "visualstudiocode" && key !== "vscode") {
    return `<g transform="translate(${x}, ${y}) scale(${(size / 24).toFixed(4)})"><path d="${si.path}" fill="${color}"/></g>`;
  }
  if (custom) {
    return `<g transform="translate(${x}, ${y}) scale(${(size / 24).toFixed(4)})">${custom.svg.replaceAll("COLOR", color)}</g>`;
  }
  // Generic square-grid fallback icon
  return `<g transform="translate(${x}, ${y}) scale(${(size / 24).toFixed(4)})"><rect x="3" y="3" width="8" height="8" rx="1.5" fill="none" stroke="${color}" stroke-width="1.8"/><rect x="13" y="3" width="8" height="8" rx="1.5" fill="none" stroke="${color}" stroke-width="1.8"/><rect x="3" y="13" width="8" height="8" rx="1.5" fill="none" stroke="${color}" stroke-width="1.8"/><rect x="13" y="13" width="8" height="8" rx="1.5" fill="${color}"/></g>`;
}

// ── 5x7 Pixel Font for Header Name ───────────────────────────────────────────
const FONT_5X7 = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function getNamePixels(text) {
  const upper = String(text).toUpperCase();
  const cols = [];
  for (let i = 0; i < upper.length; i++) {
    const ch = upper[i];
    const glyph = FONT_5X7[ch] || FONT_5X7[" "];
    for (let x = 0; x < 5; x++) {
      const col = [];
      for (let y = 0; y < 7; y++) {
        col.push(glyph[y][x] === "1");
      }
      cols.push(col);
    }
    if (i < upper.length - 1) {
      cols.push([false, false, false, false, false, false, false]);
    }
  }
  return cols;
}

// ── Avatar 40x40 Processor (sharp) ───────────────────────────────────────────
async function processAvatarGrid(avatarRelPath, cropCfg = {}) {
  const gridSize = 40;
  const fullPath = resolve(rootDir, avatarRelPath);
  if (!existsSync(fullPath)) {
    return null;
  }

  const meta = await sharp(fullPath).metadata();
  const w = meta.width || 1000;
  const h = meta.height || 1000;
  const sizeRatio = cropCfg.size ?? 0.54;
  const cropSide = Math.round(Math.min(w, h) * sizeRatio);
  const left = Math.max(0, Math.min(w - cropSide, Math.round((cropCfg.x ?? 0.25) * w)));
  const top = Math.max(0, Math.min(h - cropSide, Math.round((cropCfg.y ?? 0.04) * h)));

  const { data } = await sharp(fullPath)
    .extract({ left, top, width: cropSide, height: cropSide })
    .resize(gridSize, gridSize, { fit: "cover" })
    .modulate({ brightness: 1.04 })
    .linear(1.18, -18)
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = data.length / (gridSize * gridSize);
  const pixels = [];
  const fgLumValues = [];

  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      const idx = (y * gridSize + x) * channels;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // Normalized coords centered on face/shoulders
      const nx = (x - (gridSize - 1) / 2) / (gridSize / 2); // -1..1
      const ny = (y - gridSize * 0.44) / (gridSize / 2); // shifted up slightly for head + collar

      // Green foliage detection
      const isGreenBg = g > r + 8 && g > b + 4;
      // Hazy bright sky / cool neutral background outside core face
      const isCoolBrightBg = r > 155 && g > 160 && b > 155 && b >= r - 6;
      const distHead = (nx * nx) / (0.64 * 0.64) + (ny * ny) / (0.86 * 0.86);
      const isShoulderZone = y >= 29 && Math.abs(nx) <= 0.88;
      const isOutsidePortrait = distHead > 1.08 && !isShoulderZone;
      // Keep strong hair/skin/shirt pixels even if slightly near boundary
      const isVeryDark = r < 70 && g < 70 && b < 70;
      const isWarmRed = r > g + 20 && r > b + 20;

      const isBg =
        (isGreenBg && !isVeryDark && distHead > 0.42) ||
        (isCoolBrightBg && distHead > 0.42 && !isWarmRed) ||
        (isOutsidePortrait && !isWarmRed && (isGreenBg || isCoolBrightBg || distHead > 1.45));

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      pixels.push({ x, y, r, g, b, lum, isBg });
      if (!isBg) fgLumValues.push(lum);
    }
  }

  // Percentile contrast stretch for crisp 7-shade face readability
  fgLumValues.sort((a, b) => a - b);
  const pLow = fgLumValues[Math.floor(fgLumValues.length * 0.04)] ?? 20;
  const pHigh = fgLumValues[Math.floor(fgLumValues.length * 0.96)] ?? 230;
  const range = Math.max(40, pHigh - pLow);

  return pixels.map((p) => {
    if (p.isBg) {
      return { x: p.x, y: p.y, level: -1 };
    }
    const norm = Math.max(0, Math.min(1, (p.lum - pLow) / range));
    // level 0 = darkest feature (hair/eyes/beard), level 6 = brightest highlight (skin/collar)
    const level = Math.max(0, Math.min(6, Math.round(norm * 6)));
    return { x: p.x, y: p.y, level };
  });
}

// ── GitHub Data Loader (Real or Honest Sample Data) ──────────────────────────
function buildSampleData() {
  const rng = mulberry32(452026);
  const weeks = [];
  const endDate = new Date("2026-12-22T00:00:00Z");
  const startDate = new Date(endDate);
  startDate.setUTCDate(endDate.getUTCDate() - (52 * 7 + 6));

  let totalContributions = 0;
  const days = [];
  let cursor = new Date(startDate);
  let week = [];

  for (let i = 0; i < 53 * 7; i++) {
    const iso = cursor.toISOString().slice(0, 10);
    const dayIdx = i;
    // Embed a clear sample 18-day streak so the streak animation shines
    let count = 0;
    if (dayIdx >= 230 && dayIdx <= 247) {
      count = 2 + Math.floor(rng() * 8);
    } else if (dayIdx >= 364 && dayIdx <= 370) {
      count = 1 + Math.floor(rng() * 5);
    } else {
      const r = rng();
      if (r > 0.62) count = 1 + Math.floor(rng() * 2);
      if (r > 0.80) count = 3 + Math.floor(rng() * 4);
      if (r > 0.93) count = 7 + Math.floor(rng() * 6);
    }
    totalContributions += count;
    const entry = { date: iso, contributionCount: count };
    days.push(entry);
    week.push(entry);
    if (week.length === 7) {
      weeks.push({ contributionDays: week });
      week = [];
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  if (week.length > 0) weeks.push({ contributionDays: week });

  // Compute streaks from the sample calendar
  let longest = 0,
    longestStart = null,
    longestEnd = null,
    run = 0,
    runStart = null;
  for (const d of days) {
    if (d.contributionCount > 0) {
      if (run === 0) runStart = d.date;
      run += 1;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = d.date;
      }
    } else {
      run = 0;
      runStart = null;
    }
  }
  let current = 0,
    currentStart = null,
    currentEnd = null;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].contributionCount > 0) {
      if (current === 0) currentEnd = days[i].date;
      currentStart = days[i].date;
      current += 1;
    } else {
      break;
    }
  }

  return {
    sample: true,
    username: config.username,
    stats: {
      commits: 412,
      prs: 28,
      issues: 14,
      stars: 19,
      repos: 18,
      followers: 24,
      totalContributions,
    },
    streaks: {
      longest: { count: longest, start: longestStart, end: longestEnd },
      current: { count: current, start: currentStart, end: currentEnd },
    },
    languages: [
      { name: "JavaScript", color: "#F7DF1E", percent: 44 },
      { name: "Python", color: "#3572A5", percent: 22 },
      { name: "HTML", color: "#E34C26", percent: 14 },
      { name: "CSS", color: "#663399", percent: 11 },
      { name: "C++", color: "#F34B7D", percent: 6 },
      { name: "TypeScript", color: "#3178C6", percent: 3 },
    ],
    calendar: {
      totalContributions,
      weeks,
    },
  };
}

let ghData;
if (existsSync(dataPath)) {
  ghData = JSON.parse(await readFile(dataPath, "utf8"));
  ghData.sample = false;
  console.log(`Loaded fetched GitHub data from ${dataPath}`);
} else {
  ghData = buildSampleData();
  console.log("No fetched data found at profile/data/github.json — using labeled sample data.");
}

// ── Shared SVG Helpers ───────────────────────────────────────────────────────
function svgWrap({ width, height, title, css, body }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}">
  <title>${esc(title)}</title>
  <style>
    ${css}
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
      }
    }
  </style>
  ${body}
</svg>
`;
}

function cardFrame(width, height, theme, rx = 18) {
  return `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="${rx}" fill="${theme.card}" stroke="${theme.border}" stroke-width="2"/>`;
}

function sampleBadge(x, y, theme) {
  return `<g>
    <rect x="${x}" y="${y}" width="144" height="30" rx="8" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1.2"/>
    <text x="${x + 72}" y="${y + 20}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="14.5" font-weight="400" fill="${theme.secondary}">Sample data</text>
  </g>`;
}

function formatShortDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00Z");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

function formatDateRange(start, end) {
  if (!start || !end) return "No active streak";
  return `${formatShortDate(start)} – ${formatShortDate(end)}`;
}

// ── Card 1: Header (1280x420) ────────────────────────────────────────────────
const avatarGrid = await processAvatarGrid(config.avatar, config.avatarCrop);

async function renderHeader(mode, theme) {
  const W = 1280;
  const H = 420;
  const shades = buildSevenShades(theme.squares);
  // Light mode: dark face pixels (level 0) -> deepest shade (shades[6]), bright highlights (level 6) -> lightest shade (shades[0])
  // Dark mode: flip so dark pixels (level 0) -> deepest dark shade (shades[0] or dark), bright skin (level 6) -> brightest shade (shades[6])
  const palette = mode === "light" ? [...shades].reverse() : shades;

  const textForFont = `${config.name}${config.role}${config.location}@${config.username}·`;
  const fontCss = await buildFontCss(textForFont);

  // Left: 40x40 rounded square face portrait
  const cell = 7;
  const gap = 1.6;
  const step = cell + gap;
  const gridPx = 40 * cell + 39 * gap; // ~342px
  const avX = 48;
  const avY = Math.round((H - gridPx) / 2);

  let avatarRects = "";
  const facePixels = avatarGrid || [];
  for (const p of facePixels) {
    const px = (avX + p.x * step).toFixed(1);
    const py = (avY + p.y * step).toFixed(1);
    if (p.level < 0) {
      avatarRects += `<rect x="${px}" y="${py}" width="${cell}" height="${cell}" rx="2" fill="${theme.squares[0]}" opacity="0.55"/>`;
    } else {
      const fill = palette[p.level];
      // 8 staggered wave groups so CSS stays compact & fast
      const wave = Math.floor((p.x + p.y) / 10);
      avatarRects += `<rect class="av av-${wave}" x="${px}" y="${py}" width="${cell}" height="${cell}" rx="2" fill="${fill}"/>`;
    }
  }

  // Right: Name in 5x7 pixel font on a grid of squares
  const nameCols = getNamePixels(config.name); // e.g. 29 cols for "AYUSH"
  const padX = 4;
  const padY = 2;
  const totalCols = nameCols.length + padX * 2;
  const totalRows = 7 + padY * 2; // 11 rows
  const rightAreaX = 442;
  const rightAreaW = W - rightAreaX - 48; // 790px
  const maxStep = Math.floor(Math.min(rightAreaW / totalCols, 215 / totalRows));
  const sqSize = Math.max(10, maxStep - 3);
  const sqStep = sqSize + 3;
  const nameGridW = totalCols * sqStep - 3;
  const nameGridH = totalRows * sqStep - 3;
  const nx0 = rightAreaX + Math.round((rightAreaW - nameGridW) / 2);
  const ny0 = 62;

  const rng = mulberry32(99123);
  let nameRects = "";
  for (let r = 0; r < totalRows; r++) {
    for (let c = 0; c < totalCols; c++) {
      const inNameX = c - padX;
      const inNameY = r - padY;
      const isName =
        inNameX >= 0 &&
        inNameX < nameCols.length &&
        inNameY >= 0 &&
        inNameY < 7 &&
        nameCols[inNameX][inNameY];

      const rx = nx0 + c * sqStep;
      const ry = ny0 + r * sqStep;
      // Random background contribution square shade
      const rv = rng();
      const bgLevel = rv < 0.45 ? 0 : rv < 0.72 ? 1 : rv < 0.90 ? 2 : 3;
      const bgFill = theme.squares[bgLevel];

      if (isName) {
        const litFill = mode === "dark" ? theme.squares[4] : theme.squares[3];
        const colBucket = Math.min(11, Math.floor((c / totalCols) * 12));
        nameRects += `<rect class="px-bg" x="${rx}" y="${ry}" width="${sqSize}" height="${sqSize}" rx="3" fill="${bgFill}"/>`;
        nameRects += `<rect class="px-lit px-${colBucket}" x="${rx}" y="${ry}" width="${sqSize}" height="${sqSize}" rx="3" fill="${litFill}"/>`;
      } else {
        nameRects += `<rect class="px-bg" x="${rx}" y="${ry}" width="${sqSize}" height="${sqSize}" rx="3" fill="${bgFill}" opacity="${bgLevel === 0 ? "0.7" : "0.42"}"/>`;
      }
    }
  }

  // Soft light sweep clipped to the name grid
  const sweepId = `sweep-${mode}`;
  const sweepClip = `<clipPath id="${sweepId}"><rect x="${nx0}" y="${ny0}" width="${nameGridW}" height="${nameGridH}" rx="8"/></clipPath>`;
  const sweepGradId = `sweep-grad-${mode}`;
  const sweepGrad = `<linearGradient id="${sweepGradId}" x1="0%" y1="0%" x2="100%" y2="0%">
    <stop offset="0%" stop-color="${theme.card}" stop-opacity="0"/>
    <stop offset="50%" stop-color="#FFFFFF" stop-opacity="${mode === "dark" ? "0.28" : "0.42"}"/>
    <stop offset="100%" stop-color="${theme.card}" stop-opacity="0"/>
  </linearGradient>`;

  // Generate staggered CSS delays for avatar waves & name columns
  let delayCss = "";
  for (let w = 0; w <= 8; w++) {
    delayCss += `.av-${w}{animation:avPop 12s ease-in-out ${(w * 0.08).toFixed(2)}s infinite both;}`;
  }
  for (let k = 0; k < 12; k++) {
    delayCss += `.px-${k}{animation:nameLit 12s ease-in-out ${(k * 0.07).toFixed(2)}s infinite both;}`;
  }

  const css = `
    ${fontCss}
    .av { transform-box: fill-box; transform-origin: center; }
    .px-lit { transform-box: fill-box; transform-origin: center; }
    @keyframes avPop {
      0% { opacity: 0; transform: scale(0.35); }
      10% { opacity: 1; transform: scale(1.06); }
      14%, 86% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0; transform: scale(0.35); }
    }
    @keyframes nameLit {
      0%, 8% { opacity: 0; transform: scale(0.4); }
      16%, 84% { opacity: 1; transform: scale(1); }
      92%, 100% { opacity: 0; transform: scale(0.4); }
    }
    @keyframes sweepMove {
      0%, 24% { transform: translateX(-${nameGridW + 180}px); opacity: 0; }
      28% { opacity: 1; }
      52% { transform: translateX(${nameGridW + 180}px); opacity: 1; }
      56%, 100% { transform: translateX(${nameGridW + 180}px); opacity: 0; }
    }
    .sweep-bar { animation: sweepMove 12s ease-in-out infinite both; }
    .meta-line { animation: fadeHold 12s ease-in-out infinite both; }
    @keyframes fadeHold {
      0%, 10% { opacity: 0; transform: translateY(8px); }
      20%, 86% { opacity: 1; transform: translateY(0); }
      94%, 100% { opacity: 0; transform: translateY(8px); }
    }
    ${delayCss}
  `;

  // Divider accent bar
  const dividerY = ny0 + nameGridH + 26;
  const body = `
    <defs>${sweepClip}${sweepGrad}</defs>
    ${cardFrame(W, H, theme)}
    <!-- Subtle inner portrait frame -->
    <rect x="${avX - 10}" y="${avY - 10}" width="${gridPx + 20}" height="${gridPx + 20}" rx="12" fill="none" stroke="${theme.border}" stroke-width="1.5"/>
    <g>${avatarRects}</g>

    <!-- Name pixel grid + soft sweep -->
    <g>${nameRects}</g>
    <g clip-path="url(#${sweepId})">
      <rect class="sweep-bar" x="${nx0 - 120}" y="${ny0}" width="180" height="${nameGridH}" fill="url(#${sweepGradId})" transform="skewX(-18)"/>
    </g>

    <!-- Role, Location & Username -->
    <g class="meta-line">
      <rect x="${nx0}" y="${dividerY}" width="38" height="4" rx="2" fill="${theme.squares[3]}"/>
      <rect x="${nx0 + 44}" y="${dividerY}" width="12" height="4" rx="2" fill="${theme.squares[2]}"/>
      <rect x="${nx0 + 62}" y="${dividerY}" width="6" height="4" rx="2" fill="${theme.squares[1]}"/>
      <text x="${nx0}" y="${dividerY + 34}" font-family="JetBrains Mono, monospace" font-size="19" font-weight="700" fill="${theme.text}">${esc(config.role)}</text>

      <!-- Tiny pixel pin icon -->
      <rect x="${nx0}" y="${dividerY + 52}" width="10" height="10" rx="2" fill="${theme.squares[3]}"/>
      <rect x="${nx0 + 3}" y="${dividerY + 55}" width="4" height="4" rx="1" fill="${theme.card}"/>
      <rect x="${nx0 + 3.5}" y="${dividerY + 62}" width="3" height="3" rx="0.5" fill="${theme.squares[3]}"/>
      <text x="${nx0 + 18}" y="${dividerY + 62}" font-family="JetBrains Mono, monospace" font-size="14" font-weight="400" fill="${theme.secondary}">${esc(config.location)}</text>

      <text x="${nx0 + nameGridW}" y="${dividerY + 62}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="14" font-weight="400" fill="${theme.secondary}">@${esc(config.username)}</text>
    </g>
  `;

  return svgWrap({
    width: W,
    height: H,
    title: `${config.name} — ${config.role}`,
    css,
    body,
  });
}

// ── Card 2: About (git log --graph, 1280x392) ────────────────────────────────
async function renderAbout(mode, theme) {
  const W = 1280;
  const rows = config.about || [];
  const rowH = 66;
  const topPad = 94;
  const H = topPad + rows.length * rowH + 34;

  const commits = rows.map((item, idx) => ({
    ...item,
    hash: shortHash(`${idx}:${item.message}:${item.date}`),
    isHead: idx === 0,
  }));

  const textForFont = [
    "$ git log --graph --oneline --decorate",
    "main",
    "(HEAD -> main)",
    ...commits.flatMap((c) => [c.hash, c.message, c.date]),
  ].join("");
  const fontCss = await buildFontCss(textForFont);

  const lineStartY = topPad + 22;
  const lineEndY = topPad + (commits.length - 1) * rowH + 22;
  const branchX = 56;
  const totalLineLen = Math.max(10, lineEndY - lineStartY);

  let delayCss = "";
  let commitEls = "";
  commits.forEach((c, i) => {
    const cy = topPad + i * rowH + 22;
    const delay = (i * 0.16).toFixed(2);
    delayCss += `.cmt-${i}{animation:cmtIn 12s ease-in-out ${delay}s infinite both;}`;
    const nodeColor = c.isHead ? theme.squares[3] : theme.squares[2];
    const headBadge = c.isHead
      ? `<text x="${branchX + 122}" y="${cy + 6}" font-family="JetBrains Mono, monospace" font-size="17" font-weight="700" fill="${theme.squares[mode === "dark" ? 4 : 3]}">(HEAD -&gt; main)</text>`
      : "";
    const msgX = c.isHead ? branchX + 286 : branchX + 122;

    commitEls += `
      <g class="cmt cmt-${i}">
        <rect x="${branchX - 9}" y="${cy - 9}" width="18" height="18" rx="4" fill="${nodeColor}" stroke="${theme.card}" stroke-width="2.5"/>
        <text x="${branchX + 28}" y="${cy + 6}" font-family="JetBrains Mono, monospace" font-size="18.5" font-weight="700" fill="${theme.squares[mode === "dark" ? 4 : 3]}">${esc(c.hash)}</text>
        ${headBadge}
        <text x="${msgX}" y="${cy + 6}" font-family="JetBrains Mono, monospace" font-size="17.5" font-weight="400" fill="${theme.text}">${esc(c.message)}</text>
        <text x="${W - 40}" y="${cy + 6}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="16.5" font-weight="400" fill="${theme.secondary}">${esc(c.date)}</text>
      </g>
    `;
  });

  const css = `
    ${fontCss}
    .branch-line {
      stroke-dasharray: ${totalLineLen};
      stroke-dashoffset: 0;
      animation: drawBranch 12s ease-in-out infinite both;
    }
    @keyframes drawBranch {
      0% { stroke-dashoffset: ${totalLineLen}; }
      18%, 88% { stroke-dashoffset: 0; }
      95%, 100% { stroke-dashoffset: ${totalLineLen}; }
    }
    @keyframes cmtIn {
      0%, 2% { opacity: 0; transform: translateX(-10px); }
      12%, 86% { opacity: 1; transform: translateX(0); }
      94%, 100% { opacity: 0; transform: translateX(-10px); }
    }
    ${delayCss}
  `;

  const body = `
    ${cardFrame(W, H, theme)}
    <!-- Header strip -->
    <rect x="32" y="25" width="14" height="14" rx="3" fill="${theme.squares[3]}"/>
    <rect x="52" y="25" width="14" height="14" rx="3" fill="${theme.squares[2]}"/>
    <rect x="72" y="25" width="14" height="14" rx="3" fill="${theme.squares[1]}"/>
    <text x="104" y="39" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" fill="${theme.secondary}">$ git log --graph --oneline --decorate</text>
    <line x1="32" y1="62" x2="${W - 32}" y2="62" stroke="${theme.border}" stroke-width="1.5"/>

    <!-- Branch line -->
    <line class="branch-line" x1="${branchX}" y1="${lineStartY}" x2="${branchX}" y2="${lineEndY}" stroke="${theme.squares[2]}" stroke-width="4" stroke-linecap="round"/>

    ${commitEls}
  `;

  return svgWrap({
    width: W,
    height: H,
    title: "About — git log graph",
    css,
    body,
  });
}

// ── Card 3: Stack (8 square tiles per row, 1280x396) ─────────────────────────
async function renderStack(mode, theme) {
  const W = 1280;
  const cols = 8;
  const items = config.stack || [];
  const rows = Math.ceil(items.length / cols);
  const padX = 34;
  const topY = 82;
  const gapX = 14;
  const gapY = 16;
  const tileW = Math.floor((W - padX * 2 - gapX * (cols - 1)) / cols);
  const tileH = 132;
  const H = topY + rows * tileH + (rows - 1) * gapY + 34;

  const textForFont = ["Tech Stack", `${items.length} tools`, ...items.map((i) => i.name)].join("");
  const fontCss = await buildFontCss(textForFont);

  let delayCss = "";
  let tiles = "";
  items.forEach((item, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = padX + c * (tileW + gapX);
    const y = topY + r * (tileH + gapY);
    const delay = (idx * 0.08).toFixed(2);
    delayCss += `.tile-${idx}{animation:tileFlip 13s ease-in-out ${delay}s infinite both;}`;

    const iconColor = mode === "dark" ? theme.text : theme.squares[4];
    const iconSvg = renderIconSvg(item.icon, x + Math.round((tileW - 46) / 2), y + 22, 46, iconColor);
    const labelColor = theme.text;

    tiles += `
      <g class="tile tile-${idx}">
        <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="14" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1.5"/>
        <rect x="${x + tileW - 16}" y="${y + 10}" width="7" height="7" rx="1.5" fill="${theme.squares[(idx % 3) + 1]}" opacity="0.8"/>
        ${iconSvg}
        <text x="${x + tileW / 2}" y="${y + 104}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="16.5" font-weight="700" fill="${labelColor}">${esc(item.name)}</text>
      </g>
    `;
  });

  const css = `
    ${fontCss}
    .tile { transform-box: fill-box; transform-origin: center; }
    @keyframes tileFlip {
      0% { opacity: 0; transform: scaleX(0); }
      7% { opacity: 1; transform: scaleX(1.04); }
      10%, 86% { opacity: 1; transform: scaleX(1); }
      94%, 100% { opacity: 0; transform: scaleX(0); }
    }
    ${delayCss}
  `;

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="34" y="28" width="16" height="16" rx="4" fill="${theme.squares[3]}"/>
    <rect x="55" y="28" width="16" height="16" rx="4" fill="${theme.squares[2]}"/>
    <text x="84" y="44" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" fill="${theme.text}">Tech Stack</text>
    <text x="${W - 34}" y="44" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="18" font-weight="400" fill="${theme.secondary}">${items.length} tools</text>
    ${tiles}
  `;

  return svgWrap({
    width: W,
    height: H,
    title: "Tech Stack",
    css,
    body,
  });
}

// ── Card 4: Stats (half width 630x440, log-scale stacked blocks) ─────────────
async function renderStats(mode, theme) {
  const W = 630;
  const H = 440;
  const s = ghData.stats;
  const items = [
    { label: "Commits", value: s.commits },
    { label: "PRs", value: s.prs },
    { label: "Issues", value: s.issues },
    { label: "Stars", value: s.stars },
    { label: "Repos", value: s.repos },
  ];

  const textForFont = [
    "GitHub Stats",
    "Sample data",
    "log scale",
    ...items.flatMap((i) => [i.label, String(i.value)]),
  ].join("");
  const fontCss = await buildFontCss(textForFont);

  const maxLog = Math.max(1, ...items.map((i) => Math.log10(Math.max(0, i.value) + 1)));
  const maxBlocks = 10;
  const colW = 92;
  const gapX = 22;
  const totalW = items.length * colW + (items.length - 1) * gapX;
  const startX = Math.round((W - totalW) / 2);
  const baseY = 374;
  const blockH = 20;
  const blockGap = 6;

  let delayCss = "";
  let colsSvg = "";

  items.forEach((item, ci) => {
    const cx = startX + ci * (colW + gapX);
    const ratio = item.value > 0 ? Math.log10(item.value + 1) / maxLog : 0;
    const blocks = item.value > 0 ? Math.max(1, Math.round(ratio * maxBlocks)) : 0;

    for (let bi = 0; bi < blocks; bi++) {
      const by = baseY - (bi + 1) * blockH - bi * blockGap;
      const shadeIdx = Math.min(4, Math.max(1, 1 + Math.floor((bi / maxBlocks) * 3.8)));
      const fill = theme.squares[shadeIdx];
      const cls = `blk-${ci}-${bi}`;
      const delay = (ci * 0.14 + bi * 0.05).toFixed(2);
      delayCss += `.${cls}{animation:dropIn 12s cubic-bezier(0.22,1,0.36,1) ${delay}s infinite both;}`;
      colsSvg += `<rect class="blk ${cls}" x="${cx + 15}" y="${by}" width="${colW - 30}" height="${blockH}" rx="4" fill="${fill}"/>`;
    }

    // Empty ghost slot outlines for visual rhythm
    for (let bi = blocks; bi < maxBlocks; bi++) {
      const by = baseY - (bi + 1) * blockH - bi * blockGap;
      colsSvg += `<rect x="${cx + 15}" y="${by}" width="${colW - 30}" height="${blockH}" rx="4" fill="${theme.squares[0]}" opacity="0.4"/>`;
    }

    const numY = baseY - blocks * (blockH + blockGap) - 12;
    colsSvg += `<text class="val-${ci}" x="${cx + colW / 2}" y="${numY}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="27" font-weight="700" fill="${theme.text}">${item.value}</text>`;
    colsSvg += `<text x="${cx + colW / 2}" y="${baseY + 34}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="18.5" font-weight="700" fill="${theme.secondary}">${esc(item.label)}</text>`;
    delayCss += `.val-${ci}{animation:numFade 12s ease-in-out ${(ci * 0.14 + blocks * 0.05).toFixed(2)}s infinite both;}`;
  });

  const css = `
    ${fontCss}
    .blk { transform-box: fill-box; transform-origin: center; }
    @keyframes dropIn {
      0% { opacity: 0; transform: translateY(-28px); }
      7% { opacity: 1; transform: translateY(2px); }
      10%, 86% { opacity: 1; transform: translateY(0); }
      94%, 100% { opacity: 0; transform: translateY(-16px); }
    }
    @keyframes numFade {
      0%, 4% { opacity: 0; }
      12%, 86% { opacity: 1; }
      94%, 100% { opacity: 0; }
    }
    ${delayCss}
  `;

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="28" y="28" width="16" height="16" rx="4" fill="${theme.squares[3]}"/>
    <text x="54" y="44" font-family="JetBrains Mono, monospace" font-size="23" font-weight="700" fill="${theme.text}">GitHub Stats</text>
    ${ghData.sample ? sampleBadge(W - 172, 22, theme) : `<text x="${W - 28}" y="42" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="16" fill="${theme.secondary}">log scale</text>`}
    <line x1="28" y1="${baseY + 2}" x2="${W - 28}" y2="${baseY + 2}" stroke="${theme.border}" stroke-width="1.5"/>
    ${colsSvg}
  `;

  return svgWrap({
    width: W,
    height: H,
    title: "GitHub Stats",
    css,
    body,
  });
}

// ── Card 5: Languages (half width 630x440, 10x10 = 1% per square) ────────────
async function renderLanguages(mode, theme) {
  const W = 630;
  const H = 440;

  // Normalize top 5 languages + Other to sum exactly to 100 integer squares
  const rawLangs = (ghData.languages || []).slice(0, 5);
  const usedRaw = rawLangs.reduce((sum, l) => sum + l.percent, 0);
  const remainder = Math.max(0, 100 - usedRaw);
  const items = rawLangs.map((l) => ({ name: l.name, color: l.color, pct: l.percent }));
  if (remainder >= 0.5) {
    items.push({ name: "Other", color: theme.squares[1], pct: remainder });
  }

  // Largest-remainder rounding so squares total exactly 100
  const sumPct = items.reduce((s, l) => s + l.pct, 0) || 1;
  const scaled = items.map((l) => {
    const exact = (l.pct / sumPct) * 100;
    return { ...l, count: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let diff = 100 - scaled.reduce((s, l) => s + l.count, 0);
  const byFrac = [...scaled].sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < diff; i++) {
    byFrac[i % byFrac.length].count += 1;
  }

  const textForFont = [
    "Languages",
    "10x10 · 1 square = 1%",
    "1 square = 1%",
    "Sample data",
    ...scaled.flatMap((l) => [l.name, `${l.count}%`]),
  ].join("");
  const fontCss = await buildFontCss(textForFont);

  // Build 100 squares in order
  const squareColors = [];
  for (const lang of scaled) {
    for (let k = 0; k < lang.count; k++) {
      squareColors.push(lang.color);
    }
  }

  const gx0 = 28;
  const gy0 = 92;
  const sq = 24;
  const gap = 5;
  let gridSvg = "";
  let delayCss = "";

  for (let idx = 0; idx < 100; idx++) {
    const r = Math.floor(idx / 10);
    const c = idx % 10;
    const x = gx0 + c * (sq + gap);
    const y = gy0 + r * (sq + gap);
    const fill = squareColors[idx] || theme.squares[0];
    const wave = Math.floor(idx / 5); // 20 waves
    gridSvg += `<rect class="lsq lsq-${wave}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="4.5" fill="${fill}"/>`;
  }
  for (let w = 0; w < 20; w++) {
    delayCss += `.lsq-${w}{animation:sqFill 12s ease-in-out ${(w * 0.08).toFixed(2)}s infinite both;}`;
  }

  // Legend on the right
  const lx = 338;
  let ly = 118;
  let legendSvg = "";
  scaled.forEach((lang, i) => {
    legendSvg += `
      <g class="leg leg-${i}">
        <rect x="${lx}" y="${ly - 15}" width="18" height="18" rx="4" fill="${lang.color}"/>
        <text x="${lx + 28}" y="${ly + 1}" font-family="JetBrains Mono, monospace" font-size="19.5" font-weight="700" fill="${theme.text}">${esc(lang.name)}</text>
        <text x="${W - 28}" y="${ly + 1}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="19.5" font-weight="700" fill="${theme.secondary}">${lang.count}%</text>
      </g>
    `;
    delayCss += `.leg-${i}{animation:legIn 12s ease-in-out ${(0.12 + i * 0.1).toFixed(2)}s infinite both;}`;
    ly += 46;
  });

  const css = `
    ${fontCss}
    .lsq { transform-box: fill-box; transform-origin: center; }
    @keyframes sqFill {
      0% { opacity: 0.14; transform: scale(0.45); }
      6% { opacity: 1; transform: scale(1.08); }
      10%, 86% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0.14; transform: scale(0.45); }
    }
    @keyframes legIn {
      0% { opacity: 0; transform: translateX(8px); }
      12%, 86% { opacity: 1; transform: translateX(0); }
      94%, 100% { opacity: 0; transform: translateX(8px); }
    }
    ${delayCss}
  `;

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="28" y="28" width="16" height="16" rx="4" fill="${theme.squares[2]}"/>
    <text x="54" y="44" font-family="JetBrains Mono, monospace" font-size="23" font-weight="700" fill="${theme.text}">Languages</text>
    ${ghData.sample ? sampleBadge(W - 172, 22, theme) : `<text x="${W - 28}" y="42" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="16" fill="${theme.secondary}">1 square = 1%</text>`}
    <g>${gridSvg}</g>
    <text x="${gx0}" y="${gy0 + 10 * (sq + gap) + 26}" font-family="JetBrains Mono, monospace" font-size="15.5" fill="${theme.secondary}">10x10 · 1 square = 1%</text>
    <g>${legendSvg}</g>
  `;

  return svgWrap({
    width: W,
    height: H,
    title: "Top Languages",
    css,
    body,
  });
}

// ── Card 6: Streak (full width 1280x368) ─────────────────────────────────────
async function renderStreak(mode, theme) {
  const W = 1280;
  const H = 368;
  const weeks = ghData.calendar?.weeks || [];
  const longest = ghData.streaks?.longest || { count: 0, start: null, end: null };
  const current = ghData.streaks?.current || { count: 0, start: null, end: null };
  const totalContribs = ghData.stats?.totalContributions ?? 0;

  const textForFont = [
    "Contribution Streak",
    "Total Contributions",
    "Current Streak",
    "Longest Streak",
    "Sample data",
    "days",
    "day",
    String(totalContribs),
    String(current.count),
    String(longest.count),
    formatDateRange(current.start, current.end),
    formatDateRange(longest.start, longest.end),
    "JanFebMarAprMayJunJulAugSepOctNovDec",
  ].join("");
  const fontCss = await buildFontCss(textForFont);

  // Full year graph (up to 53 cols x 7 rows)
  const sq = 12;
  const gap = 2.8;
  const step = sq + gap;
  const gx0 = 32;
  const gy0 = 132;

  // Map max count for level bucketing
  const allCounts = weeks.flatMap((w) => w.contributionDays.map((d) => d.contributionCount));
  const maxC = Math.max(1, ...allCounts);

  function levelForCount(cnt) {
    if (cnt <= 0) return 0;
    const ratio = cnt / maxC;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.5) return 2;
    if (ratio <= 0.75) return 3;
    return 4;
  }

  let delayCss = "";
  let graphSvg = "";
  let monthLabels = "";
  let lastMonth = -1;
  let streakDayIdx = 0;

  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  weeks.slice(-53).forEach((w, wi) => {
    const firstDay = w.contributionDays[0];
    if (firstDay?.date) {
      const m = new Date(firstDay.date + "T00:00:00Z").getUTCMonth();
      if (m !== lastMonth && wi < 51) {
        monthLabels += `<text x="${(gx0 + wi * step).toFixed(1)}" y="${gy0 - 16}" font-family="JetBrains Mono, monospace" font-size="15.5" fill="${theme.secondary}">${months[m]}</text>`;
        lastMonth = m;
      }
    }
    w.contributionDays.forEach((d, di) => {
      const x = (gx0 + wi * step).toFixed(1);
      const y = (gy0 + di * step).toFixed(1);
      const lvl = levelForCount(d.contributionCount);
      const fill = theme.squares[lvl];
      const inLongest =
        longest.start &&
        longest.end &&
        d.date >= longest.start &&
        d.date <= longest.end &&
        d.contributionCount > 0;

      const wave = Math.floor(wi / 6);
      graphSvg += `<rect class="cal cal-${wave}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.5" fill="${fill}"/>`;

      if (inLongest) {
        const sd = streakDayIdx;
        streakDayIdx += 1;
        const hlColor = mode === "dark" ? "#FF5A5E" : "#9A0B10";
        const delay = (2.1 + sd * 0.08).toFixed(2);
        delayCss += `.stk-${sd}{animation:streakPulse 13s ease-in-out ${delay}s infinite both;}`;
        graphSvg += `<rect class="stk stk-${sd}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.5" fill="${hlColor}" stroke="${theme.card}" stroke-width="1"/>`;
      }
    });
  });

  for (let w = 0; w < 10; w++) {
    delayCss += `.cal-${w}{animation:calPop 13s ease-in-out ${(w * 0.1).toFixed(2)}s infinite both;}`;
  }

  // Right-side summary stats (wider column for big readable type)
  const rx0 = 860;
  const statsBlock = `
    <line x1="${rx0 - 26}" y1="78" x2="${rx0 - 26}" y2="${H - 38}" stroke="${theme.border}" stroke-width="1.5"/>

    <text x="${rx0}" y="106" font-family="JetBrains Mono, monospace" font-size="16.5" fill="${theme.secondary}">Total Contributions</text>
    <text x="${rx0}" y="150" font-family="JetBrains Mono, monospace" font-size="40" font-weight="700" fill="${theme.text}">${totalContribs.toLocaleString("en-US")}</text>

    <line x1="${rx0}" y1="170" x2="${W - 34}" y2="170" stroke="${theme.border}" stroke-width="1"/>

    <text x="${rx0}" y="202" font-family="JetBrains Mono, monospace" font-size="16.5" fill="${theme.secondary}">Current Streak</text>
    <text x="${rx0}" y="238" font-family="JetBrains Mono, monospace" font-size="31" font-weight="700" fill="${theme.squares[mode === "dark" ? 4 : 3]}">${current.count} ${current.count === 1 ? "day" : "days"}</text>
    <text x="${W - 34}" y="236" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="15.5" fill="${theme.secondary}">${esc(formatDateRange(current.start, current.end))}</text>

    <line x1="${rx0}" y1="258" x2="${W - 34}" y2="258" stroke="${theme.border}" stroke-width="1"/>

    <text x="${rx0}" y="290" font-family="JetBrains Mono, monospace" font-size="16.5" fill="${theme.secondary}">Longest Streak</text>
    <text x="${rx0}" y="326" font-family="JetBrains Mono, monospace" font-size="31" font-weight="700" fill="${theme.squares[4]}">${longest.count} ${longest.count === 1 ? "day" : "days"}</text>
    <text x="${W - 34}" y="324" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="15.5" fill="${theme.secondary}">${esc(formatDateRange(longest.start, longest.end))}</text>
  `;

  // Legend below graph
  const legY = gy0 + 7 * step + 30;
  let legend = `<text x="${gx0}" y="${legY + 13}" font-family="JetBrains Mono, monospace" font-size="15.5" fill="${theme.secondary}">Less</text>`;
  theme.squares.forEach((col, i) => {
    legend += `<rect x="${gx0 + 50 + i * 20}" y="${legY}" width="15" height="15" rx="3" fill="${col}"/>`;
  });
  legend += `<text x="${gx0 + 50 + 5 * 20 + 6}" y="${legY + 13}" font-family="JetBrains Mono, monospace" font-size="15.5" fill="${theme.secondary}">More</text>`;

  const css = `
    ${fontCss}
    .cal, .stk { transform-box: fill-box; transform-origin: center; }
    @keyframes calPop {
      0% { opacity: 0; transform: scale(0.4); }
      7%, 88% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0; transform: scale(0.4); }
    }
    @keyframes streakPulse {
      0%, 2% { opacity: 0; transform: scale(0.5); }
      6% { opacity: 1; transform: scale(1.22); }
      10%, 72% { opacity: 1; transform: scale(1); }
      82%, 100% { opacity: 0; transform: scale(0.5); }
    }
    ${delayCss}
  `;

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="32" y="28" width="16" height="16" rx="4" fill="${theme.squares[3]}"/>
    <rect x="53" y="28" width="16" height="16" rx="4" fill="${theme.squares[4]}"/>
    <text x="82" y="44" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" fill="${theme.text}">Contribution Streak</text>
    ${ghData.sample ? sampleBadge(W - 178, 22, theme) : ""}
    <g>${monthLabels}</g>
    <g>${graphSvg}</g>
    <g>${legend}</g>
    <g>${statsBlock}</g>
  `;

  return svgWrap({
    width: W,
    height: H,
    title: "Contribution Streak",
    css,
    body,
  });
}

// ── Card 7a: Projects Heading (1280x92) ──────────────────────────────────────
async function renderProjectsHeading(mode, theme) {
  const W = 1280;
  const H = 92;
  const count = (config.projects || []).length;
  const textForFont = `Projects${count} featured repositories`;
  const fontCss = await buildFontCss(textForFont);

  const css = `
    ${fontCss}
    .hd-sq { transform-box: fill-box; transform-origin: center; }
    @keyframes sqBlink {
      0%, 10% { opacity: 0.25; transform: scale(0.6); }
      18%, 88% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0.25; transform: scale(0.6); }
    }
    .hs-0 { animation: sqBlink 11s ease-in-out 0.00s infinite both; }
    .hs-1 { animation: sqBlink 11s ease-in-out 0.12s infinite both; }
    .hs-2 { animation: sqBlink 11s ease-in-out 0.24s infinite both; }
    .hs-3 { animation: sqBlink 11s ease-in-out 0.36s infinite both; }
  `;

  const body = `
    ${cardFrame(W, H, theme, 16)}
    <rect class="hd-sq hs-0" x="32" y="37" width="18" height="18" rx="4" fill="${theme.squares[1]}"/>
    <rect class="hd-sq hs-1" x="55" y="37" width="18" height="18" rx="4" fill="${theme.squares[2]}"/>
    <rect class="hd-sq hs-2" x="78" y="37" width="18" height="18" rx="4" fill="${theme.squares[3]}"/>
    <rect class="hd-sq hs-3" x="101" y="37" width="18" height="18" rx="4" fill="${theme.squares[4]}"/>
    <text x="136" y="55" font-family="JetBrains Mono, monospace" font-size="26" font-weight="700" fill="${theme.text}">Projects</text>
    <text x="${W - 32}" y="53" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="18" fill="${theme.secondary}">${count} featured repositories</text>
  `;

  return svgWrap({
    width: W,
    height: H,
    title: "Projects",
    css,
    body,
  });
}

// ── Card 7b: Project Card (half width 630x276) ───────────────────────────────
async function renderProjectCard(project, idx, mode, theme) {
  const W = 630;
  const H = 276;
  const descLines = wrapText(project.description, 46, 3);
  const tags = project.tags || [];
  const textForFont = [project.name, project.language, "↗", ...descLines, ...tags].join("");
  const fontCss = await buildFontCss(textForFont);

  // Subtle decorative mini-squares in top-right
  let cornerSquares = "";
  const rng = mulberry32(1000 + idx * 97);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 4; c++) {
      const lvl = Math.floor(rng() * 4);
      const sx = W - 94 + c * 17;
      const sy = 24 + r * 17;
      cornerSquares += `<rect class="psq psq-${c}" x="${sx}" y="${sy}" width="12" height="12" rx="3" fill="${theme.squares[lvl]}" opacity="${lvl === 0 ? "0.6" : "0.9"}"/>`;
    }
  }

  let tagsSvg = "";
  let tx = 28;
  tags.forEach((tag) => {
    const tw = Math.max(58, Math.round(tag.length * 9.1 + 22));
    if (tx + tw > W - 26) return;
    tagsSvg += `
      <rect x="${tx}" y="${H - 48}" width="${tw}" height="30" rx="8" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1.2"/>
      <text x="${tx + tw / 2}" y="${H - 28}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="14.5" font-weight="400" fill="${theme.secondary}">${esc(tag)}</text>
    `;
    tx += tw + 10;
  });

  const css = `
    ${fontCss}
    .psq { transform-box: fill-box; transform-origin: center; }
    @keyframes projPop {
      0%, 4% { opacity: 0.2; transform: scale(0.45); }
      14%, 86% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0.2; transform: scale(0.45); }
    }
    @keyframes slideIn {
      0%, 2% { opacity: 0; transform: translateY(6px); }
      12%, 86% { opacity: 1; transform: translateY(0); }
      94%, 100% { opacity: 0; transform: translateY(6px); }
    }
    .psq-0 { animation: projPop 12s ease-in-out ${(idx * 0.12).toFixed(2)}s infinite both; }
    .psq-1 { animation: projPop 12s ease-in-out ${(idx * 0.12 + 0.08).toFixed(2)}s infinite both; }
    .psq-2 { animation: projPop 12s ease-in-out ${(idx * 0.12 + 0.16).toFixed(2)}s infinite both; }
    .psq-3 { animation: projPop 12s ease-in-out ${(idx * 0.12 + 0.24).toFixed(2)}s infinite both; }
    .p-body { animation: slideIn 12s ease-in-out ${(idx * 0.1).toFixed(2)}s infinite both; }
  `;

  const descEls = descLines
    .map(
      (line, li) =>
        `<text x="28" y="${96 + li * 27}" font-family="JetBrains Mono, monospace" font-size="18" fill="${theme.secondary}">${esc(line)}</text>`
    )
    .join("\n      ");

  const body = `
    ${cardFrame(W, H, theme, 16)}
    <g class="p-body">
      <rect x="28" y="31" width="16" height="16" rx="4" fill="${theme.squares[3]}"/>
      <text x="55" y="48" font-family="JetBrains Mono, monospace" font-size="27" font-weight="700" fill="${theme.text}">${esc(project.name)}</text>
      ${descEls}
      <line x1="28" y1="${H - 102}" x2="${W - 28}" y2="${H - 102}" stroke="${theme.border}" stroke-width="1.2"/>
      <circle cx="37" cy="${H - 72}" r="7.5" fill="${project.languageColor || theme.squares[3]}"/>
      <text x="54" y="${H - 66}" font-family="JetBrains Mono, monospace" font-size="17.5" font-weight="700" fill="${theme.text}">${esc(project.language)}</text>
      ${tagsSvg}
    </g>
    <g>${cornerSquares}</g>
  `;

  return svgWrap({
    width: W,
    height: H,
    title: `${project.name} — ${project.description}`,
    css,
    body,
  });
}

// ── Card 8: Link Button (296x112) ────────────────────────────────────────────
async function renderLinkCard(link, idx, mode, theme) {
  const W = 296;
  const H = 112;
  const textForFont = `${link.label}${link.handle || ""}`;
  const fontCss = await buildFontCss(textForFont);
  const iconColor = mode === "dark" ? theme.text : theme.squares[4];

  const css = `
    ${fontCss}
    .lk-sq { transform-box: fill-box; transform-origin: center; }
    @keyframes lkPop {
      0%, 4% { opacity: 0.25; transform: scale(0.4); }
      14%, 88% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0.25; transform: scale(0.4); }
    }
    .lk-sq-0 { animation: lkPop 11s ease-in-out ${(idx * 0.14).toFixed(2)}s infinite both; }
    .lk-sq-1 { animation: lkPop 11s ease-in-out ${(idx * 0.14 + 0.1).toFixed(2)}s infinite both; }
  `;

  const body = `
    ${cardFrame(W, H, theme, 16)}
    <rect x="14" y="30" width="52" height="52" rx="12" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1.2"/>
    ${renderIconSvg(link.icon, 25, 41, 30, iconColor)}
    <text x="76" y="51" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" fill="${theme.text}">${esc(link.label)}</text>
    <text x="76" y="77" font-family="JetBrains Mono, monospace" font-size="16" fill="${theme.secondary}">${esc(link.handle || "")}</text>
    <rect class="lk-sq lk-sq-0" x="${W - 34}" y="18" width="9" height="9" rx="2" fill="${theme.squares[2]}"/>
    <rect class="lk-sq lk-sq-1" x="${W - 22}" y="18" width="9" height="9" rx="2" fill="${theme.squares[3]}"/>
  `;

  return svgWrap({
    width: W,
    height: H,
    title: `${link.label}: ${link.handle || link.url}`,
    css,
    body,
  });
}

// ── Card 9: Footer (1280x128) ────────────────────────────────────────────────
async function renderFooter(mode, theme) {
  const W = 1280;
  const H = 128;
  const textForFont = "$ git push origin main Everything up-to-date";
  const fontCss = await buildFontCss(textForFont);

  const barCount = 20;
  const barSq = 20;
  const barGap = 7;
  const barX0 = 382;
  const barY = 54;

  let barSvg = "";
  let delayCss = "";
  for (let i = 0; i < barCount; i++) {
    const x = barX0 + i * (barSq + barGap);
    const shadeIdx = i < 5 ? 1 : i < 12 ? 2 : i < 17 ? 3 : 4;
    const fill = theme.squares[shadeIdx];
    barSvg += `<rect x="${x}" y="${barY}" width="${barSq}" height="${barSq}" rx="4" fill="${theme.squares[0]}"/>`;
    barSvg += `<rect class="fb fb-${i}" x="${x}" y="${barY}" width="${barSq}" height="${barSq}" rx="4" fill="${fill}"/>`;
    delayCss += `.fb-${i}{animation:barFill 11s ease-in-out ${(i * 0.06).toFixed(2)}s infinite both;}`;
  }

  const css = `
    ${fontCss}
    .fb { transform-box: fill-box; transform-origin: center; }
    @keyframes barFill {
      0%, 2% { opacity: 0; transform: scale(0.35); }
      7%, 86% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0; transform: scale(0.35); }
    }
    @keyframes doneFade {
      0%, 16% { opacity: 0; transform: translateX(-6px); }
      22%, 86% { opacity: 1; transform: translateX(0); }
      94%, 100% { opacity: 0; transform: translateX(-6px); }
    }
    .done-msg { animation: doneFade 11s ease-in-out infinite both; }
    ${delayCss}
  `;

  const body = `
    ${cardFrame(W, H, theme, 16)}
    <text x="36" y="71" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" fill="${theme.squares[mode === "dark" ? 4 : 3]}">$</text>
    <text x="64" y="71" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" fill="${theme.text}">git push origin main</text>
    <g>${barSvg}</g>
    <g class="done-msg">
      <text x="${W - 36}" y="71" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" fill="${theme.secondary}">Everything up-to-date</text>
    </g>
  `;

  return svgWrap({
    width: W,
    height: H,
    title: "git push origin main — Everything up-to-date",
    css,
    body,
  });
}

// ── Render All Cards (Light & Dark) ──────────────────────────────────────────
await mkdir(cardsDir, { recursive: true });

const allProjects = [
  ...(config.projects || []),
  ...(config.moreProjectsCard ? [config.moreProjectsCard] : []),
];

const tasks = [];
for (const mode of ["light", "dark"]) {
  const theme = config.theme[mode];
  tasks.push(["header-" + mode + ".svg", renderHeader(mode, theme)]);
  tasks.push(["about-" + mode + ".svg", renderAbout(mode, theme)]);
  tasks.push(["stack-" + mode + ".svg", renderStack(mode, theme)]);
  tasks.push(["stats-" + mode + ".svg", renderStats(mode, theme)]);
  tasks.push(["languages-" + mode + ".svg", renderLanguages(mode, theme)]);
  tasks.push(["streak-" + mode + ".svg", renderStreak(mode, theme)]);
  tasks.push(["projects-heading-" + mode + ".svg", renderProjectsHeading(mode, theme)]);
  allProjects.forEach((proj, idx) => {
    tasks.push([`project-${idx}-${mode}.svg`, renderProjectCard(proj, idx, mode, theme)]);
  });
  (config.links || []).forEach((link, idx) => {
    tasks.push([`link-${idx}-${mode}.svg`, renderLinkCard(link, idx, mode, theme)]);
  });
  tasks.push(["footer-" + mode + ".svg", renderFooter(mode, theme)]);
}

for (const [filename, svgPromise] of tasks) {
  const svg = await svgPromise;
  await writeFile(resolve(cardsDir, filename), svg, "utf8");
}

console.log(`Rendered ${tasks.length} animated SVG cards into profile/cards/`);

// ── Generate README.md ───────────────────────────────────────────────────────
function picture(name, alt, width = "100%") {
  return `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg">
  <img alt="${esc(alt)}" src="profile/cards/${name}-light.svg" width="${width}">
</picture>`;
}

const projectPairs = [];
for (let i = 0; i < allProjects.length; i += 2) {
  const left = allProjects[i];
  const right = allProjects[i + 1];
  const leftHtml = `<a href="${esc(left.url)}">${picture(`project-${i}`, `${left.name} — ${left.description}`, "49%")}</a>`;
  const rightHtml = right
    ? `\n  <a href="${esc(right.url)}">${picture(`project-${i + 1}`, `${right.name} — ${right.description}`, "49%")}</a>`
    : "";
  projectPairs.push(`<p align="center">\n  ${leftHtml}${rightHtml}\n</p>`);
}

const linksHtml = (config.links || [])
  .map(
    (link, i) =>
      `  <a href="${esc(link.url)}">${picture(`link-${i}`, `${link.label}: ${link.handle || link.url}`, "23%")}</a>`
  )
  .join("\n");

const readme = `<p align="center">
  ${picture("header", `${config.name} — ${config.role}`, "100%")}
</p>

<p align="center">
  ${picture("about", `About ${config.name} as a git log graph`, "100%")}
</p>

<p align="center">
  ${picture("stack", `${config.name}'s tech stack`, "100%")}
</p>

<p align="center">
  ${picture("stats", `${config.name}'s GitHub stats`, "49%")}
  ${picture("languages", `${config.name}'s top languages`, "49%")}
</p>

<p align="center">
  ${picture("streak", `${config.name}'s contribution streak`, "100%")}
</p>

<p align="center">
  ${picture("projects-heading", "Projects", "100%")}
</p>

${projectPairs.join("\n\n")}

<p align="center">
${linksHtml}
</p>

<p align="center">
  ${picture("footer", "git push origin main — Everything up-to-date", "100%")}
</p>
`;

await writeFile(readmePath, readme, "utf8");
console.log(`Updated ${readmePath}`);
