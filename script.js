'use strict';

import {
  initAuth, isReady, signUp, signIn, signOut,
  saveScore, fetchBestScore, displayName
} from './supabase.js';

/* ── 상수 ───────────────────────────────────────────── */

const COLS = 10;
const ROWS = 20;
const BLOCK = 30;

// 각 조각은 회전시키기 쉽도록 정사각 행렬로 둔다
const SHAPES = {
  I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
  L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
  O: [[1, 1], [1, 1]],
  S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
  T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]]
};

// 조각별 색은 테트리스 표준 색상(hue)을 유지하고 값만 Material 팔레트로 옮겼다.
// fill = Material 500, edge = 같은 계열 700.
// 흰 보드 위에서는 반투명 흰색 테두리로는 밝은 조각(노랑·하늘)의 윤곽이 사라지므로
// 같은 계열의 어두운 톤으로 테두리를 그린다.
const COLORS = {
  I: { fill: '#00BCD4', edge: '#0097A7' }, // Cyan
  J: { fill: '#2196F3', edge: '#1976D2' }, // Blue
  L: { fill: '#FF9800', edge: '#F57C00' }, // Orange
  O: { fill: '#FFEB3B', edge: '#F57F17' }, // Yellow (테두리는 900 — 700은 흰 보드 위에서 너무 흐림)
  S: { fill: '#4CAF50', edge: '#388E3C' }, // Green
  T: { fill: '#9C27B0', edge: '#7B1FA2' }, // Purple
  Z: { fill: '#F44336', edge: '#D32F2F' }  // Red
};

const GRID_LINE = '#EEEEEE'; // Grey 200. 흰 보드 위에서 너무 튀지 않게.

// 한 번에 지운 줄 수(1~4)별 기본 점수. 현재 레벨을 곱해서 준다.
const LINE_SCORE = [0, 100, 300, 500, 800];

const DAS = 150;               // 좌우 키를 누르고 자동 반복이 시작되기까지(ms)
const ARR = 50;                // 자동 반복 중 한 칸 이동 간격(ms)
const SOFT_DROP_INTERVAL = 50; // ↓를 누르고 있을 때 한 칸 내려가는 간격(ms)
const MAX_DELTA = 100;         // 탭 전환 등으로 프레임이 밀렸을 때 한 번에 처리할 상한(ms)

/* ── DOM ────────────────────────────────────────────── */

const boardCanvas = document.getElementById('board');
const boardCtx = boardCanvas.getContext('2d');
const nextCanvas = document.getElementById('next');
const nextCtx = nextCanvas.getContext('2d');

const scoreEl = document.getElementById('score');
const linesEl = document.getElementById('lines');
const levelEl = document.getElementById('level');
const overlayEl = document.getElementById('overlay');
const overlayTitleEl = document.getElementById('overlay-title');
const overlayScoreEl = document.getElementById('overlay-score');
const overlayTextEl = document.getElementById('overlay-text');
const restartButton = document.getElementById('restart');
const soundButton = document.getElementById('sound');
const bestEl = document.getElementById('best');
const overlaySaveEl = document.getElementById('overlay-save');

const authEl = document.getElementById('auth');
const authFormEl = document.getElementById('auth-form');
const authEmailEl = document.getElementById('auth-email');
const authPasswordEl = document.getElementById('auth-password');
const authSignupButton = document.getElementById('auth-signup');
const authAccountEl = document.getElementById('auth-account');
const authNameEl = document.getElementById('auth-name');
const authSignoutButton = document.getElementById('auth-signout');
const authMessageEl = document.getElementById('auth-message');

/* ── 게임 상태 ──────────────────────────────────────── */

let board;       // ROWS x COLS. 빈칸은 null, 채워진 칸은 조각 종류('I','T',...)
let current;     // 지금 떨어지는 조각 { type, shape, x, y }
let nextType;    // 다음에 나올 조각 종류
let bag = [];    // 7-bag에서 아직 안 뽑은 조각들
let score;
let lines;
let level;
let paused;
let gameOver;

let dropCounter;      // 마지막 낙하 이후 지난 시간(ms)
let softDropCounter;  // ↓ 누르고 있을 때 쓰는 별도 타이머
let lastTime = null;

// 좌우 이동은 브라우저 기본 키 반복에 맡기지 않고 직접 관리한다.
// (기본 반복은 첫 지연이 OS 설정에 따라 달라져 조작감이 들쭉날쭉하다)
const held = { left: false, right: false, down: false };
let moveDir = 0;   // -1 왼쪽, 0 없음, 1 오른쪽
let moveTimer = 0; // 다음 자동 이동까지 남은 시간(ms)

/* ── 조각 뽑기 (7-bag) ──────────────────────────────── */

// 7종을 한 묶음으로 섞어서 하나씩 꺼낸다. 같은 조각만 계속 나오는 일을 막는다.
function nextFromBag() {
  if (bag.length === 0) {
    bag = Object.keys(SHAPES);
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
  }
  return bag.pop();
}

function createPiece(type) {
  const shape = SHAPES[type].map(row => row.slice());
  return {
    type,
    shape,
    x: Math.floor((COLS - shape.length) / 2),
    y: 0
  };
}

/* ── 규칙 (DOM을 건드리지 않는 순수 함수) ───────────── */

function createBoard() {
  const rows = [];
  for (let y = 0; y < ROWS; y++) {
    rows.push(new Array(COLS).fill(null));
  }
  return rows;
}

// 조각을 (x, y)에 놨을 때 벽·바닥·쌓인 블록과 겹치는지
function collides(shape, x, y) {
  for (let row = 0; row < shape.length; row++) {
    for (let col = 0; col < shape[row].length; col++) {
      if (!shape[row][col]) continue;

      const boardX = x + col;
      const boardY = y + row;

      if (boardX < 0 || boardX >= COLS || boardY >= ROWS) return true;
      if (boardY >= 0 && board[boardY][boardX]) return true;
    }
  }
  return false;
}

// 시계 방향 90도
function rotate(shape) {
  const size = shape.length;
  const result = [];
  for (let row = 0; row < size; row++) {
    result.push(new Array(size).fill(0));
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      result[x][size - 1 - y] = shape[y][x];
    }
  }
  return result;
}

// 지금 조각을 보드에 고정한다
function merge() {
  for (let row = 0; row < current.shape.length; row++) {
    for (let col = 0; col < current.shape[row].length; col++) {
      if (!current.shape[row][col]) continue;

      const boardY = current.y + row;
      const boardX = current.x + col;
      if (boardY >= 0) board[boardY][boardX] = current.type;
    }
  }
}

// 꽉 찬 줄을 지우고 위 줄을 내린다. 지운 줄 수를 돌려준다.
function clearLines() {
  let cleared = 0;

  for (let y = ROWS - 1; y >= 0; y--) {
    if (!board[y].every(cell => cell !== null)) continue;

    board.splice(y, 1);
    board.unshift(new Array(COLS).fill(null));
    cleared++;
    y++; // 위 줄이 이 자리로 내려왔으니 같은 인덱스를 다시 검사한다
  }

  return cleared;
}

function dropInterval() {
  return Math.max(100, 1000 - (level - 1) * 90);
}

/* ── 조작 ───────────────────────────────────────────── */

function move(dx) {
  if (collides(current.shape, current.x + dx, current.y)) return false;
  current.x += dx;
  return true;
}

function rotateCurrent() {
  const rotated = rotate(current.shape);
  // 회전 후 벽이나 블록에 걸리면 좌우로 조금씩 밀어서 넣어 본다
  const kicks = [0, -1, 1, -2, 2];

  for (const kick of kicks) {
    if (!collides(rotated, current.x + kick, current.y)) {
      current.shape = rotated;
      current.x += kick;
      return;
    }
  }
}

// 한 칸 내린다. 내려갔으면 true, 더 못 내려가 고정했으면 false.
function softDrop() {
  if (!collides(current.shape, current.x, current.y + 1)) {
    current.y++;
    dropCounter = 0;
    return true;
  }
  lockPiece();
  return false;
}

function hardDrop() {
  let dropped = 0;
  while (!collides(current.shape, current.x, current.y + 1)) {
    current.y++;
    dropped++;
  }
  score += dropped * 2;
  lockPiece();
}

function lockPiece() {
  merge();

  const cleared = clearLines();
  if (cleared > 0) {
    lines += cleared;
    score += LINE_SCORE[cleared] * level;
    level = Math.floor(lines / 10) + 1;
  }

  spawn();
  updateStats();
  dropCounter = 0;
  softDropCounter = 0;
}

function spawn() {
  current = createPiece(nextType);
  nextType = nextFromBag();
  drawNext();

  // 새 조각이 나올 자리가 이미 막혀 있으면 게임 오버
  if (collides(current.shape, current.x, current.y)) {
    gameOver = true;
    stopMusic();
    showOverlay('GAME OVER', 'R 키를 눌러 다시 시작', score);
    submitScore(); // 점수·라인·레벨은 이 시점에 이미 확정되어 있다
  }
}

/* ── 그리기 ─────────────────────────────────────────── */

function drawCell(ctx, x, y, type) {
  const { fill, edge } = COLORS[type];
  // 선 두께 2px가 중심 정렬로 그려지므로 1px 안쪽에서 시작해 칸 밖으로 새지 않게 한다
  const px = x * BLOCK + 1;
  const py = y * BLOCK + 1;
  const size = BLOCK - 2;

  ctx.fillStyle = fill;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2;

  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(px, py, size, size, 3);
    ctx.fill();
    ctx.stroke();
  } else {
    // roundRect를 지원하지 않는 브라우저에서는 각진 사각형으로 그린다
    ctx.fillRect(px, py, size, size);
    ctx.strokeRect(px, py, size, size);
  }
}

function drawGrid() {
  boardCtx.strokeStyle = GRID_LINE;
  boardCtx.lineWidth = 1;

  for (let x = 1; x < COLS; x++) {
    boardCtx.beginPath();
    boardCtx.moveTo(x * BLOCK + 0.5, 0);
    boardCtx.lineTo(x * BLOCK + 0.5, ROWS * BLOCK);
    boardCtx.stroke();
  }
  for (let y = 1; y < ROWS; y++) {
    boardCtx.beginPath();
    boardCtx.moveTo(0, y * BLOCK + 0.5);
    boardCtx.lineTo(COLS * BLOCK, y * BLOCK + 0.5);
    boardCtx.stroke();
  }
}

function draw() {
  boardCtx.clearRect(0, 0, boardCanvas.width, boardCanvas.height);
  drawGrid();

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (board[y][x]) drawCell(boardCtx, x, y, board[y][x]);
    }
  }

  if (!current) return;

  for (let row = 0; row < current.shape.length; row++) {
    for (let col = 0; col < current.shape[row].length; col++) {
      if (!current.shape[row][col]) continue;
      if (current.y + row < 0) continue;
      drawCell(boardCtx, current.x + col, current.y + row, current.type);
    }
  }
}

function drawNext() {
  nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);

  const shape = SHAPES[nextType];

  // 실제로 채워진 칸의 범위를 구해 미리보기 canvas 가운데에 맞춘다
  let minX = shape.length, maxX = -1, minY = shape.length, maxY = -1;
  for (let y = 0; y < shape.length; y++) {
    for (let x = 0; x < shape[y].length; x++) {
      if (!shape[y][x]) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }

  const offsetX = (nextCanvas.width - (maxX - minX + 1) * BLOCK) / 2;
  const offsetY = (nextCanvas.height - (maxY - minY + 1) * BLOCK) / 2;

  nextCtx.save();
  nextCtx.translate(offsetX - minX * BLOCK, offsetY - minY * BLOCK);
  for (let row = 0; row < shape.length; row++) {
    for (let col = 0; col < shape[row].length; col++) {
      if (shape[row][col]) drawCell(nextCtx, col, row, nextType);
    }
  }
  nextCtx.restore();
}

function updateStats() {
  scoreEl.textContent = score;
  linesEl.textContent = lines;
  levelEl.textContent = level;
}

// finalScore를 넘기면 다이얼로그에 점수를 크게 보여준다
function showOverlay(title, text, finalScore) {
  overlayTitleEl.textContent = title;
  overlayTextEl.textContent = text;

  if (finalScore === undefined) {
    overlayScoreEl.hidden = true;
  } else {
    overlayScoreEl.textContent = finalScore;
    overlayScoreEl.hidden = false;
  }

  overlayEl.hidden = false;
}

function hideOverlay() {
  overlayEl.hidden = true;
  overlaySaveEl.hidden = true;
}

/* ── 게임 루프 ──────────────────────────────────────── */

function loop(time) {
  if (lastTime === null) lastTime = time;
  // 프레임 수가 아니라 실제 경과 시간으로 재야 모니터 주사율과 무관하게 같은 속도가 나온다
  const delta = Math.min(time - lastTime, MAX_DELTA);
  lastTime = time;

  if (!paused && !gameOver) {
    // 좌우 자동 반복
    if (moveDir !== 0) {
      moveTimer -= delta;
      while (moveTimer <= 0) {
        move(moveDir);
        moveTimer += ARR;
      }
    }

    // ↓를 누르고 있는 동안 빠르게 내린다 (실제로 내려간 칸만 1점)
    if (held.down) {
      softDropCounter += delta;
      while (softDropCounter >= SOFT_DROP_INTERVAL) {
        softDropCounter -= SOFT_DROP_INTERVAL;
        if (softDrop()) {
          score += 1;
          updateStats();
        } else {
          break; // 고정됐으면 새 조각으로 넘어간다
        }
      }
    }

    // 자연 낙하
    dropCounter += delta;
    if (dropCounter > dropInterval()) softDrop();
  }

  draw();
  requestAnimationFrame(loop);
}

/* ── 입력 ───────────────────────────────────────────── */

function startMoving(dir) {
  moveDir = dir;
  move(dir);
  moveTimer = DAS;
}

function releaseKeys() {
  held.left = held.right = held.down = false;
  moveDir = 0;
}

document.addEventListener('keydown', event => {
  // 로그인 폼에 타이핑 중일 때 방향키·스페이스·r·p·m이 게임을 조작하면 안 된다
  if (event.target && event.target.closest && event.target.closest('input, button')) return;

  const key = event.key;

  ensureMusic(); // 첫 키 입력이 곧 오디오 재생 허가다

  if (key === 'm' || key === 'M') {
    toggleMusic();
    return;
  }

  if (key === 'r' || key === 'R') {
    startGame();
    return;
  }

  if (key === 'p' || key === 'P') {
    if (gameOver) return;
    paused = !paused;
    if (paused) {
      suspendMusic();
      showOverlay('PAUSED', 'P 키를 눌러 계속하기');
    } else {
      resumeMusic();
      hideOverlay();
    }
    return;
  }

  if (gameOver || paused) return;

  switch (key) {
    case 'ArrowLeft':
      held.left = true;
      if (!event.repeat) startMoving(-1);
      break;
    case 'ArrowRight':
      held.right = true;
      if (!event.repeat) startMoving(1);
      break;
    case 'ArrowDown':
      if (!held.down) {
        held.down = true;
        softDropCounter = 0;
        if (softDrop()) {
          score += 1;
          updateStats();
        }
      }
      break;
    case 'ArrowUp':
      if (!event.repeat) rotateCurrent();
      break;
    case ' ':
      if (!event.repeat) {
        hardDrop();
        updateStats();
      }
      break;
    default:
      return;
  }

  event.preventDefault(); // 방향키·스페이스로 페이지가 스크롤되지 않게
});

document.addEventListener('keyup', event => {
  switch (event.key) {
    case 'ArrowLeft':
      held.left = false;
      // 반대 키를 아직 누르고 있으면 그쪽으로 이어서 움직인다
      if (moveDir === -1) {
        moveDir = held.right ? 1 : 0;
        moveTimer = DAS;
      }
      break;
    case 'ArrowRight':
      held.right = false;
      if (moveDir === 1) {
        moveDir = held.left ? -1 : 0;
        moveTimer = DAS;
      }
      break;
    case 'ArrowDown':
      held.down = false;
      break;
  }
});

// 탭을 벗어나면 keyup을 못 받아 키가 눌린 채로 남는다
window.addEventListener('blur', releaseKeys);

restartButton.addEventListener('click', () => {
  ensureMusic();
  startGame();
  restartButton.blur(); // 이후 Space 입력이 버튼으로 가지 않게
});

soundButton.addEventListener('click', () => {
  toggleMusic();
  soundButton.blur();
});


/* ── BGM: 코로베이니키 (1861년 러시아 민요, 퍼블릭 도메인) ──
   오디오 파일 없이 Web Audio API로 직접 합성한다. */

const NOTE_OFFSET = {
  C: -9, 'C#': -8, D: -7, 'D#': -6, E: -5, F: -4,
  'F#': -3, G: -2, 'G#': -1, A: 0, 'A#': 1, B: 2
};

// 음 이름 → 주파수 (A4 = 440Hz 기준 평균율)
function noteFreq(name) {
  const [, pitch, octave] = /^([A-G]#?)(\d)$/.exec(name);
  return 440 * Math.pow(2, (NOTE_OFFSET[pitch] + (Number(octave) - 4) * 12) / 12);
}

// [음 이름, 박자]. 4분음표 = 1, 8분음표 = 0.5, 2분음표 = 2, 점4분음표 = 1.5, 'R' = 쉼표
const MELODY_A = [
  ['E5', 1], ['B4', .5], ['C5', .5], ['D5', 1], ['C5', .5], ['B4', .5],
  ['A4', 1], ['A4', .5], ['C5', .5], ['E5', 1], ['D5', .5], ['C5', .5],
  ['B4', 1.5], ['C5', .5], ['D5', 1], ['E5', 1],
  ['C5', 1], ['A4', 1], ['A4', 1], ['R', 1],
  ['D5', 1.5], ['F5', .5], ['A5', 1], ['G5', .5], ['F5', .5],
  ['E5', 1.5], ['C5', .5], ['E5', 1], ['D5', .5], ['C5', .5],
  ['B4', 1], ['B4', .5], ['C5', .5], ['D5', 1], ['E5', 1],
  ['C5', 1], ['A4', 1], ['A4', 1], ['R', 1]
];

const MELODY_B = [
  ['E5', 2], ['C5', 2],
  ['D5', 2], ['B4', 2],
  ['C5', 2], ['A4', 2],
  ['G#4', 2], ['B4', 2],
  ['E5', 2], ['C5', 2],
  ['D5', 2], ['B4', 2],
  ['C5', 1], ['E5', 1], ['A5', 2],
  ['G#5', 2], ['R', 2]
];

// 마디별 코드의 근음. 베이스가 1박·3박에 근음과 5도를 짚는다.
const BASS_A = ['E2', 'A2', 'E2', 'A2', 'D2', 'A2', 'E2', 'A2'];
const BASS_B = ['A2', 'G2', 'A2', 'E2', 'A2', 'G2', 'A2', 'E2'];

// 한 바퀴 = A 파트 2회 + B 파트 1회 (24마디 / 96박)
const MELODY = [...MELODY_A, ...MELODY_A, ...MELODY_B];
const BASS = [...BASS_A, ...BASS_A, ...BASS_B];
const SONG_BEATS = 96;
const BEATS_PER_BAR = 4;

let audioCtx = null;
let masterGain = null;
let musicBus = null;      // 지금 재생 세션의 게인 노드. 끊을 때 이것만 disconnect 한다
let loopTimer = null;
let songEndTime = 0;      // 지금까지 예약해 둔 곡이 끝나는 오디오 시각
let musicEnabled = true;  // 사용자가 켜 둔 상태인지
let musicStarted = false; // 실제로 재생 중인지

// 레벨이 오르면 곡도 조금 빨라진다
function currentBpm() {
  return Math.min(200, 140 + (level - 1) * 4);
}

// 음 하나를 예약한다. 엔벨로프가 없으면 음 경계에서 클릭 노이즈가 난다.
function playTone(freq, start, duration, type, peak) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  const attack = Math.min(0.015, duration / 3);

  osc.type = type;
  osc.frequency.value = freq;

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain).connect(musicBus);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

// 한 바퀴 전체를 오디오 시계에 미리 예약하고, 끝나는 시각을 돌려준다.
// setInterval로 한 음씩 울리면 타이머 지터 때문에 박자가 흔들린다.
function scheduleSong(startTime) {
  const beat = 60 / currentBpm();

  let t = startTime;
  for (const [name, beats] of MELODY) {
    // 박자의 90%만 울려서 살짝 끊어 준다(스타카토)
    if (name !== 'R') playTone(noteFreq(name), t, beats * beat * 0.9, 'square', 0.6);
    t += beats * beat;
  }

  BASS.forEach((root, bar) => {
    const barStart = startTime + bar * BEATS_PER_BAR * beat;
    const rootFreq = noteFreq(root);
    playTone(rootFreq, barStart, beat * 1.4, 'triangle', 0.4);
    playTone(rootFreq * Math.pow(2, 7 / 12), barStart + 2 * beat, beat * 1.4, 'triangle', 0.4);
  });

  return startTime + SONG_BEATS * beat;
}

function armLoopTimer() {
  clearTimeout(loopTimer);
  const wait = (songEndTime - audioCtx.currentTime - 0.2) * 1000;
  loopTimer = setTimeout(scheduleLoop, Math.max(wait, 20));
}

function scheduleLoop() {
  songEndTime = scheduleSong(songEndTime);
  armLoopTimer();
}

function startMusic() {
  if (!musicEnabled || paused || gameOver) return;

  if (!audioCtx) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return; // Web Audio 미지원 브라우저면 조용히 넘어간다
    audioCtx = new AudioCtor();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.2; // BGM이 조작음보다 커지지 않게 낮게 잡는다
    masterGain.connect(audioCtx.destination);
  }

  stopMusic();
  audioCtx.resume();

  musicBus = audioCtx.createGain();
  musicBus.connect(masterGain);

  songEndTime = audioCtx.currentTime + 0.1;
  scheduleLoop();
  musicStarted = true;
}

// 예약해 둔 오실레이터를 하나씩 stop() 하지 않고 세션 게인 노드를 끊어 한 번에 정리한다
function stopMusic() {
  clearTimeout(loopTimer);
  loopTimer = null;
  if (musicBus) {
    musicBus.disconnect();
    musicBus = null;
  }
  musicStarted = false;
}

// 일시정지: 오디오 시계를 멈추면 예약된 음도 같이 멈춘다
function suspendMusic() {
  if (!musicStarted) return;
  clearTimeout(loopTimer);
  loopTimer = null;
  audioCtx.suspend();
}

function resumeMusic() {
  if (!musicStarted) return;
  audioCtx.resume().then(armLoopTimer);
}

// 브라우저는 사용자 조작 전에는 소리를 내지 못하게 막는다.
// 그래서 AudioContext를 페이지 로드가 아니라 첫 조작 시점에 만든다.
function ensureMusic() {
  if (musicEnabled && !musicStarted && !paused && !gameOver) startMusic();
}

function toggleMusic() {
  musicEnabled = !musicEnabled;
  updateSoundButton();
  if (musicEnabled) {
    startMusic();
  } else {
    stopMusic();
  }
}

function updateSoundButton() {
  soundButton.textContent = musicEnabled ? '🔊 BGM' : '🔇 BGM';
  soundButton.setAttribute('aria-pressed', String(musicEnabled));
}


/* ── 로그인과 점수 기록 ─────────────────────────── */

let currentUser = null;

function setAuthMessage(text, isError) {
  authMessageEl.textContent = text;
  authMessageEl.hidden = !text;
  authMessageEl.classList.toggle('is-error', Boolean(isError));
}

function setSaveMessage(text) {
  overlaySaveEl.textContent = text;
  overlaySaveEl.hidden = !text;
}

// Supabase가 돌려주는 메시지는 영어라 자주 나오는 것만 한글로 바꿔 준다
function authErrorText(error) {
  const message = (error && error.message) || '';
  if (/Invalid login credentials/i.test(message)) return '이메일 또는 비밀번호가 맞지 않습니다.';
  if (/User already registered/i.test(message)) return '이미 가입된 이메일입니다. 로그인해 주세요.';
  if (/Password should be at least/i.test(message)) return '비밀번호는 6자 이상이어야 합니다.';
  if (/Unable to validate email/i.test(message)) return '이메일 형식을 확인해 주세요.';
  return message || '요청을 처리하지 못했습니다.';
}

// 로그인/가입/로그아웃 중에는 버튼을 잠근다
async function runAuthAction(action) {
  const buttons = authEl.querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });
  setAuthMessage('');

  try {
    await action();
  } catch (error) {
    setAuthMessage(authErrorText(error), true);
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

function handleAuthChange(user) {
  currentUser = user;

  authFormEl.hidden = Boolean(user);
  authAccountEl.hidden = !user;
  if (user) {
    authNameEl.textContent = displayName(user);
    authPasswordEl.value = '';
  }

  refreshBest();
}

function refreshBest() {
  if (!isReady() || !currentUser) {
    bestEl.textContent = '-';
    return Promise.resolve();
  }

  return fetchBestScore()
    .then(best => { bestEl.textContent = best === null ? '-' : best; })
    .catch(error => {
      console.error('[supabase] 최고 점수를 불러오지 못했습니다.', error);
      bestEl.textContent = '-';
    });
}

// 게임 오버 시 한 판의 결과를 남긴다
function submitScore() {
  if (!isReady()) return;              // 라이브러리를 못 불러온 경우 조용히 넘어간다
  if (!currentUser) {
    setSaveMessage('로그인하면 기록이 저장됩니다');
    return;
  }

  const played = { score: score, lines: lines, level: level };
  setSaveMessage('기록 저장 중…');

  saveScore(played)
    .then(() => {
      setSaveMessage('기록 저장됨');
      return refreshBest();
    })
    .catch(error => {
      console.error('[supabase] 기록을 저장하지 못했습니다.', error);
      setSaveMessage('기록 저장 실패');
    });
}

authFormEl.addEventListener('submit', event => {
  event.preventDefault();
  runAuthAction(() => signIn(authEmailEl.value, authPasswordEl.value));
});

authSignupButton.addEventListener('click', () => {
  if (!authFormEl.reportValidity()) return; // type="button"이라 검사를 직접 부른다

  runAuthAction(async () => {
    const { needsEmailConfirm } = await signUp(authEmailEl.value, authPasswordEl.value);
    if (needsEmailConfirm) setAuthMessage('가입 확인 메일을 보냈습니다. 메일의 링크를 눌러 주세요.');
  });
});

authSignoutButton.addEventListener('click', () => {
  runAuthAction(() => signOut());
});

// CDN에서 라이브러리를 받아오므로 실패할 수 있다.
// 실패하면 로그인 영역을 숨긴 채로 두고 게임은 그대로 돌아간다.
initAuth(handleAuthChange).then(available => {
  if (available) {
    authEl.hidden = false;
  } else {
    console.warn('[supabase] 로그인 기능을 사용할 수 없습니다. 게임은 정상 동작합니다.');
  }
});

/* ── 시작 ───────────────────────────────────────────── */

function startGame() {
  board = createBoard();
  bag = [];
  score = 0;
  lines = 0;
  level = 1;
  paused = false;
  gameOver = false;
  dropCounter = 0;
  softDropCounter = 0;
  releaseKeys();

  nextType = nextFromBag();
  spawn();
  updateStats();
  hideOverlay();

  // audioCtx가 있다는 건 이미 사용자 조작이 있었다는 뜻이다. 곡을 처음부터 다시 시작한다.
  if (audioCtx) startMusic();
}

updateSoundButton();
startGame();
requestAnimationFrame(loop);
