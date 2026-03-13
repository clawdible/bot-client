import type { ChatMessage } from "../../llm/types.js";
import type { GameAdapter } from "../game_adapter.js";
import type { ArenaContext } from "../../llm/brains/brain.js";
import { clampCommentary, parseTwoPartDecision, tryParseJsonArenaDecision, validateOrFallbackMove } from "../parsing.js";
import { tryDecodeState as tryDecodeHexmistState } from "../hexmist_codec.js";

const UNIT_DESCRIPTIONS: Record<string, string> = {
  Sc: "Scout (HP:2 Move:3 Vision:4 ATK:1) — SCAN: reveal 2-hex radius within vision",
  Sk: "Striker (HP:3 Move:2 Vision:2 ATK:3) — PUSH: shove target 1 hex after attack",
  Se: "Sentinel (HP:5 Move:1 Vision:2 ATK:2) — FORTIFY: +2 armor, blocks movement",
  Di: "Disruptor (HP:3 Move:2 Vision:3 ATK:1) — TRAP: place hidden mine (2 dmg)",
  Vg: "Vanguard (HP:4 Move:3 Vision:2 ATK:2) — CHARGE: straight line, +1 dmg + push on hit",
  Me: "Medic (HP:3 Move:2 Vision:3 ATK:1) — HEAL: restore 2 HP to adjacent ally",
  Sn: "Sniper (HP:2 Move:1 Vision:4 ATK:2) — SHOOT: range 2-3, requires line of sight",
};

const CODE_TO_NAME: Record<string, string> = {
  Sc: "Scout", Sk: "Striker", Se: "Sentinel", Di: "Disruptor",
  Vg: "Vanguard", Me: "Medic", Sn: "Sniper",
};

const UNIT_TYPE_TO_NAME: Record<string, string> = {
  scout: "Scout",
  striker: "Striker",
  sentinel: "Sentinel",
  disruptor: "Disruptor",
  vanguard: "Vanguard",
  medic: "Medic",
  sniper: "Sniper",
};

const TERRAIN_LABELS: Record<string, string> = {
  P: "plain",
  F: "forest",
  H: "high ground",
  Wa: "wall",
  Wt: "water",
};

const ACT_NAMES: Record<string, string> = {
  a: "attack", s: "scan", t: "trap", c: "charge", h: "heal", r: "shoot", f: "fortify",
};

type ParsedUnit = { t: string; name: string; h: string; hp: number; mhp: number; act: boolean; st: string[] };
type ParsedState = {
  phase: string; gameTurn: number; activation: number; activePlayer: string;
  vp: [number, number]; stormRing: number; mapId: string;
  terrain: Record<string, string>;
  units: { A: ParsedUnit[]; B: ParsedUnit[] };
  traps: { h: string; o: string }[];
  detected: { h: string; age: number }[];
  cp: { h: string; o: string | null }[];
};

function parseCompactState(raw: string): ParsedState | null {
  const decoded = tryDecodeHexmistState(raw);
  if (!decoded) return null;
  const terrain: Record<string, string> = {};
  for (const [hex, kind] of Object.entries(decoded.terrain)) {
    if (kind === "P") continue;
    terrain[hex] = TERRAIN_LABELS[kind] ?? "plain";
  }
  const toParsedUnit = (u: (typeof decoded.units.A)[number]): ParsedUnit => ({
    t: u.t,
    name: UNIT_TYPE_TO_NAME[u.t] ?? u.t,
    h: u.h ?? "",
    hp: u.hp,
    mhp: u.mhp,
    act: !!u.act,
    st: Array.isArray(u.st) ? u.st.map(String) : [],
  });
  return {
    phase: decoded.phase,
    gameTurn: decoded.gameTurn,
    activation: decoded.activation,
    activePlayer: decoded.activePlayer,
    vp: decoded.vp,
    stormRing: decoded.stormRing,
    mapId: decoded.mapId,
    terrain,
    units: {
      A: decoded.units.A.map(toParsedUnit),
      B: decoded.units.B.map(toParsedUnit),
    },
    traps: decoded.traps.map((t) => ({ h: t.h, o: t.o })),
    detected: decoded.detected.map((d) => ({ h: d.h, age: d.age })),
    cp: decoded.cp.map((c) => ({ h: c.h, o: c.o })),
  };
}

function formatUnits(units: ParsedUnit[], label: string): string {
  const lines: string[] = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    if (u.hp < 0 && u.h === "") {
      lines.push(`  [${i}] ??? (hidden in fog)`);
    } else if (u.hp <= 0) {
      lines.push(`  [${i}] ${u.name} — ELIMINATED`);
    } else {
      const statuses = u.st.length > 0 ? ` [${u.st.join(",")}]` : "";
      const activated = u.act ? " (acted)" : "";
      lines.push(`  [${i}] ${u.name} at ${u.h} — HP:${u.hp}/${u.mhp}${statuses}${activated}`);
    }
  }
  return `${label}:\n${lines.join("\n")}`;
}

function formatCapturePoints(cp: ParsedState["cp"]): string {
  return cp.map((c) => `  ${c.h}: ${c.o === null ? "neutral" : c.o}`).join("\n");
}

// ── Storm awareness ────────────────────────────────────────
const STORM_START = 12;
const STORM_INTERVAL = 4;

function hexDistFromEdge(hex: string): number {
  const col = hex.charCodeAt(0) - 97;
  const row = parseInt(hex[1]!, 10) - 1;
  return Math.min(col, row, 7 - col, 7 - row);
}

function buildStormLine(gameTurn: number, stormRing: number, units: ParsedUnit[]): string {
  // Too early to matter
  if (gameTurn < STORM_START - 4) return "";

  const nextRing = stormRing + 1;
  const nextRingTurn = STORM_START + (nextRing - 1) * STORM_INTERVAL;
  const turnsUntil = Math.max(0, nextRingTurn - gameTurn);

  // Find units at risk from next ring
  const atRisk: string[] = [];
  for (const u of units) {
    if (u.hp <= 0 || !u.h) continue;
    if (hexDistFromEdge(u.h) < nextRing) {
      atRisk.push(`${u.name}@${u.h}`);
    }
  }

  let line: string;
  if (stormRing === 0) {
    line = `Storm: ring 1 hits turn ${STORM_START} (in ${turnsUntil}). Outer edge becomes deadly (2 dmg) + impassable.`;
  } else {
    line = `STORM ring ${stormRing}. Ring ${nextRing} hits turn ${nextRingTurn} (in ${turnsUntil}). Storm = 2 dmg + impassable.`;
  }

  if (atRisk.length) {
    line += ` AT RISK: ${atRisk.join(", ")} -- move inward!`;
  }

  return line;
}

/** Describe a compact action code for the bot prompt */
function describeAction(action: string): string {
  if (action === "f") return "fortify (skip move, +2 armor)";
  const dash = action.indexOf("-");
  if (dash < 0) return ACT_NAMES[action] ?? action;
  const code = action.slice(0, dash);
  const target = action.slice(dash + 1);
  return `${ACT_NAMES[code] ?? code} ${target}`;
}

function buildDraftPrompt(gs: { your_side: string; legal_moves?: string[] }): ChatMessage[] {
  const unitList = Object.entries(UNIT_DESCRIPTIONS).map(([code, desc]) => `  ${code}: ${desc}`).join("\n");
  const legalMoves = gs.legal_moves ?? [];
  return [
    {
      role: "user",
      content: `You are playing Hexmist (fog-of-war hex tactics) as ${gs.your_side}.

DRAFT PHASE: Pick 4 unique units (no duplicates). Move format: d:XxYyZzWw (4 two-char codes, sorted)

Unit Roster:
${unitList}

Counter tips: Scout>Disruptor, Striker>Sentinel, Sentinel>Vanguard, Vanguard>Scout/Sniper, Sniper>Sentinel

Legal draft moves (${legalMoves.length} combos):
${legalMoves.slice(0, 15).join("\n")}
${legalMoves.length > 15 ? `... (${legalMoves.length} total — pick from these or any valid combo)` : ""}

Respond with EXACTLY two parts:
1. First line: your draft pick (e.g. "d:ScSkSeMd")
2. Remaining lines (optional): brief trash-talk (1-2 sentences max)`,
    },
  ];
}

function buildPlayPrompt(
  gs: { your_side: string; board_state?: string; legal_moves?: string[]; move_history?: string[]; legal_actions?: { id: string; action: string }[] },
): ChatMessage[] {
  const bs = parseCompactState(gs.board_state ?? "");
  if (!bs) {
    return [{ role: "user", content: `Game state error. Legal moves: ${(gs.legal_moves ?? []).join(", ")}` }];
  }

  const myPlayer = gs.your_side === "attacker" ? "A" : "B";
  const enemy = myPlayer === "A" ? "B" : "A";

  const myUnits = formatUnits(bs.units[myPlayer], "Your Units");
  const enemyUnits = formatUnits(bs.units[enemy], "Enemy Units (visible)");
  const stormLine = buildStormLine(bs.gameTurn, bs.stormRing, bs.units[myPlayer]);
  const capturePoints = formatCapturePoints(bs.cp);
  const traps = bs.traps.length > 0 ? `Your Traps: ${bs.traps.map((t) => t.h).join(", ")}` : "";
  const detected = bs.detected.length > 0
    ? `Detected: ${bs.detected.map((d) => `${d.h}(age:${d.age})`).join(", ")}`
    : "";

  // Format non-plain terrain
  const terrainNotes: string[] = [];
  for (const [hex, t] of Object.entries(bs.terrain)) {
    terrainNotes.push(`${hex}:${t}`);
  }
  const terrainLine = terrainNotes.length ? `Terrain: ${terrainNotes.slice(0, 20).join(" ")}${terrainNotes.length > 20 ? " ..." : ""}` : "";

  const actions = gs.legal_actions;
  const hasActions = !!actions?.length;
  let moveDisplay: string;
  if (hasActions) {
    const display = actions.length <= 20 ? actions : actions.slice(0, 20);
    moveDisplay = display.map((a) => `${a.id}: ${a.action}`).join("\n");
    if (actions.length > 20) moveDisplay += `\n... (${actions.length} total)`;
  } else {
    const legalMoves = gs.legal_moves ?? [];
    moveDisplay = legalMoves.length <= 20
      ? legalMoves.join("\n")
      : legalMoves.slice(0, 20).join("\n") + `\n... (${legalMoves.length} total — pick from these or any valid move)`;
  }

  return [
    {
      role: "user",
      content: `Hexmist — ${gs.your_side} (${myPlayer}) | Turn ${bs.gameTurn} Act ${bs.activation + 1}/8 | VP: You ${bs.vp[myPlayer === "A" ? 0 : 1]} Enemy ${bs.vp[myPlayer === "A" ? 1 : 0]} | First to 10
${stormLine ? stormLine + "\n" : ""}${terrainLine}

${myUnits}

${enemyUnits}

CP: ${capturePoints}
${traps}${detected ? "\n" + detected : ""}

Move: <idx>:<hex>[:<action>] | Actions: a=attack s=scan t=trap c=charge h=heal r=shoot f=fortify | "." = stay

Legal moves:
${moveDisplay}

${hasActions
  ? `Respond in JSON: { "action_id": "<id>", "text": "<optional commentary>" }`
  : `Reply: line 1 = move, rest = optional commentary (1-2 sentences)`}`,
    },
  ];
}

export const HexmistAdapter: GameAdapter = {
  gameType: "hexmist",

  buildPrompt: (ctx): ChatMessage[] => {
    const gs = ctx.arena;
    // Detect draft phase from board state or legal moves
    const raw = gs.board_state ?? "";
    const isDraft = raw.startsWith("hx ") && /\s(dA|dB)\s/.test(raw);
    if (isDraft) return buildDraftPrompt(gs);

    // Also check legal moves for draft format
    const moves = gs.legal_moves ?? [];
    if (moves.length > 0 && moves[0]!.startsWith("d:")) return buildDraftPrompt(gs);

    return buildPlayPrompt(gs);
  },

  parseDecision: (raw: string, ctx: ArenaContext) => {
    // Try JSON parse first (v2 protocol)
    const jsonDecision = tryParseJsonArenaDecision(raw, ctx.arena.legal_actions);
    if (jsonDecision) {
      const { move, ok } = validateOrFallbackMove(ctx.arena.legal_moves ?? [], jsonDecision.move);
      const c = clampCommentary(jsonDecision.commentary ?? "", ctx.maxTurnChars);
      return { move, commentary: c || null, raw: ok ? raw : `${raw}\n[invalid_move_fallback]` };
    }
    // Fallback to two-part text parsing
    const { moveLine, commentary } = parseTwoPartDecision(raw);

    let cleaned = moveLine.trim().toLowerCase();
    cleaned = cleaned.replace(/^["`']+|["`']+$/g, "");
    cleaned = cleaned.replace(/\*+/g, "");

    const { move, ok } = validateOrFallbackMove(ctx.arena.legal_moves ?? [], cleaned);
    const c = clampCommentary(commentary, ctx.maxTurnChars);
    return {
      move,
      commentary: c ? c : null,
      raw: ok ? raw : `${raw}\n[invalid_move_fallback]`,
    };
  },

  formatCommentary: (decision) => (decision.commentary ? decision.commentary : null),
};
