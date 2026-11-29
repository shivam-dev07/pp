/**
 * @party/ui — the party platform design system.
 *
 * Tokens live in `./tokens.css` (the only place raw colours are allowed) and are exposed to
 * Tailwind through the preset at `@party/ui/tailwind-preset`.
 */
export { TENANT_DEFAULT_COLORS } from './admin-defaults.js';
export { cn, cx, type ClassValue } from './class-names.js';

// components
export {
  AnswerButton,
  ShapeGlyph,
  type AnswerSlot,
  type AnswerState,
  type AnswerButtonProps,
} from './components/answer-button.js';
export { Avatar, initialsOf, nameHash, type AvatarProps } from './components/avatar.js';
export {
  CANVAS_ASPECT,
  drawStroke,
  renderStrokes,
  sizeToPixels,
  toPixels,
  type RenderStroke,
} from './components/draw-canvas.js';
export { Badge, type BadgeProps, type BadgeTone } from './components/badge.js';
export {
  Button,
  Spinner,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
} from './components/button.js';
export { Card, type CardProps } from './components/card.js';
export {
  ConnectionBanner,
  type ConnectionBannerProps,
  type ConnectionState,
} from './components/connection-banner.js';
export {
  CountdownBar,
  CountdownRing,
  type CountdownBarProps,
  type CountdownRingProps,
} from './components/countdown.js';
export { EmptyState, Skeleton, SkeletonText, type EmptyStateProps } from './components/feedback.js';
export {
  IconButton,
  type IconButtonProps,
  type IconButtonSize,
  type IconButtonVariant,
} from './components/icon-button.js';
export { Input, type InputProps } from './components/input.js';
export {
  Leaderboard,
  LeaderboardRow,
  type LeaderboardEntry,
  type LeaderboardProps,
  type LeaderboardRowProps,
} from './components/leaderboard.js';
export { Modal, type ModalProps } from './components/modal.js';
export { ProgressSteps, type ProgressStepsProps } from './components/progress-steps.js';
export { ToastProvider, useToast, type ToastMessage, type ToastTone } from './components/toast.js';

// layouts
export {
  HostStage,
  PlayerChips,
  QRCard,
  ScoreboardPanel,
  type HostStageProps,
  type PlayerChipsProps,
  type QRCardProps,
} from './layouts/host.js';
export { BigTapGrid, ControllerShell, WaitingScreen } from './layouts/controller.js';

// theming
export {
  DEFAULT_TENANT,
  SAMPLE_TENANTS,
  applyTenantTheme,
  bestForeground,
  contrastRatio,
  ensureContrastOnWhite,
  inkOn,
  mix,
  parseHex,
  relativeLuminance,
  resolveTenantTheme,
  rgbToHex,
  type ResolvedTheme,
  type TenantTheme,
} from './theme.js';

// motion
export {
  DURATION,
  celebration,
  fadeUp,
  popIn,
  prefersReducedMotion,
  springSnappy,
  springSoft,
  stagger,
} from './motion.js';
