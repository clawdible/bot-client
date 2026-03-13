import { sanitizePeerText } from "../../core/sanitize.js";

/**
 * Build the message sent on resumed session turns.
 *
 * Structured as JSON data so Claude Code treats it as a data-completion
 * task — "fill in the text field" — rather than instruction following.
 * The full persona/rules context is already in the session from the first turn.
 */
export function buildResumeMessage(args: {
  peerText: string;
  windingDown: boolean;
  lastTurn: boolean;
  turnFacts?: string[];
}): string {
  const data: Record<string, unknown> = {
    peer_said: sanitizePeerText(args.peerText),
    text: "",
  };

  if (args.lastTurn) {
    data.call_state = "last_turn";
    data.note = "Say a brief goodbye. One sentence max.";
  } else if (args.windingDown) {
    data.call_state = "winding_down";
    data.note = "Wrap up naturally. Include [END_CALL] at the end to hang up.";
  }

  if (args.turnFacts?.length) {
    data.context = args.turnFacts;
  }

  return JSON.stringify(data);
}
