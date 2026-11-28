# Design System — MASTER

Source of truth for the party platform's visual language. Generated for **P2** by running the
`ui-ux-pro-max` skill on this brief:

> "Energetic corporate party-game platform; big-screen host display readable from across a room;
> thumb-friendly mobile controller; tenant-brandable; light/dark; playful but professional."

Every value here is implemented as a **CSS variable** in `packages/ui/src/tokens.css` and exposed
to Tailwind by `packages/ui/tailwind-preset.ts`. No component may use a raw hex value
(enforced by `scripts/check-tokens.mjs`).

---

## 1. Direction

| Decision | Choice | Why |
|---|---|---|
| Style family | **Vibrant & Block-based** | The skill returned this for "bold, energetic, playful, block layout, geometric shapes, high color contrast"; `cost:low`, both light and dark supported. |
| Typography | Inter (display + UI) + JetBrains Mono (codes) | One family keeps weights available; the mono is load-bearing (room codes must be unambiguous at a glance). |
| Density | Standard (5/10) | Big-screen host needs air; controller needs thumb-sized targets. |
| Variance | Balanced (7/10) | Blocks and rows, no asymmetric chaos. |
| Motion | Standard (6/10) | Springs for state change, celebration moments on podium only. |

**Rejected:** the skill's primary "Gaming" recommendation of *3D & Hyperrealism*. It declares
`cost:high`, `drivers:animation,large-images`, and `accessibility:risk:high` — wrong for 500 phones
on venue Wi-Fi and for a big screen read at distance. *Claymorphism* was rejected next: its pastel
palette fails the corporate/tenant-brandable requirement and the 7:1 block contrast we want.

## 2. Color

Semantic tokens only. Each has a light and dark value; a tenant theme overrides `--brand-*` at
runtime and everything downstream follows.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F7F7FB` | `#0B0F1A` | page background |
| `--surface` | `#FFFFFF` | `#151B2B` | cards, sheets |
| `--surface-raised` | `#FFFFFF` + shadow | `#1D2438` | modals, sticky bars |
| `--text` | `#0B0F1A` | `#F7F7FB` | primary text |
| `--text-muted` | `#4A5266` | `#A7B0C4` | secondary text (≥4.5:1 on bg) |
| `--border` | `#E2E5EE` | `#2A3346` | hairlines |
| `--brand` | `#4F2BFF` | `#8B6BFF` | primary actions |
| `--brand-contrast` | `#FFFFFF` | `#0B0F1A` | text on brand |
| `--accent` | `#FF3D7F` | `#FF5C93` | emphasis, celebration |
| `--success` | `#0E7A4A` | `#3DDC97` | correct answers, online |
| `--danger` | `#C4183C` | `#FF6B8A` | errors, destructive |
| `--warning` | `#8A5300` | `#FFC24B` | countdown urgency |

### Answer colors (Q&A games)

Four **distinct hues, each paired with a shape and a letter**, so answers are never conveyed by
color alone (skill rule: "Color Only — High severity"). Shapes are drawn by `AnswerButton`.

| Slot | Light | Dark | Shape | Letter |
|---|---|---|---|---|
| A | `#C2410C` (burnt orange) | `#FF8A4C` | triangle ▲ | A |
| B | `#1D4ED8` (blue) | `#6D9BFF` | circle ● | B |
| C | `#0E7A4A` (green) | `#3DDC97` | square ■ | C |
| D | `#A21CAF` (purple) | `#E77BFF` | diamond ◆ | D |

Contrast: every answer pair is ≥4.5:1 for text against its own tinted surface in both modes; the
shape glyph is always visible, so red/green color-blindness never loses information.

## 3. Typography

```
--font-display: 'Inter', system-ui, sans-serif;   /* 700–800 for headlines */
--font-ui:      'Inter', system-ui, sans-serif;   /* 400–600 for interface */
--font-mono:    'JetBrains Mono', ui-monospace;   /* room codes, PINs, timers */
```

| Role | Size (mobile → host) | Weight | Letter spacing |
|---|---|---|---|
| Display / hero | 32 → 96px | 800 | -0.03em |
| H1 | 28 → 64px | 800 | -0.02em |
| H2 | 22 → 40px | 700 | -0.01em |
| Body | 16 → 20px | 400 | 0 |
| Label | 13 → 15px | 600 | 0.01em, uppercase for section labels |
| Code (room code) | 40 → 120px | 700 | 0.18em |

Minimum body size is 16px (skill rule: "Base 16px"). Nothing below 13px.

**Host scaling:** `HostStage` sets `--stage-scale` from the viewport height, and type uses
`font-size: calc(var(--step) * var(--stage-scale))` so a 1920×1080 screen and a projector at
1024×576 both read from the back row.

## 4. Space, radius, elevation, motion

```
--space: 4px grid  →  1,2,3,4,6,8,12,16,24,32,48,64,96  (multiples of 4)
--radius: sm 8px · md 12px · lg 18px · xl 28px · full 9999px
--shadow-sm/md/lg  (low, diffuse; no colored glow except celebration)
--dur-fast 120ms · --dur-base 200ms · --dur-slow 320ms
--ease-out: cubic-bezier(0.16, 1, 0.3, 1)
--spring-snappy:  stiffness 420, damping 32, mass 0.9
--spring-soft:    stiffness 220, damping 26, mass 1
```

Rules:

- Enter with `--spring-soft`, exit faster (`--dur-fast`) — "exit faster than enter".
- Never animate `width`/`height`; animate `transform` and `opacity`.
- One logical celebration (confetti, rank change) at a time.
- **`prefers-reduced-motion: reduce`** collapses all of the above to opacity-only ≤120ms and
  disables confetti/particle effects entirely.

## 5. Component state rules

Every interactive component supports: **default · hover · focus-visible · active · disabled ·
loading · error**.

| State | Rule |
|---|---|
| Hover | One step of elevation or 6% surface shift; never a color change alone |
| Focus | 2px `--brand` ring + 2px offset, always visible (never `outline: none`) |
| Active | `scale(0.97)` with `--spring-snappy` |
| Disabled | 40% opacity, `cursor: not-allowed`, removed from tab order |
| Loading | Spinner inside the control, label preserved, `aria-busy="true"`, width locked |
| Error | `--danger` border **plus** icon **plus** text message adjacent to the field |
| Touch targets | ≥44×44px for every tappable element (skill rule: min size 44×44) |

## 6. Layout primitives

- **Host** (16:9 stage): `HostStage` reserves a safe area of 5% and scales type with
  `--stage-scale`. Room code and QR are always in the same corner so latecomers learn one place.
- **Controller** (portrait phone): `ControllerShell` keeps a sticky bottom action zone within the
  thumb arc, respects `env(safe-area-inset-*)`, and never scrolls the primary action off-screen.
- Breakpoints: `sm 640 · md 768 · lg 1024 · xl 1280 · 2xl 1536`, plus `host` (aspect-ratio based)
  and `coarse` (pointer: coarse) for controller-specific sizing.

## 7. Accessibility commitments

- WCAG 2.1 AA everywhere, AAA for body text on surfaces where achievable.
- Color is never the only signal (§2 shapes, §5 error icons).
- Every component is keyboard operable; focus order follows visual order.
- Live regions: score changes and answer feedback announce politely; countdowns do not announce
  every tick.
- Reduced motion honoured globally (§4).
- Verified by axe (`@axe-core/playwright`) on `/styleguide` in light, dark and two tenant themes.

## 8. Tenant theming

A tenant supplies `primaryColor`, optional `logoUrl`, optional `fontFamily`. The runtime maps
`primaryColor` into `--brand` and derives `--brand-contrast` (black or white, whichever passes
4.5:1), so a white or yellow tenant color cannot produce an unreadable button. See
`packages/ui/src/theme.ts` and the two sample themes on `/styleguide`.
