import { BluffController } from './bluff-controller';
import { BluffHost } from './bluff-host';
import { ColleagueController } from './colleague-controller';
import { ColleagueHost } from './colleague-host';
import { DrawController } from './draw-controller';
import { DrawHost } from './draw-host';
import { SurveyController } from './survey-controller';
import { SurveyHost } from './survey-host';
import { TriviaController } from './trivia-controller';
import { TriviaHost } from './trivia-host';

/**
 * Routes a running game to the component that renders it (P5).
 *
 * One dispatch point for both surfaces means adding a game is a single edit here rather than a
 * search for every place that assumed Trivia. A game with no implementation yet renders an explicit
 * "not available" message instead of an empty stage, so a misconfiguration is visible rather than
 * silent.
 */

type GameId = string;

export function GameStage({ gameId }: { gameId: GameId }) {
  switch (gameId) {
    case 'trivia':
      return <TriviaHost />;
    /*
     * The Christmas & Bible quiz is Trivia with a different question bank, so it reuses the same
     * component with its own id. Sharing the component is what keeps the two titles identical in
     * behaviour - a second copy of this screen would drift the moment one of them changed.
     */
    case 'festive':
      return <TriviaHost gameId="festive" />;
    case 'bluff':
      return <BluffHost />;
    case 'survey':
      return <SurveyHost />;
    case 'draw':
      return <DrawHost />;
    case 'colleague':
      return <ColleagueHost />;
    default:
      return <UnsupportedGame gameId={gameId} />;
  }
}

export function GameController({ gameId }: { gameId: GameId }) {
  switch (gameId) {
    case 'trivia':
      return <TriviaController />;
    case 'festive':
      return <TriviaController gameId="festive" />;
    case 'bluff':
      return <BluffController />;
    case 'survey':
      return <SurveyController />;
    case 'draw':
      return <DrawController />;
    case 'colleague':
      return <ColleagueController />;
    default:
      return <UnsupportedGame gameId={gameId} />;
  }
}

function UnsupportedGame({ gameId }: { gameId: GameId }) {
  return (
    <div role="status" className="rounded-lg border border-border bg-surface p-6 text-center">
      <p className="text-body font-semibold">“{gameId}” is not available in this build.</p>
      <p className="text-label text-text-muted">Try again once the host reopens the lobby.</p>
    </div>
  );
}
