# Clue Words picture cards (#113)

One SVG per built-in Clue Words word, plus a fallback for custom words. All
101 words in `src/shared/games/cluewords.ts` have a card.

## Use

```ts
import { PICTURE_FALLBACK, pictureFor } from '../../games/cluewordsPictures';

const src = pictureFor(card.word) ?? PICTURE_FALLBACK;
// <img src={src} alt="" />  — no label: picture mode hides the word.
```

The files live in `src/client/public/cluewords-pictures/`, so Vite serves them
at `/cluewords-pictures/<word>.svg`. Nothing in an SVG contains the word:
each has `aria-hidden="true"` and no text, so a hidden label stays hidden.
Bots keep using `card.word` internally, unchanged.

## Style

- 100×140 portrait card: warm cream face (`#FBF7EC`), 4px wood rim
  (`#8A6440`), hairline keyline, four-dot foot — the playing-card family in
  `src/client/kit/cards.tsx`.
- Flat pictograms in an 80×80 field with a single ink outline (`#2A2219`,
  2.4px round joins) and fills from Playhall's kit colours: amber, teal,
  violet, rose, sky, leaf, cream, yellow. Two tones per picture, no gradients.
- Bold silhouettes that stay readable as 5×5 board tiles on a phone.
- `fallback.svg` uses the same frame with a plain question mark and sparkle.

## Words with cards

```
ANCHOR BICYCLE BIRD BOOK BRIDGE BUTTON CAMERA CANDLE CARROT CASTLE CIRCUS CLOUD COAST COFFEE COMPASS CROWN DANCE DESERT DIAMOND DOLPHIN DRAGON DRUM EAGLE ENGINE FARM FEATHER FENCE FIRE FISH FLAG FLOWER FOOTBALL FOREST FROG GARDEN GATE GHOST GLOBE GRAPE GUITAR HAMMER HARBOUR HAT HONEY HORSE ISLAND JAR KETTLE KEY KITE LAKE LAMP LEMON LIBRARY LION MAGIC MAP MARKET MOON MOUNTAIN MUSEUM MUSIC ORANGE PAINT PALM PARROT PIANO PIRATE POCKET PUZZLE RAINBOW RIVER ROBOT SAIL SCHOOL SHIP SHOE SILVER SNOW SOLAR SPICE STORM STORY STRAWBERRY SUN TABLE TELESCOPE TENT TIGER TRAIN TREE TRUMPET UMBRELLA VIOLIN WATER WHALE WIND WINDOW WIZARD WOOD ZEBRA
```

## Regenerate

`node scripts/generate-cluewords-pictures.mjs` rebuilds every SVG, the TS
lookup, this README and `docs/cluewords-pictures-preview.html` from the word
list. It fails if a word lacks an icon or an icon is unused.
