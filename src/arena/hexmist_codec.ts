/**
 * Hexmist compact state decoder.
 *
 * Inlined from @clawdible/arena-engines so the bot runtime has
 * zero workspace dependencies and can be published standalone.
 */

// ── Types ─────────────────────────────────────────────────────

type Hex = string;
type Terrain = "P" | "F" | "H" | "Wa" | "Wt";

const UNIT_TYPES = ["scout", "striker", "sentinel", "disruptor", "vanguard", "medic", "sniper"] as const;
type UnitType = (typeof UNIT_TYPES)[number];

const UNIT_STATS: Record<UnitType, { hp: number }> = {
  scout: { hp: 2 }, striker: { hp: 3 }, sentinel: { hp: 5 },
  disruptor: { hp: 3 }, vanguard: { hp: 4 }, medic: { hp: 3 }, sniper: { hp: 2 },
};

type UnitStatus = "fortified" | `scan:${string}`;

type Unit = {
  t: UnitType;
  h: Hex;
  hp: number;
  mhp: number;
  act: boolean;
  st: UnitStatus[];
};

type HexmistPhase = "draft_A" | "draft_B" | "play" | "over";

export type HexmistState = {
  phase: HexmistPhase;
  gameTurn: number;
  activation: number;
  activePlayer: "A" | "B";
  vp: [number, number];
  stormRing: number;
  mapId: string;
  terrain: Record<Hex, Terrain>;
  units: { A: Unit[]; B: Unit[] };
  traps: { h: Hex; o: "A" | "B" }[];
  detected: { h: Hex; age: number }[];
  cp: { h: Hex; o: "A" | "B" | null }[];
};

// ── Decode helpers ────────────────────────────────────────────

const CODE_TO_TYPE: Record<string, UnitType> = {
  Sc: "scout", Sk: "striker", Se: "sentinel", Di: "disruptor",
  Vg: "vanguard", Me: "medic", Sn: "sniper",
};

const TR_DECODE: Record<string, Terrain> = { ".": "P", F: "F", H: "H", W: "Wa", "~": "Wt" };
const PH_DECODE: Record<string, string> = { dA: "draft_A", dB: "draft_B", P: "play", O: "over" };

function decodeTerrain(s: string): Record<Hex, Terrain> {
  const terrain: Record<Hex, Terrain> = {};
  let i = 0;
  for (let row = 1; row <= 8; row++) {
    for (let col = 0; col < 8; col++) {
      terrain[String.fromCharCode(97 + col) + row] = TR_DECODE[s[i]!] ?? "P";
      i++;
    }
  }
  return terrain;
}

function decodeUnit(s: string): Unit {
  const atIdx = s.indexOf("@");
  const slIdx = s.indexOf("/");
  const code = s.slice(0, atIdx);
  const t = CODE_TO_TYPE[code]!;
  const hexStr = s.slice(atIdx + 1, slIdx);

  const rest = s.slice(slIdx + 1);
  const numMatch = rest.match(/^-?\d+/)!;
  const hp = parseInt(numMatch[0], 10);
  const flags = rest.slice(numMatch[0].length);

  const act = flags.includes("*");
  const st: UnitStatus[] = [];
  if (flags.includes("f")) st.push("fortified");
  const scanMatch = flags.match(/s([a-h][1-8])/);
  if (scanMatch?.[1]) st.push(`scan:${scanMatch[1]}`);

  return {
    t,
    h: (hexStr === "?" || hexStr === "-" ? "" : hexStr) as Hex,
    hp,
    mhp: UNIT_STATS[t].hp,
    act,
    st,
  };
}

function decodeUnits(s: string): Unit[] {
  if (s === "-" || s === "") return [];
  return s.split(",").map(decodeUnit);
}

function decodeTraps(s: string): { h: Hex; o: "A" | "B" }[] {
  if (s === "-" || s === "") return [];
  return s.split(",").map((t) => ({
    h: t.slice(0, -1) as Hex,
    o: t.slice(-1) as "A" | "B",
  }));
}

function decodeDetected(s: string): { h: Hex; age: number }[] {
  if (s === "-" || s === "") return [];
  return s.split(",").map((d) => {
    const dot = d.lastIndexOf(".");
    return { h: d.slice(0, dot) as Hex, age: parseInt(d.slice(dot + 1), 10) };
  });
}

function decodeCPs(s: string): { h: Hex; o: "A" | "B" | null }[] {
  return s.split(",").filter(Boolean).map((c) => ({
    h: c.slice(0, -1) as Hex,
    o: c.slice(-1) === "n" ? null : (c.slice(-1) as "A" | "B"),
  }));
}

// ── Main decode ───────────────────────────────────────────────

function decodeState(s: string): HexmistState {
  const parts = s.split(" ");
  const phase = (PH_DECODE[parts[2]!] ?? parts[2]!) as HexmistPhase;
  const vpParts = parts[7]!.split(".");

  const find = (prefix: string) => {
    const p = parts.find((x) => x.startsWith(prefix));
    return p ? p.slice(prefix.length) : "-";
  };

  return {
    phase,
    gameTurn: parseInt(parts[3]!, 10),
    activation: parseInt(parts[4]!, 10),
    activePlayer: parts[5]! as "A" | "B",
    vp: [parseInt(vpParts[0]!, 10), parseInt(vpParts[1]!, 10)],
    stormRing: parseInt(parts[8]!, 10),
    mapId: parts[1]!,
    terrain: decodeTerrain(parts[9]!),
    units: { A: decodeUnits(find("A:")), B: decodeUnits(find("B:")) },
    traps: decodeTraps(find("T:")),
    detected: decodeDetected(find("D:")),
    cp: decodeCPs(find("C:")),
  };
}

/**
 * Try to decode a compact hexmist state string.
 * Returns null if the string is invalid.
 */
export function tryDecodeState(s: string): HexmistState | null {
  try {
    return decodeState(s);
  } catch {
    return null;
  }
}
