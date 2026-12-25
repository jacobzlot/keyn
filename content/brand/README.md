# keyn logo kit

## Files
- `webp/keyn-logo.webp` – the wordmark for headers, up to 60 px tall. Its inner colour runs out to the edge so it stays readable when small
- `webp/keyn-logo-large.webp` – the full-size master, for anything bigger
- `png/keyn-logo.png` – the wordmark for places that can't take WebP
- `png/keyn-mark.png` – the key "k" alone; `keyn-mark-angled.png` – the same key turned 45°, used for icons
- `png/keyn-app-icon-*.png` – angled key on white, full-bleed: iOS and Android round the corners themselves
- `favicon.ico`, `png/favicon-*.png` – browser icons. The 16 and 32 px versions get the same treatment as the small wordmark
- `svg/keyn-logo-*.svg`, `svg/keyn-mark-*.svg` – flat black and white versions for one-colour use

All colour art has a transparent background and works on light and dark.

Copies served elsewhere: `/favicon.ico`, `content/favicon-32.png`, `content/apple-touch-icon.png`, `content/Keyn-Logo.png`.
The pages link the icons with `?v=2`; raise it when they change, because browsers hold on to favicons.
The flat mark is also inlined in `stock.js` (rating badge), `auth.js` (sign-up art) and `partials/keyn-field.js` (login art) and `partials/keyn-kscore.js` (K score).

## Colours
| Role | Hex | Use |
|---|---|---|
| Violet | `#A56AFA` | Fills with dark text on top, decoration |
| Violet, text | `#7A2FE6` | `--accent`: links, buttons, active states (6.2:1 on white) |
| Violet, deep | `#5A1CB8` | `--accent-dark`: hover, text on violet tints |
| Violet, on dark | `#B794FF` | `--accent` in Technicals mode (8:1 on `#0B0D11`) |
| Tints | `#F8F4FF`, `#ECE1FE` | Section and card backgrounds |
| Brand gradient | `#8B7BFF` → `#A56AFA` → `#E984F2` | Decoration only, never behind small text |
| Gradient for headlines | `#6A45F5` → `#8A35EE` → `#B52FD6` | 4.8:1 or better on white |
| Ink | `#0B0F14` | |

Green and red mean gains and losses, or good and bad ratings. Never use them as brand colours, and never use violet for a gain.

## Type
The wordmark is Aristotelica Pro DemiBold. It is a commercial font, so it appears only inside the logo art and isn't loaded as a web font.
The interface uses Inter, with Outfit for marketing headlines.

## Usage
- Keep clear space around the logo equal to the width of the key's stem × 2.
- Wordmark: 32 px tall or larger. Below that use the mark.
- Don't recolour, stretch or add effects to the colour art. On a coloured background use the flat black or white version.
