// Shared difficulty knobs for rule bots (#106). Fair is the original bot;
// gentle now and then takes a legal but worse move; strong removes the random
// tie-breaks and uses the stricter half of a heuristic.

import type { BotLevel } from '../bots';

/** Whether a gentle bot takes this chance to slip, e.g. 0.3 of its moves. */
export const slip = (level: BotLevel, random: () => number, chance = 0.3): boolean =>
  level === 'gentle' && random() < chance;

/** One of the options at random, used for gentle bots' off-beat moves. */
export function pick<T>(options: readonly T[], random: () => number): T | undefined {
  return options.length ? options[Math.floor(random() * options.length)] : undefined;
}
