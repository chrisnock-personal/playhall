// The approved figure cuts (toy-soldiers/sprites_v4.py), shrunk to 120 px tall for phones. Team 'tan' is the Brown side.
import green1 from './cut2s-green-1.png';
import green2 from './cut2s-green-2.png';
import green3 from './cut2s-green-3.png';
import green4 from './cut2s-green-4.png';
import green5 from './cut2s-green-5.png';
import green6 from './cut2s-green-6.png';
import tan1 from './cut2s-tan-1.png';
import tan2 from './cut2s-tan-2.png';
import tan3 from './cut2s-tan-3.png';
import tan4 from './cut2s-tan-4.png';
import tan5 from './cut2s-tan-5.png';
import tan6 from './cut2s-tan-6.png';
import type { Kind } from '../../../shared/games/carpetcommand';

// Width / height of each cut (its aspect ratio is needed to draw it at the right width).
type Cut = { src: string; aspect: number };
const cut = (src: string, w: number, h: number): Cut => ({ src, aspect: w / h });

export const SPRITES: Record<'green' | 'tan', Record<Kind, Cut>> = {
  green: {
    Trooper: cut(green1, 111, 120), Dasher: cut(green2, 109, 120), Longshot: cut(green3, 200, 81),
    Lobber: cut(green4, 115, 120), Bulwark: cut(green5, 100, 120), Patcher: cut(green6, 76, 120),
  },
  // The tan sheet has no shield: Bulwark is the standing officer and Patcher the radio operator (owner confirmed).
  tan: {
    Trooper: cut(tan1, 85, 120), Dasher: cut(tan2, 106, 120), Longshot: cut(tan3, 200, 89),
    Lobber: cut(tan4, 115, 120), Patcher: cut(tan5, 88, 120), Bulwark: cut(tan6, 90, 120),
  },
};
/** The prone Longshot is wide, so it is drawn smaller (sprites_v4.py SCALE). */
export const SCALE: Partial<Record<Kind, number>> = { Longshot: 0.62 };
