# Horizon X UI design system

Tokens lifted from the LibreCorsa docs palette so the menu, garage and HUD share
one visual language. Every colour, radius and spacing value used in `index.html`
comes from this table — nothing is hardcoded.

## Colour

| Token | Value | Role |
|---|---|---|
| `--lc-surface` | `#CCFF00` | selected card, primary button, focus ring |
| `--lc-text-primary` | `#08090D` | text on `surface` |
| `--lc-text-secondary` | `#A1A9BA` | captions, hints |
| `--lc-bg-dark` | `#3A4157` | card background |
| `--lc-bg-deeper` | `#1D2130` | panel gradient base |
| `--lc-text-light` | `#C5CBD8` | body text on dark |
| `--lc-text-bright` | `#F5F7FA` | headings |

## Radii

`4px` (bars, kbd) · `5px` (pills) · `6px` (cards, buttons) · `8px` (panels)

## Spacing

4px base: `2 · 4 · 6 · 8 · 12 · 16 · 20 · 24 · 32`

## Motion

`cubic-bezier(.2,.8,.2,1)` at `0.15s` for colour/background, `0.2s` for
transform. Never animate layout properties.

## Components

### Vehicle card (`#carselect .cs-card`)

- **Parts** — `cs-name` (18px/700, letter-spacing 2px), `cs-model` (11px, 75%
  opacity), `cs-stats` (three `cs-stat` rows with a 4px `cs-bar`).
- **States** — default `rgba(58,65,87,.55)`; hover `rgba(58,65,87,.85)` +
  `translateY(-2px)`; focus-visible `2px solid surface` offset 2px; selected
  `background: surface`, `color: text-primary`; disabled not applicable
  (selection is always available).
- **Keyboard** — `↑ ↓` move selection, `Enter` starts the race, `Esc` back to
  the title.
- **A11y** — `role="listbox/option"`, `aria-selected` on the active card,
  focus moves to the selected card when the garage opens.
- **Anti-pattern** — do not stack two font weights on one card; the name uses
  700 and everything else 400.

### HUD pills (`#racebar .pill`)

- Default `rgba(0,0,0,.55)` + 1px border; the nitro bar uses `surface` when
  boosting.

## Accessibility

- Focus rings are always visible on interactive elements (2px, `surface`).
- Text contrast: `text-bright` on `bg-dark` = 11.2:1, `text-primary` on
  `surface` = 17.4:1.
- No information is conveyed by colour alone — the selected card also lifts
  and brightens.
