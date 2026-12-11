# Flappy Arcade — Retro Edition (Cloud Connected)

A retro arcade Flappy Bird-style browser game built with **HTML5 Canvas**, **CSS**, **vanilla JavaScript**, and **Firebase** (Anonymous Authentication + Cloud Firestore + Firebase Hosting).

**Live Website:** https://flappybird-fc03c.web.app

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
- **Shared Global Leaderboard (Real-Time)**: Displays the top 10 players globally from Cloud Firestore using a live `onSnapshot` listener, with `CLOUD` / `OFFLINE` connection status.
- **Offline Fallback**: If the browser is offline or Firebase is unreachable, gameplay and local personal-best tracking continue seamlessly via `localStorage`.

## Controls

| Input | Action |
| :--- | :--- |
| `Space` / `↑` / `W` | Flap (also starts / restarts when on overlay screens) |
| `Click` / `Tap` | Flap on canvas |
| `Enter` | Start / Restart game |
| `M` | Mute / Unmute sound effects |

## Project Architecture

```text
.firebaserc          # Firebase project alias (flappybird-fc03c)
firebase.json        # Firestore rules & public hosting directory configuration
firestore.rules      # Cloud Firestore security rules for leaderboard/{userId}
public/
├── index.html       # Arcade cabinet layout, overlays, and Global Leaderboard panel
├── style.css        # Retro pixel-bevel theme, CRT scanlines, CLOUD/OFFLINE badges
└── game.js          # Canvas game loop, Web Audio SFX, Firebase Auth & Firestore sync
```

### Cloud Architecture & Data Model

1. **Firebase Anonymous Authentication**:
   - On startup, `CloudScoreService` signs the player in anonymously (`signInAnonymously`) to obtain a persistent `uid`.
2. **Cloud Firestore (`leaderboard/{uid}`)**:
   - Each player has a single document keyed by their authenticated `uid`:
     - `playerName` (`string`, 1–12 chars)
     - `bestScore` (`integer`, `>= 0`)
     - `updatedAt` (`serverTimestamp()`)
   - **Transactional Best-Score Updates**: On Game Over, `runTransaction` reads the player's existing document and only writes when the new score strictly exceeds `bestScore`.
   - **Real-Time Top 10**: `onSnapshot` listens to `leaderboard` ordered by `bestScore` descending (`limit(10)`), updating the UI automatically without polling.
3. **Security Rules (`firestore.rules`)**:
   - Authenticated users (`request.auth != null`) can read `leaderboard`.
   - Users can only `create` or `update` their own `leaderboard/{uid}` document.
   - Enforces exact field names/types, `updatedAt == request.time`, `bestScore > resource.data.bestScore` on updates, and denies all `delete` operations.
4. **Local Storage (`LocalStore`)**:
   - Stores `flappy_arcade_nickname_v1`, `flappy_arcade_muted_v1`, and `flappy_arcade_best_by_player_v1` as an offline personal-best fallback.

## Running Locally & Deploying

### Local Development

Serve the `public/` directory with any static HTTP server (ES modules require HTTP rather than `file://`):

```powershell
firebase.cmd emulators:start --only hosting
```

Or use any static server and open `http://127.0.0.1:8080` in your browser.

### Deploying to Firebase (Spark Plan)

1. Sign in to the Firebase CLI (`firebase.cmd login`) and confirm the project (`flappybird-fc03c` in `.firebaserc`).
2. Deploy Firestore security rules:
   ```powershell
   firebase.cmd deploy --only firestore:rules --project flappybird-fc03c
   ```
3. Deploy the static site to Firebase Hosting:
   ```powershell
   firebase.cmd deploy --only hosting --project flappybird-fc03c
   ```
4. Open the live site at https://flappybird-fc03c.web.app.
