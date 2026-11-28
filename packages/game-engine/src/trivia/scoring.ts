/**
 * Trivia scoring — pure functions only, no state.
 *
 * These are the numbers the E2E test recomputes independently, so the rules live in one place with
 * no dependencies on the phase machine:
 *
 *   correct  = round(base × (0.5 + 0.5 × timeRemainingFraction))
 *   streak   = +10% per *consecutive* correct answer, capped at +50%
 *   wrong / no answer = 0
 *
 * Time remaining is measured against the question's *total* window, so pausing and extending the
 * timer (which lengthens the deadline) cannot manufacture a perfect score.
 */

export const STREAK_BONUS_PER_STEP = 0.1;
export const STREAK_BONUS_CAP = 0.5;

/**
 * Points for one correct answer.
 *
 * @param basePoints configured base points
 * @param timeRemainingMs milliseconds left when the answer arrived (clamped to the window)
 * @param windowMs the question's full answer window
 * @param speedBonusEnabled when false the time component is ignored and a correct answer pays `base`
 */
export function scoreCorrectAnswer(
  basePoints: number,
  timeRemainingMs: number,
  windowMs: number,
  speedBonusEnabled: boolean,
): number {
  if (!speedBonusEnabled) return Math.round(basePoints);
  // A zero-length window cannot happen via config (timer is >= 5 s), but guard the division anyway.
  const fraction = windowMs > 0 ? clamp01(timeRemainingMs / windowMs) : 0;
  return Math.round(basePoints * (0.5 + 0.5 * fraction));
}

/**
 * Multiplier for a streak.
 *
 * @param consecutiveCorrect how many correct answers *including this one*; a value of 1 (first
 *   correct) earns no bonus, 2 earns +10%, and so on up to +50%.
 */
export function streakMultiplier(consecutiveCorrect: number, enabled: boolean): number {
  if (!enabled || consecutiveCorrect <= 1) return 1;
  const steps = Math.min(consecutiveCorrect - 1, STREAK_BONUS_CAP / STREAK_BONUS_PER_STEP);
  return 1 + steps * STREAK_BONUS_PER_STEP;
}

/** Total points for one answer, combining speed and streak. */
export function answerPoints(args: {
  correct: boolean;
  basePoints: number;
  timeRemainingMs: number;
  windowMs: number;
  speedBonusEnabled: boolean;
  /** Consecutive correct answers *including this one* (0 when wrong). */
  consecutiveCorrect: number;
  streakBonusEnabled: boolean;
}): number {
  if (!args.correct) return 0;
  const base = scoreCorrectAnswer(
    args.basePoints,
    args.timeRemainingMs,
    args.windowMs,
    args.speedBonusEnabled,
  );
  const multiplier = streakMultiplier(args.consecutiveCorrect, args.streakBonusEnabled);
  // Round once, at the end, so the streak multiplier applies to the unrounded speed result. The
  // inverse tolerance in the E2E recomputation accounts for that single rounding step.
  return Math.round(base * multiplier);
}

function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
