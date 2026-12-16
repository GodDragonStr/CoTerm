# CoTerm Brand Assets

## Concept

The CoTerm mark is a pair of terminal prompt chevrons facing each other — `>` and `<` — with a shared cursor between them:

- **Left chevron (cyan → blue)**: the human. A solid, continuous stroke.
- **Center cursor (ice white)**: the shared terminal where both operators work.
- **Right chevron (violet → indigo)**: the AI agent. Marked with two glowing node dots, like connected circuit endpoints.

Read together the mark forms `>|<`: human and agent pointing at the same session, on the same terminal.

## Files

| Path | Description |
|---|---|
| `assets/icons/coterm.svg` | Master vector icon (1024 × 1024) |
| `assets/icons/coterm-1024.png` … `coterm-16.png` | Raster app icons (RGBA, transparent corners) |
| `assets/icons/coterm.png` | 512 × 512 default app icon |
| `assets/icons/coterm.ico` | Multi-size Windows icon (16–256 px) |
| `assets/branding/logo-lockup.svg` / `.png` | Horizontal lockup for dark backgrounds (1440 × 480, transparent) |
| `assets/branding/logo-lockup-light.svg` / `.png` | Horizontal lockup for light backgrounds (transparent) |
| `assets/branding/banner.svg` / `.png` | README hero banner (1600 × 480) |
| `assets/branding/features.svg` / `.png` | Capability overview graphic (1600 × 880) |
| `assets/branding/social-preview.svg` / `.png` | GitHub / social preview card (1280 × 640) |

## Palette

| Token | Hex | Usage |
|---|---|---|
| Ink | `#05060F` | Icon plate base |
| Deep Space | `#0F1D3D` | Plate gradient start |
| Human Cyan | `#22D3EE` | Human chevron, accents |
| Human Blue | `#3B82F6` | Human chevron end |
| Agent Violet | `#A855F7` | Agent chevron, accents |
| Agent Indigo | `#6366F1` | Agent chevron end |
| Agent Magenta | `#E879F9` | Rim / highlight |
| Cursor Ice | `#E0F2FE` | Cursor, primary text |
| Muted Slate | `#94A3B8` | Secondary text |

## Typography

- **Wordmark / display**: Orbitron (ExtraBold)
- **Copy / UI**: Space Grotesk
- **Terminal / code**: JetBrains Mono

All three fonts are open source under the SIL Open Font License. Text in the SVG deliverables is converted to outlines, so the files render identically without installing fonts.

## Usage notes

- Keep clear space around the icon of at least 12% of its width.
- Minimum icon size: 16 px (16 / 24 / 32 px variants are included).
- Use the dark lockup on dark surfaces and the light lockup on light surfaces; do not recolor the chevrons outside the brand palette.
- Do not place the mark over busy photography or low-contrast backgrounds.
- Do not stretch the icon — it is designed for a 1:1 square.

## GitHub repository setup

1. **Social preview**: open the repository **Settings → General → Social preview**, click **Edit**, and upload `assets/branding/social-preview.png`.
2. **README**: the hero banner and feature graphic are already referenced at the top of every README translation.
3. **App icon**: `assets/icons/coterm.png` is copied into the Electron build as `out/app/icon.png` and used as the window icon.
