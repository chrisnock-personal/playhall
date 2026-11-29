// Landgrab played by bots only: rough balance check for rents, rounds, and bot strength.
//   npx tsx scripts/landgrab-bots.ts [games]
import { landgrab, type LandgrabState } from '../src/shared/games/landgrab';
import { BOTS } from '../src/shared/bots';

const N = Number(process.argv[2] ?? 200);
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
for (const players of [2, 3, 4]) {
  const seats = ['amber', 'teal', 'violet', 'rose', 'lime', 'blue'].slice(0, players);
  const ctx = { seats, random };
  const wins: Record<string, number> = Object.fromEntries(seats.map((s) => [s, 0]));
  let draws = 0;
  let turns = 0;
  for (let g = 0; g < N; g++) {
    let s = landgrab.create({ rounds: 20 }, 0, ctx) as LandgrabState;
    for (let i = 0; i < 20000 && !s.result; i++) {
      const seat = landgrab.turn!(s)[0];
      const action = BOTS.landgrab(landgrab.view(s, 0, seat), seat, random);
      const r = landgrab.act(s, seat, action, 0, ctx);
      s = 'error' in r ? landgrab.timeout!(s, seat, 0, ctx) : (r.state as LandgrabState);
      turns++;
    }
    const w = s.result?.winner;
    if (w) wins[w] = (wins[w] ?? 0) + 1;
    else draws++;
  }
  const pct = (n: number) => ((n / N) * 100).toFixed(1).padStart(5) + '%';
  console.log(`${players}p  avg turns ${(turns / N).toFixed(0).padStart(4)}  wins ${seats.map((s) => `${s}:${pct(wins[s])}`).join(' ')}  draw:${pct(draws)}`);
}
