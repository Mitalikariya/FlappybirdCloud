import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  signInAnonymously
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js';
import {
  collection,
  doc,
  getDoc,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';

(() => {
  'use strict';

  // =========================================================================
  // Firebase Initialization
  // =========================================================================
  const firebaseConfig = {
    apiKey: 'AIzaSyA7zd9EVMkE8z9PvM5hjNC1WxHlp8sqz04',
    authDomain: 'flappybird-fc03c.firebaseapp.com',
    projectId: 'flappybird-fc03c',
    storageBucket: 'flappybird-fc03c.firebasestorage.app',
    messagingSenderId: '29735113382',
    appId: '1:29735113382:web:8b5d48109b116f1d2eda67'
  };

  const firebaseApp = initializeApp(firebaseConfig);
  const auth = getAuth(firebaseApp);
  const db = getFirestore(firebaseApp);

  // =========================================================================
  // Constants & Configuration
  // =========================================================================
  const CANVAS_WIDTH = 420;
  const CANVAS_HEIGHT = 600;
  const GROUND_HEIGHT = 84;
  const PLAYABLE_HEIGHT = CANVAS_HEIGHT - GROUND_HEIGHT;

  const BIRD_X = 108;
  const BIRD_RADIUS = 14;
  const GRAVITY = 1420;
  const FLAP_VELOCITY = -435;
  const MAX_FALL_SPEED = 560;

  const PIPE_WIDTH = 64;
  const BASE_PIPE_SPEED = 160;
  const MAX_EXTRA_SPEED = 145;
  const BASE_PIPE_GAP = 152;
  const MIN_PIPE_GAP = 112;
  const PIPE_SPACING_PX = 235;

  const MEDAL_TIERS = [
    { id: 'platinum', name: 'PLATINUM', min: 80, icon: '◆' },
    { id: 'gold', name: 'GOLD', min: 50, icon: '★' },
    { id: 'silver', name: 'SILVER', min: 25, icon: '★' },
    { id: 'bronze', name: 'BRONZE', min: 10, icon: '★' }
  ];

  // =========================================================================
  // Local Storage (Nickname, Mute, Offline Personal Best Fallback)
  // =========================================================================
  const STORAGE_KEYS = {
    nickname: 'flappy_arcade_nickname_v1',
    bestByPlayer: 'flappy_arcade_best_by_player_v1',
    muted: 'flappy_arcade_muted_v1'
  };

  function getMedalForScore(score) {
    for (const tier of MEDAL_TIERS) {
      if (score >= tier.min) {
        return tier;
      }
    }
    return { id: 'none', name: 'NO MEDAL', min: 0, icon: '•' };
  }

  function getNextMedalHint(score) {
    if (score < 10) return `${10 - score} more for Bronze`;
    if (score < 25) return `${25 - score} more for Silver`;
    if (score < 50) return `${50 - score} more for Gold`;
    if (score < 80) return `${80 - score} more for Platinum`;
    return 'Top tier achieved!';
  }

  const LocalStore = {
    getNickname() {
      return (localStorage.getItem(STORAGE_KEYS.nickname) || '').trim();
    },

    setNickname(name) {
      const clean = name.trim().slice(0, 12).toUpperCase();
      localStorage.setItem(STORAGE_KEYS.nickname, clean);
      return clean;
    },

    getMuted() {
      return localStorage.getItem(STORAGE_KEYS.muted) === 'true';
    },

    setMuted(muted) {
      localStorage.setItem(STORAGE_KEYS.muted, muted ? 'true' : 'false');
    },

    _readBestMap() {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.bestByPlayer);
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    },

    getPersonalBest(nickname) {
      if (!nickname) return 0;
      const map = this._readBestMap();
      return Number(map[nickname] || 0);
    },

    setPersonalBest(nickname, score) {
      if (!nickname) return 0;
      const map = this._readBestMap();
      const prev = Number(map[nickname] || 0);
      if (score > prev) {
        map[nickname] = score;
        localStorage.setItem(STORAGE_KEYS.bestByPlayer, JSON.stringify(map));
        return score;
      }
      return prev;
    }
  };

  // =========================================================================
  // Cloud Score & Leaderboard Service (Firebase Auth + Firestore)
  // =========================================================================
  const CloudScoreService = {
    uid: null,
    status: 'OFFLINE',
    leaderboardEntries: [],
    unsubscribeLeaderboard: null,
    onStatusChange: null,
    onLeaderboardUpdate: null,
    onUserBestLoaded: null,

    init({ onStatusChange, onLeaderboardUpdate, onUserBestLoaded }) {
      this.onStatusChange = onStatusChange;
      this.onLeaderboardUpdate = onLeaderboardUpdate;
      this.onUserBestLoaded = onUserBestLoaded;

      window.addEventListener('online', () => {
        if (this.uid) {
          this._subscribeLeaderboard();
        } else {
          this._authenticate();
        }
      });

      window.addEventListener('offline', () => {
        this._setStatus('OFFLINE');
      });

      onAuthStateChanged(auth, async (user) => {
        if (!user) return;
        this.uid = user.uid;
        this._subscribeLeaderboard();
        await this._fetchUserBest(user.uid);
      });

      this._authenticate();
    },

    async _authenticate() {
      if (!navigator.onLine) {
        this._setStatus('OFFLINE');
        return;
      }
      try {
        await signInAnonymously(auth);
      } catch (err) {
        console.warn('Firebase anonymous auth failed, falling back to offline mode:', err);
        this._setStatus('OFFLINE');
      }
    },

    _setStatus(nextStatus) {
      this.status = nextStatus;
      if (this.onStatusChange) {
        this.onStatusChange(nextStatus);
      }
    },

    async _fetchUserBest(uid) {
      try {
        const snap = await getDoc(doc(db, 'leaderboard', uid));
        if (snap.exists() && this.onUserBestLoaded) {
          const data = snap.data();
          this.onUserBestLoaded(Number(data.bestScore || 0));
        }
      } catch (err) {
        console.warn('Could not fetch cloud personal best:', err);
      }
    },

    _subscribeLeaderboard() {
      if (this.unsubscribeLeaderboard) {
        this.unsubscribeLeaderboard();
      }

      const leaderboardQuery = query(
        collection(db, 'leaderboard'),
        orderBy('bestScore', 'desc'),
        limit(10)
      );

      this.unsubscribeLeaderboard = onSnapshot(
        leaderboardQuery,
        (snapshot) => {
          this.leaderboardEntries = snapshot.docs.map((docSnap) => {
            const data = docSnap.data();
            return {
              uid: docSnap.id,
              playerName: String(data.playerName || 'PLAYER'),
              bestScore: Number(data.bestScore || 0),
              updatedAt: data.updatedAt || null
            };
          });
          this._setStatus(navigator.onLine ? 'CLOUD' : 'OFFLINE');
          if (this.onLeaderboardUpdate) {
            this.onLeaderboardUpdate(this.leaderboardEntries);
          }
        },
        (err) => {
          console.warn('Firestore leaderboard listener error:', err);
          this._setStatus('OFFLINE');
        }
      );
    },

    async recordScore(nickname, score, currentBest) {
      const localPrev = LocalStore.getPersonalBest(nickname);
      const bestBeforeRun = Math.max(currentBest, localPrev);
      const localAfter = LocalStore.setPersonalBest(nickname, score);

      if (!this.uid || !navigator.onLine) {
        this._setStatus('OFFLINE');
        return {
          personalBest: Math.max(bestBeforeRun, localAfter),
          isNewBest: score > bestBeforeRun
        };
      }

      const userRef = doc(db, 'leaderboard', this.uid);
      try {
        const cloudBest = await runTransaction(db, async (transaction) => {
          const snap = await transaction.get(userRef);
          const existingScore = snap.exists() ? Number(snap.data().bestScore || 0) : -1;

          if (score > existingScore) {
            transaction.set(userRef, {
              playerName: nickname,
              bestScore: score,
              updatedAt: serverTimestamp()
            });
            return score;
          }
          return existingScore;
        });

        this._setStatus('CLOUD');
        const finalBest = Math.max(bestBeforeRun, cloudBest, localAfter);
        return {
          personalBest: finalBest,
          isNewBest: score > bestBeforeRun
        };
      } catch (err) {
        console.warn('Firestore score transaction failed, retaining local score:', err);
        this._setStatus('OFFLINE');
        return {
          personalBest: Math.max(bestBeforeRun, localAfter),
          isNewBest: score > bestBeforeRun
        };
      }
    }
  };

  // =========================================================================
  // Retro Web Audio Synthesizer
  // =========================================================================
  const SoundFX = {
    ctx: null,
    muted: LocalStore.getMuted(),

    ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },

    playTone(freqStart, freqEnd, duration, type = 'square', gainPeak = 0.12, delay = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
      }

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    },

    flap() {
      this.playTone(280, 540, 0.09, 'square', 0.08);
    },

    score() {
      this.playTone(660, 660, 0.07, 'square', 0.09, 0);
      this.playTone(990, 990, 0.12, 'square', 0.09, 0.065);
    },

    levelUp() {
      this.playTone(523, 523, 0.07, 'triangle', 0.12, 0);
      this.playTone(659, 659, 0.07, 'triangle', 0.12, 0.07);
      this.playTone(784, 784, 0.12, 'triangle', 0.12, 0.14);
    },

    hit() {
      this.playTone(190, 55, 0.24, 'sawtooth', 0.14);
    }
  };

  // =========================================================================
  // DOM References
  // =========================================================================
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const hudNicknameEl = document.getElementById('hudNickname');
  const hudBestEl = document.getElementById('hudBest');
  const changePlayerBtn = document.getElementById('changePlayerBtn');
  const muteBtn = document.getElementById('muteBtn');
  const muteIconEl = document.getElementById('muteIcon');
  const muteLabelEl = document.getElementById('muteLabel');

  const liveHudEl = document.getElementById('liveHud');
  const liveScoreEl = document.getElementById('liveScore');
  const liveLevelEl = document.getElementById('liveLevel');

  const nicknameOverlay = document.getElementById('nicknameOverlay');
  const nicknameForm = document.getElementById('nicknameForm');
  const nicknameInput = document.getElementById('nicknameInput');
  const nicknameError = document.getElementById('nicknameError');

  const startOverlay = document.getElementById('startOverlay');
  const startPlayerName = document.getElementById('startPlayerName');
  const startBtn = document.getElementById('startBtn');

  const gameOverOverlay = document.getElementById('gameOverOverlay');
  const medalBadgeEl = document.getElementById('medalBadge');
  const medalIconEl = document.getElementById('medalIcon');
  const medalNameEl = document.getElementById('medalName');
  const medalHintEl = document.getElementById('medalHint');
  const finalScoreEl = document.getElementById('finalScore');
  const finalBestEl = document.getElementById('finalBest');
  const finalLevelEl = document.getElementById('finalLevel');
  const newBestTagEl = document.getElementById('newBestTag');
  const restartBtn = document.getElementById('restartBtn');
  const switchPlayerBtn = document.getElementById('switchPlayerBtn');

  const leaderboardListEl = document.getElementById('leaderboardList');
  const leaderboardSubtitleEl = document.getElementById('leaderboardSubtitle');
  const connectionStatusBadgeEl = document.getElementById('connectionStatusBadge');

  // =========================================================================
  // Game State
  // =========================================================================
  const STATES = {
    NICKNAME: 'nickname',
    READY: 'ready',
    PLAYING: 'playing',
    GAMEOVER: 'gameover'
  };

  const game = {
    state: STATES.NICKNAME,
    nickname: '',
    personalBest: 0,
    score: 0,
    level: 1,
    groundOffset: 0,
    cloudOffset: 0,
    cityOffset: 0,
    shakeTimer: 0,
    flashTimer: 0,
    bird: {
      y: PLAYABLE_HEIGHT * 0.45,
      vy: 0,
      rotation: 0,
      wingPhase: 0
    },
    pipes: [],
    popups: [],
    lastTime: 0
  };

  // =========================================================================
  // UI Sync Helpers
  // =========================================================================
  function updateMuteUI() {
    muteBtn.setAttribute('aria-pressed', String(SoundFX.muted));
    muteBtn.classList.toggle('muted', SoundFX.muted);
    muteIconEl.textContent = SoundFX.muted ? '🔇' : '🔊';
    muteLabelEl.textContent = SoundFX.muted ? 'MUTED' : 'SFX ON';
  }

  function updatePlayerHUD() {
    hudNicknameEl.textContent = game.nickname || '---';
    startPlayerName.textContent = game.nickname || '---';
    hudBestEl.textContent = String(game.personalBest);
  }

  function updateConnectionUI(status) {
    const isCloud = status === 'CLOUD';
    connectionStatusBadgeEl.textContent = isCloud ? 'CLOUD' : 'OFFLINE';
    connectionStatusBadgeEl.classList.toggle('cloud', isCloud);
    connectionStatusBadgeEl.classList.toggle('offline', !isCloud);
    leaderboardSubtitleEl.textContent = isCloud
      ? 'Top 10 global players (live)'
      : 'Offline mode — local gameplay active';
  }

  function showOnlyOverlay(targetOverlay) {
    nicknameOverlay.classList.toggle('hidden', targetOverlay !== nicknameOverlay);
    startOverlay.classList.toggle('hidden', targetOverlay !== startOverlay);
    gameOverOverlay.classList.toggle('hidden', targetOverlay !== gameOverOverlay);
    liveHudEl.classList.toggle('hidden', game.state !== STATES.PLAYING);
  }

  function renderLeaderboard(entries = CloudScoreService.leaderboardEntries) {
    leaderboardListEl.innerHTML = '';

    if (!entries || entries.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'lb-empty';
      empty.textContent = CloudScoreService.status === 'CLOUD'
        ? 'No global scores yet. Play a round to claim #1!'
        : 'Leaderboard unavailable offline. Local gameplay & personal best still work!';
      leaderboardListEl.appendChild(empty);
      return;
    }

    entries.forEach((entry, index) => {
      const li = document.createElement('li');
      const isCurrentUser = CloudScoreService.uid && entry.uid === CloudScoreService.uid;
      li.className = `lb-row${isCurrentUser ? ' is-current-player' : ''}`;

      const rankSpan = document.createElement('span');
      rankSpan.className = 'lb-rank';
      rankSpan.textContent = `#${index + 1}`;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'lb-name';
      nameSpan.textContent = entry.playerName;

      const medalTier = getMedalForScore(entry.bestScore);
      const medalSpan = document.createElement('span');
      medalSpan.className = `lb-medal ${medalTier.id}`;
      medalSpan.textContent = medalTier.id === 'none' ? '--' : medalTier.id.slice(0, 3).toUpperCase();

      const scoreSpan = document.createElement('span');
      scoreSpan.className = 'lb-score';
      scoreSpan.textContent = String(entry.bestScore);

      li.append(rankSpan, nameSpan, medalSpan, scoreSpan);
      leaderboardListEl.appendChild(li);
    });
  }

  // =========================================================================
  // Difficulty & Physics Helpers
  // =========================================================================
  function getDifficulty(score) {
    const speed = BASE_PIPE_SPEED + Math.min(score * 3.2, MAX_EXTRA_SPEED);
    const gap = Math.max(MIN_PIPE_GAP, BASE_PIPE_GAP - Math.floor(score * 0.75));
    const level = 1 + Math.floor(score / 5);
    return { speed, gap, level };
  }

  function spawnPipe(xPos) {
    const { gap } = getDifficulty(game.score);
    const margin = 56;
    const minTop = margin;
    const maxTop = PLAYABLE_HEIGHT - margin - gap;
    const topHeight = Math.floor(minTop + Math.random() * (maxTop - minTop));

    game.pipes.push({
      x: xPos,
      topHeight,
      bottomY: topHeight + gap,
      scored: false
    });
  }

  function resetRound() {
    game.score = 0;
    game.level = 1;
    game.pipes = [];
    game.popups = [];
    game.shakeTimer = 0;
    game.flashTimer = 0;
    game.bird.y = PLAYABLE_HEIGHT * 0.45;
    game.bird.vy = 0;
    game.bird.rotation = 0;
    liveScoreEl.textContent = '0';
    liveLevelEl.textContent = 'LVL 1';
  }

  function openNicknameScreen(prefill = true) {
    game.state = STATES.NICKNAME;
    nicknameError.textContent = '';
    nicknameInput.value = prefill ? game.nickname : '';
    showOnlyOverlay(nicknameOverlay);
    setTimeout(() => nicknameInput.focus(), 30);
  }

  function openReadyScreen() {
    resetRound();
    game.state = STATES.READY;
    showOnlyOverlay(startOverlay);
  }

  function startPlaying(withInitialFlap = true) {
    resetRound();
    game.state = STATES.PLAYING;
    showOnlyOverlay(null);
    spawnPipe(CANVAS_WIDTH + 90);
    if (withInitialFlap) {
      flapBird();
    }
  }

  function flapBird() {
    if (game.state !== STATES.PLAYING) return;
    game.bird.vy = FLAP_VELOCITY;
    SoundFX.flap();
  }

  async function triggerGameOver() {
    if (game.state === STATES.GAMEOVER) return;
    game.state = STATES.GAMEOVER;
    game.shakeTimer = 0.25;
    game.flashTimer = 0.16;
    SoundFX.hit();

    const currentScore = game.score;
    const isLocallyNewBest = currentScore > game.personalBest;
    const optimisticBest = Math.max(game.personalBest, currentScore);

    const medal = getMedalForScore(currentScore);
    medalBadgeEl.className = `medal-badge ${medal.id}`;
    medalIconEl.textContent = medal.icon;
    medalNameEl.textContent = medal.name;
    medalHintEl.textContent = getNextMedalHint(currentScore);

    finalScoreEl.textContent = String(currentScore);
    finalBestEl.textContent = String(optimisticBest);
    finalLevelEl.textContent = String(game.level);
    newBestTagEl.classList.toggle('hidden', !isLocallyNewBest);

    showOnlyOverlay(gameOverOverlay);

    const result = await CloudScoreService.recordScore(game.nickname, currentScore, game.personalBest);
    game.personalBest = result.personalBest;
    updatePlayerHUD();
    finalBestEl.textContent = String(game.personalBest);
    newBestTagEl.classList.toggle('hidden', !result.isNewBest);
  }

  // =========================================================================
  // Update & Collision
  // =========================================================================
  function update(dt) {
    if (game.shakeTimer > 0) game.shakeTimer = Math.max(0, game.shakeTimer - dt);
    if (game.flashTimer > 0) game.flashTimer = Math.max(0, game.flashTimer - dt);

    game.bird.wingPhase += dt * (game.state === STATES.PLAYING ? 14 : 7);

    if (game.state === STATES.READY || game.state === STATES.NICKNAME) {
      game.groundOffset = (game.groundOffset + 85 * dt) % 24;
      game.cloudOffset = (game.cloudOffset + 18 * dt) % CANVAS_WIDTH;
      game.cityOffset = (game.cityOffset + 32 * dt) % 120;
      game.bird.y = PLAYABLE_HEIGHT * 0.45 + Math.sin(performance.now() / 240) * 8;
      game.bird.rotation = 0;
      return;
    }

    if (game.state !== STATES.PLAYING) {
      return;
    }

    const { speed, level } = getDifficulty(game.score);
    game.groundOffset = (game.groundOffset + speed * dt) % 24;
    game.cloudOffset = (game.cloudOffset + 22 * dt) % CANVAS_WIDTH;
    game.cityOffset = (game.cityOffset + speed * 0.22 * dt) % 120;

    // Bird physics
    game.bird.vy = Math.min(MAX_FALL_SPEED, game.bird.vy + GRAVITY * dt);
    game.bird.y += game.bird.vy * dt;

    const targetRot = game.bird.vy < 0
      ? -0.42
      : Math.min(Math.PI / 2.2, (game.bird.vy / MAX_FALL_SPEED) * 1.15);
    game.bird.rotation += (targetRot - game.bird.rotation) * Math.min(1, dt * 12);

    // Ceiling & ground check
    if (game.bird.y - BIRD_RADIUS < 0) {
      game.bird.y = BIRD_RADIUS;
      game.bird.vy = 0;
    }

    if (game.bird.y + BIRD_RADIUS >= PLAYABLE_HEIGHT) {
      game.bird.y = PLAYABLE_HEIGHT - BIRD_RADIUS;
      triggerGameOver();
      return;
    }

    // Pipes update & spawning
    for (let i = game.pipes.length - 1; i >= 0; i--) {
      const pipe = game.pipes[i];
      pipe.x -= speed * dt;

      if (!pipe.scored && pipe.x + PIPE_WIDTH < BIRD_X) {
        pipe.scored = true;
        game.score += 1;
        liveScoreEl.textContent = String(game.score);

        const nextDiff = getDifficulty(game.score);
        if (nextDiff.level > game.level) {
          game.level = nextDiff.level;
          liveLevelEl.textContent = `LVL ${game.level}`;
          SoundFX.levelUp();
          game.popups.push({ x: BIRD_X, y: game.bird.y - 28, text: `LVL ${game.level}!`, life: 0.9, color: '#ffd166' });
        } else {
          SoundFX.score();
          game.popups.push({ x: BIRD_X, y: game.bird.y - 24, text: '+1', life: 0.55, color: '#ffffff' });
        }
      }

      const hitRadius = BIRD_RADIUS - 2;
      if (BIRD_X + hitRadius > pipe.x && BIRD_X - hitRadius < pipe.x + PIPE_WIDTH) {
        if (game.bird.y - hitRadius < pipe.topHeight || game.bird.y + hitRadius > pipe.bottomY) {
          triggerGameOver();
          return;
        }
      }

      if (pipe.x + PIPE_WIDTH < -20) {
        game.pipes.splice(i, 1);
      }
    }

    const lastPipe = game.pipes[game.pipes.length - 1];
    if (!lastPipe || (CANVAS_WIDTH - lastPipe.x) >= PIPE_SPACING_PX) {
      spawnPipe(CANVAS_WIDTH + 20);
    }

    for (let i = game.popups.length - 1; i >= 0; i--) {
      const p = game.popups[i];
      p.y -= 36 * dt;
      p.life -= dt;
      if (p.life <= 0) game.popups.splice(i, 1);
    }

    if (level !== game.level) {
      game.level = level;
      liveLevelEl.textContent = `LVL ${game.level}`;
    }
  }

  // =========================================================================
  // Rendering
  // =========================================================================
  function drawSkyAndParallax() {
    const grad = ctx.createLinearGradient(0, 0, 0, PLAYABLE_HEIGHT);
    grad.addColorStop(0, '#1a6ea8');
    grad.addColorStop(0.65, '#4ec0ca');
    grad.addColorStop(1, '#9be7eb');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CANVAS_WIDTH, PLAYABLE_HEIGHT);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (let i = 0; i < 4; i++) {
      const cx = ((i * 140 - game.cloudOffset + CANVAS_WIDTH * 2) % (CANVAS_WIDTH + 100)) - 60;
      const cy = 70 + (i % 2) * 44;
      ctx.fillRect(cx, cy, 52, 16);
      ctx.fillRect(cx + 10, cy - 10, 30, 12);
    }

    ctx.fillStyle = '#6db8c4';
    const baseLine = PLAYABLE_HEIGHT;
    for (let x = -game.cityOffset; x < CANVAS_WIDTH + 120; x += 60) {
      ctx.fillRect(x, baseLine - 58, 26, 58);
      ctx.fillRect(x + 28, baseLine - 82, 22, 82);
    }
  }

  function drawPipe(pipe) {
    const lipHeight = 22;
    const lipOverhang = 4;

    const drawSegment = (x, y, w, h, isTop) => {
      if (h <= 0) return;
      ctx.fillStyle = '#5dbb36';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#8ee359';
      ctx.fillRect(x + 6, y, 8, h);
      ctx.fillStyle = '#3c8521';
      ctx.fillRect(x + w - 12, y, 12, h);

      ctx.strokeStyle = '#1b3d0d';
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);

      const capY = isTop ? y + h - lipHeight : y;
      ctx.fillStyle = '#6fd145';
      ctx.fillRect(x - lipOverhang, capY, w + lipOverhang * 2, lipHeight);
      ctx.fillStyle = '#9bf06a';
      ctx.fillRect(x - lipOverhang + 6, capY + 2, 10, lipHeight - 4);
      ctx.strokeRect(x - lipOverhang, capY, w + lipOverhang * 2, lipHeight);
    };

    drawSegment(pipe.x, 0, PIPE_WIDTH, pipe.topHeight, true);
    drawSegment(pipe.x, pipe.bottomY, PIPE_WIDTH, PLAYABLE_HEIGHT - pipe.bottomY, false);
  }

  function drawGround() {
    ctx.fillStyle = '#ded895';
    ctx.fillRect(0, PLAYABLE_HEIGHT, CANVAS_WIDTH, GROUND_HEIGHT);

    ctx.fillStyle = '#73bf2e';
    ctx.fillRect(0, PLAYABLE_HEIGHT, CANVAS_WIDTH, 18);

    ctx.fillStyle = '#55961b';
    for (let x = -game.groundOffset; x < CANVAS_WIDTH + 24; x += 24) {
      ctx.fillRect(x, PLAYABLE_HEIGHT + 4, 12, 10);
    }

    ctx.strokeStyle = '#2d4f10';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, PLAYABLE_HEIGHT);
    ctx.lineTo(CANVAS_WIDTH, PLAYABLE_HEIGHT);
    ctx.stroke();
  }

  function drawBird() {
    ctx.save();
    ctx.translate(BIRD_X, game.bird.y);
    ctx.rotate(game.bird.rotation);

    ctx.fillStyle = '#ffd166';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, BIRD_RADIUS + 2, BIRD_RADIUS - 1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fff1b8';
    ctx.beginPath();
    ctx.ellipse(-2, 4, 9, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    const wingY = Math.sin(game.bird.wingPhase) * 3;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(-5, 1 + wingY, 8, 5, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(6, -4, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(8, -4, 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ef476f';
    ctx.beginPath();
    ctx.moveTo(11, -1);
    ctx.lineTo(22, 2);
    ctx.lineTo(11, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  function drawPopups() {
    ctx.font = 'bold 16px "Courier New", monospace';
    ctx.textAlign = 'center';
    for (const p of game.popups) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.4));
      ctx.fillStyle = '#000';
      ctx.fillText(p.text, p.x + 2, p.y + 2);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.save();
    if (game.shakeTimer > 0) {
      const mag = 5 * (game.shakeTimer / 0.25);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    drawSkyAndParallax();
    for (const pipe of game.pipes) {
      drawPipe(pipe);
    }
    drawGround();
    drawBird();
    drawPopups();

    if (game.flashTimer > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${game.flashTimer * 3.5})`;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    }
    ctx.restore();
  }

  function gameLoop(timestamp) {
    if (!game.lastTime) game.lastTime = timestamp;
    const dt = Math.min((timestamp - game.lastTime) / 1000, 0.05);
    game.lastTime = timestamp;

    update(dt);
    render();
    requestAnimationFrame(gameLoop);
  }

  // =========================================================================
  // Event Handlers
  // =========================================================================
  nicknameForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = nicknameInput.value.trim();
    if (!raw) {
      nicknameError.textContent = 'Please enter a nickname (1-12 chars).';
      nicknameInput.focus();
      return;
    }

    game.nickname = LocalStore.setNickname(raw);
    game.personalBest = Math.max(game.personalBest, LocalStore.getPersonalBest(game.nickname));
    updatePlayerHUD();
    openReadyScreen();
  });

  startBtn.addEventListener('click', () => startPlaying(true));
  restartBtn.addEventListener('click', () => startPlaying(true));
  changePlayerBtn.addEventListener('click', () => openNicknameScreen(true));
  switchPlayerBtn.addEventListener('click', () => openNicknameScreen(true));

  muteBtn.addEventListener('click', () => {
    SoundFX.muted = !SoundFX.muted;
    LocalStore.setMuted(SoundFX.muted);
    updateMuteUI();
  });

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (game.state === STATES.READY) {
      startPlaying(true);
    } else if (game.state === STATES.PLAYING) {
      flapBird();
    }
  });

  window.addEventListener('keydown', (e) => {
    const isTyping = document.activeElement === nicknameInput;
    if (isTyping) return;

    if (e.code === 'KeyM') {
      SoundFX.muted = !SoundFX.muted;
      LocalStore.setMuted(SoundFX.muted);
      updateMuteUI();
      return;
    }

    const isFlapKey = e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW';
    const isConfirmKey = e.code === 'Enter';

    if (isFlapKey) {
      e.preventDefault();
      if (e.repeat) return;
      if (game.state === STATES.READY || game.state === STATES.GAMEOVER) {
        startPlaying(true);
      } else if (game.state === STATES.PLAYING) {
        flapBird();
      }
    } else if (isConfirmKey && (game.state === STATES.READY || game.state === STATES.GAMEOVER)) {
      e.preventDefault();
      startPlaying(true);
    }
  });

  // =========================================================================
  // Initialization
  // =========================================================================
  function init() {
    updateMuteUI();
    updateConnectionUI('OFFLINE');

    game.nickname = LocalStore.getNickname();
    game.personalBest = LocalStore.getPersonalBest(game.nickname);
    updatePlayerHUD();
    renderLeaderboard([]);

    CloudScoreService.init({
      onStatusChange: (status) => {
        updateConnectionUI(status);
        renderLeaderboard(CloudScoreService.leaderboardEntries);
      },
      onLeaderboardUpdate: (entries) => {
        renderLeaderboard(entries);
      },
      onUserBestLoaded: (cloudBest) => {
        if (cloudBest > game.personalBest) {
          game.personalBest = cloudBest;
          if (game.nickname) {
            LocalStore.setPersonalBest(game.nickname, cloudBest);
          }
          updatePlayerHUD();
        }
      }
    });

    if (game.nickname) {
      openReadyScreen();
    } else {
      openNicknameScreen(false);
    }

    requestAnimationFrame(gameLoop);
  }

  init();
})();
