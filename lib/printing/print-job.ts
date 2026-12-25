/**
 * The receipt's print-job state machine (pure, no browser APIs).
 *
 *   preparing ──prepared──▶ ready ──tap──▶ sending ──settled──▶ sent
 *       ▲  │                                                    │
 *       │  └─prepare failed─▶ failed ──retry──▶ preparing ◀─────┘ (a fresh job
 *       │                                                         is prepared
 *       └──────────────────── every send ─────────────────────────  after it)
 *
 * Rules:
 *  - every attempt uses a job prepared for it (a new id each time), never a
 *    stale one;
 *  - a second tap while a job is being handed over (double tap) is ignored;
 *  - "Print another copy" asks for a second tap instead of a pop-up dialog
 *    (a dialog inside the tap can stop Android from opening RawBT);
 *  - "Retry" (nothing printed) sends at once, no question;
 *  - nothing ever stays blocked: a hand-off always settles after
 *    SETTLE_MS, and a failure always offers Retry;
 *  - RawBT never reports back, so the best state is "sent", never "printed".
 */

/** After this long a hand-off counts as done (RawBT has been asked to print). Also the double-tap window. */
export const SETTLE_MS = 2500;
/** A copy asked for within this time after the last one: the printer may still be printing it. */
export const BUSY_MS = 20_000;

export type PreparedJob = { id: number };

export type PrintState<J extends PreparedJob = PreparedJob> = {
  /** Increments for every preparation, so a late result for an old attempt is ignored. */
  attempt: number;
  /** The fresh job ready for the next tap, or null while preparing / after a failure. */
  job: J | null;
  phase: "preparing" | "ready" | "sending" | "sent" | "failed";
  /** When the current hand-off started (sending). */
  sendingAt: number | null;
  /** When the last hand-off settled. */
  lastSentAt: number | null;
  /** How many hand-offs reached RawBT on this page. */
  copies: number;
  /** Waiting for the second tap that confirms another copy. */
  confirmCopy: boolean;
  error: string | null;
};

export type PrintAction<J extends PreparedJob = PreparedJob> =
  | { type: "prepare" } // start a fresh preparation (also: Retry after a failure)
  | { type: "prepared"; attempt: number; job: J }
  | { type: "prepare-failed"; attempt: number; error: string }
  | { type: "send"; now: number } // the tap was accepted: the job is being handed over
  | { type: "settled"; now: number } // the hand-off is over
  | { type: "cancelled" } // the owner closed the share list without choosing RawBT: nothing was sent
  | { type: "ask-copy" }
  | { type: "cancel-copy" };

export function initialPrintState<J extends PreparedJob>(): PrintState<J> {
  return { attempt: 1, job: null, phase: "preparing", sendingAt: null, lastSentAt: null, copies: 0, confirmCopy: false, error: null };
}

export function printReducer<J extends PreparedJob>(state: PrintState<J>, action: PrintAction<J>): PrintState<J> {
  switch (action.type) {
    case "prepare":
      return { ...state, attempt: state.attempt + 1, job: null, phase: state.phase === "sending" ? "sending" : "preparing", error: null, confirmCopy: false };
    case "prepared":
      if (action.attempt !== state.attempt) return state; // an older attempt finished late
      return { ...state, job: action.job, phase: state.phase === "preparing" ? (state.copies > 0 ? "sent" : "ready") : state.phase };
    case "prepare-failed":
      if (action.attempt !== state.attempt) return state;
      return { ...state, job: null, phase: "failed", error: action.error, confirmCopy: false };
    case "send":
      // The job is used up: a fresh one is prepared for any later tap.
      return { ...state, job: null, phase: "sending", sendingAt: action.now, confirmCopy: false, error: null };
    case "settled":
      if (state.phase !== "sending") return state;
      return { ...state, phase: "sent", sendingAt: null, lastSentAt: action.now, copies: state.copies + 1 };
    case "cancelled":
      if (state.phase !== "sending") return state;
      return { ...state, sendingAt: null, phase: state.job ? (state.copies > 0 ? "sent" : "ready") : "preparing" };
    case "ask-copy":
      return { ...state, confirmCopy: true };
    case "cancel-copy":
      return { ...state, confirmCopy: false };
  }
}

export type TapIntent = "print" | "retry" | "copy";

/**
 * What a tap on a print button should do:
 *  - "ignore": nothing to send yet (preparing) or a double tap;
 *  - "confirm": another copy was asked for: ask for a second tap first;
 *  - "send": hand the prepared job to RawBT now.
 */
export function decideTap(state: PrintState, intent: TapIntent, now: number): "ignore" | "confirm" | "send" {
  if (state.phase === "sending" && state.sendingAt !== null && now - state.sendingAt < SETTLE_MS) return "ignore";
  if (!state.job) return "ignore";
  if (intent === "copy" && state.copies > 0 && !state.confirmCopy) return "confirm";
  return "send";
}

/** The printer may still be printing the previous copy. */
export function printerMayBeBusy(state: PrintState, now: number): boolean {
  return state.lastSentAt !== null && now - state.lastSentAt < BUSY_MS;
}
