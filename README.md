# Flappy Arcade — Retro Edition

A retro arcade Flappy Bird-style browser game built with **HTML5 Canvas**, **CSS**, and **vanilla JavaScript** (zero frameworks or external game engines).

## Features

- **Retro Arcade Styling**: Pixel-bevel cabinet UI, CRT scanlines overlay, parallax clouds/skyline, and animated sprite rendering on a `420×600` HTML5 Canvas.
- **Nickname Entry**: Prompts for a player nickname (1–12 characters) on first launch and allows switching players at any time.
- **Increasing Difficulty**: Pipe speed increases and vertical pipe gaps tighten as your score climbs, with level-up notifications every 5 points.
- **Medals & Milestones**:
  - **Bronze**: 10+
  - **Silver**: 25+
  - **Gold**: 50+
  - **Platinum**: 80+
- **Retro Sound Effects**: Synthesized 8-bit Web Audio API sound effects (flap, score, level-up, crash) with a persistent mute toggle.
- **Personal Best & Local Leaderboard**: Tracks per-player personal bests and displays the top 10 local runs in a clearly labeled **LOCAL** leaderboard panel.

## Controls

| Input | Action |
| :--- | :--- |
| `Space` / `↑` / `W` | Flap (also starts / restarts when on overlay screens) |
| `Click` / `Tap` | Flap on canvas |
| `Enter` | Start / Restart game |
| `M` | Mute / Unmute sound effects |

## Project Architecture

```text
public/
├── index.html   # Arcade cabinet layout, overlays (Nickname, Start, Game Over), Local Leaderboard
├── style.css    # Retro pixel-bevel theme, CRT scanlines, responsive layout, medal styles
└── game.js      # Canvas game loop, physics/collision, Web Audio SFX, LocalScoreStore
```

### Storage & Future Cloud Integration

All persistence is currently isolated inside `LocalScoreStore` in `public/game.js`, using browser `localStorage` keys:

- `flappy_arcade_nickname_v1`: Active player nickname
- `flappy_arcade_best_by_player_v1`: JSON map of personal best scores keyed by nickname
- `flappy_arcade_leaderboard_v1`: Top 10 local runs (`id`, `nickname`, `score`, `level`, `medal`, `timestamp`)
- `flappy_arcade_muted_v1`: Sound mute preference

Because all read/write operations go through `LocalScoreStore`, a cloud backend (such as Firebase Firestore) can be integrated later without rewriting the game loop or UI rendering.

## Running Locally

Serve the `public/` directory with any static HTTP server, for example using Node.js:

```powershell
npx http-server public -p 8080
```

Then open `http://127.0.0.1:8080` in your browser.
