import { VideoTile } from './VideoTile';
import { isGameStream, type Voice } from './useVoice';

/** An OpenBOR game's picture over the stage, while a game runner sends one to
 *  the table (OPENBOR_LIVEKIT=1, off by default). Its sound plays with the
 *  table's voice. Nothing shows when there's no game picture. */
export function GameScreen({ voice }: { voice: Voice }) {
  const feed = voice.feeds.find((f) => f.channel === 'table' && isGameStream(f.id));
  if (!feed) return null;
  return (
    <VideoTile voice={voice} channel="table" id={feed.id} name="The game" className="game-screen"
      fallback={<p className="game-screen-wait">Connecting to the game…</p>} />
  );
}
