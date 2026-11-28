export { arbitrateBuzz, decideTie, TIE_WINDOW_MS, type Buzz, type BuzzOutcome } from './buzzer.js';
export {
  multiplierFor,
  parseSurveyConfig,
  surveyConfigSchema,
  surveySettingsSchema,
  type SurveyConfig,
  type SurveyQuestion,
} from './config.js';
export {
  fuzzyBudget,
  matchAnswer,
  normalizeAnswer,
  singularize,
  type MatchKind,
  type MatchResult,
  type SurveyAnswer,
} from './match.js';
export { surveyModule, type SurveyIntent, type SurveyPhase, type SurveyState } from './module.js';
