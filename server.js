'use strict';
/* 台大校園感染躲貓貓 — multiplayer MVP server
* Zero external dependencies: Node built-in http + SSE + REST POST.
* In-memory rooms only (restart = rooms gone). See README.md for rules.
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Voice = require('./public/voice.js');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const REFERENCES_DIR = process.env.REFERENCES_DIR || path.join(__dirname, 'references');
const REFERENCE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];
function referencePhotoPath(checkpointId) {
  for (const ext of REFERENCE_EXTS) {
    const full = path.join(REFERENCES_DIR, checkpointId + ext);
    if (fs.existsSync(full)) return full;
  }
  return null;
}
// URL of the reference photo shown on the runner's mission card (angle
// guidance) and used for similarity; null when no photo installed yet.
function referencePhotoUrl(checkpointId) {
  return referencePhotoPath(checkpointId) ? '/api/references/' + checkpointId : null;
}

// Approximate real coordinates (lat, lng) on NTU campus.
const CHECKPOINTS = [
{ id: 'library', name: '總圖書館', lat: 25.017631, lng: 121.540100, photoGuide: '站在總圖前廣場，拍到建築正面'}, // 座標以參考照 GPS 校正（2026-12-17）
{ id: 'fuzhong', name: '椰林大道傅鐘', lat: 25.017131, lng: 121.536683, photoGuide: '拍到傅鐘本體＋椰林大道背景'},
{ id: 'lake', name: '醉月湖', lat: 25.020444, lng: 121.537217, photoGuide: '站在湖邊拍到湖面＋涼亭或對岸建築'},
{ id: 'farm', name: '舟山路農場', lat: 25.016522, lng: 121.540344, photoGuide: '拍到農場入口或溫室／田地'}, // 座標以參考照 GPS 校正（2026-12-17）
{ id: 'gym', name: '綜合體育館（新體）', lat: 25.021547, lng: 121.535897, photoGuide: '拍到體育館正面或招牌'},
{ id: 'oldgym', name: '舊體', lat: 25.019764, lng: 121.535897, photoGuide: '拍到舊體正面與草坪上的 NTU 字樣'}, // 2026-12-18 新增，座標以參考照 GPS 校正
{ id: 'eso', name: '工科海洋系館門口', lat: 25.017236, lng: 121.542481, photoGuide: '拍到系館門口或招牌'}, // 座標以參考照 GPS 校正（2026-12-17）
{ id: 'soclib', name: '社會科學院圖書館', lat: 25.019881, lng: 121.542375, photoGuide: '拍到圖書館入口或招牌'}, // 座標以參考照 GPS 校正（2026-12-17）
{ id: 'maingate', name: '台大校門口', lat: 25.016656, lng: 121.533675, photoGuide: '拍到校門口大門或「國立臺灣大學」字樣'},
{ id: 'crescent', name: '新月台', lat: 25.018311, lng: 121.533950, photoGuide: '拍到新月台本體或周邊地標'},
{ id: 'xinsheng', name: '新生教學館', lat: 25.019806, lng: 121.538269, photoGuide: '拍到教學館正面或招牌'},
{ id: 'law', name: '法律學院', lat: 25.020450, lng: 121.543494, photoGuide: '拍到法律學院建築正面或招牌'}, // 座標以參考照 GPS 校正（2026-12-17）
{ id: 'lixian', name: '禮賢樓', lat: 25.014308, lng: 121.537475, photoGuide: '拍到禮賢樓招牌'},
{ id: 'women9', name: '女九餐廳', lat: 25.019353, lng: 121.539428, photoGuide: '拍到女九餐廳正面或招牌／入口'}, // 座標以參考照 GPS 校正（2026-12-17）
{ id: 'women1', name: '大一女（女生第一宿舍）', lat: 25.014906, lng: 121.535142, photoGuide: '拍到宿舍建築正面、入口或招牌'},
{ id: 'greenhouse', name: '綠色小屋', lat: 25.015375, lng: 121.535828, photoGuide: '拍到綠色小屋建築正面、入口或招牌'},
{ id: 'mingda', name: '明達館', lat: 25.017758, lng: 121.543411, photoGuide: '拍到明達館正面或招牌'}, // 座標以參考照 GPS 校正（2026-12-17）
];

// Game boundary: user-drawn polygon (2026-12-17, 57 points, exact values
// from boundary-user.json via boundary editor).
const BOUNDARY = [
{ lat: 25.012155, lng: 121.536384 },
{ lat: 25.012622, lng: 121.536062 },
{ lat: 25.013341, lng: 121.535568 },
{ lat: 25.013749, lng: 121.535096 },
{ lat: 25.014391, lng: 121.53456 },
{ lat: 25.014993, lng: 121.533916 },
{ lat: 25.015518, lng: 121.533401 },
{ lat: 25.015868, lng: 121.532907 },
{ lat: 25.016237, lng: 121.532543 },
{ lat: 25.016432, lng: 121.532393 },
{ lat: 25.016704, lng: 121.532629 },
{ lat: 25.016956, lng: 121.532993 },
{ lat: 25.017695, lng: 121.533337 },
{ lat: 25.019095, lng: 121.533616 },
{ lat: 25.019833, lng: 121.533744 },
{ lat: 25.020805, lng: 121.53398 },
{ lat: 25.022185, lng: 121.534216 },
{ lat: 25.022323, lng: 121.534495 },
{ lat: 25.022294, lng: 121.534839 },
{ lat: 25.022304, lng: 121.535504 },
{ lat: 25.022285, lng: 121.536148 },
{ lat: 25.022333, lng: 121.536609 },
{ lat: 25.022333, lng: 121.537092 },
{ lat: 25.022265, lng: 121.537349 },
{ lat: 25.022119, lng: 121.537757 },
{ lat: 25.021828, lng: 121.538143 },
{ lat: 25.021604, lng: 121.538486 },
{ lat: 25.021342, lng: 121.539055 },
{ lat: 25.021235, lng: 121.539817 },
{ lat: 25.021255, lng: 121.540225 },
{ lat: 25.021206, lng: 121.540911 },
{ lat: 25.021216, lng: 121.541877 },
{ lat: 25.021148, lng: 121.542617 },
{ lat: 25.021128, lng: 121.543186 },
{ lat: 25.021148, lng: 121.543465 },
{ lat: 25.021089, lng: 121.543872 },
{ lat: 25.020982, lng: 121.544226 },
{ lat: 25.020856, lng: 121.544602 },
{ lat: 25.020565, lng: 121.544913 },
{ lat: 25.020273, lng: 121.545246 },
{ lat: 25.019923, lng: 121.545578 },
{ lat: 25.019738, lng: 121.545846 },
{ lat: 25.019476, lng: 121.546147 },
{ lat: 25.019214, lng: 121.546383 },
{ lat: 25.019039, lng: 121.546426 },
{ lat: 25.018728, lng: 121.546115 },
{ lat: 25.018115, lng: 121.545278 },
{ lat: 25.017492, lng: 121.544527 },
{ lat: 25.016413, lng: 121.543218 },
{ lat: 25.015374, lng: 121.542038 },
{ lat: 25.014372, lng: 121.540911 },
{ lat: 25.013303, lng: 121.539592 },
{ lat: 25.012604, lng: 121.538819 },
{ lat: 25.011991, lng: 121.538014 },
{ lat: 25.011476, lng: 121.537403 },
{ lat: 25.01135, lng: 121.53707 },
{ lat: 25.011272, lng: 121.536845 },
];
function pointInPolygon(pos, poly) {
let inside = false;
for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
const xi = poly[i].lng, yi = poly[i].lat;
const xj = poly[j].lng, yj = poly[j].lat;
if (((yi > pos.lat) !== (yj > pos.lat)) &&
(pos.lng < (xj - xi) * (pos.lat - yi) / (yj - yi) + xi)) inside = !inside;
}
return inside;
}

const DEFAULT_CONFIG = {
hideMs: 2 * 60 * 1000, // 開局躲藏期 2 分鐘：逃跑者先散開，獵人不能感染
missionMs: 5 * 60 * 1000, // 任務限時 5 分鐘
exposeMs: 60 * 1000, // 行蹤暴露 60 秒
survivalMs: 10 * 60 * 1000, // 存活每 10 分鐘 +50（只計在線時間）
offlineMs: 60 * 1000, // 60 秒無活動（且無 SSE 連線）標示離線
offlineKickMs: 10 * 60 * 1000, // 連續離線 10 分鐘自動移出
checkinRadiusM: 40,
radarRadiusM: 100, // 獵人雷達：最近逃跑者在 100 公尺內時顯示距離（不給方向／位置）
intuitionIntervalMs: 8 * 60 * 1000, // 獵人直覺：連續 8 分鐘沒抓到人觸發（獵人劣勢補償）
intuitionDurationMs: 10 * 1000, // 獵人直覺快照顯示 10 秒（凍結位置，不是即時追蹤）
photoSimilarityThreshold: 0.75, // 打卡照片 MobileNet embedding cosine 相似度門檻（有參考照片時）
dhashPhotoSimilarityThreshold: 0.6, // 模型載入失敗 fallback dHash 時的門檻
outOfBoundsMs: 20 * 1000, // 連續在界外 20 秒判定出界
outOfBoundsGraceMs: 60 * 1000, // 開局 60 秒內不判定出界（散開／定位穩定）
outOfBoundsTickMs: 10 * 1000, // 判定出界後每 10 秒扣一次分
outOfBoundsPenaltySchedule: [10, 20, 40, 80, 160], // 遞增扣分（毒圈式）
outOfBoundsPenaltyCap: 200, // 之後每次扣分上限
};
//?fast=1 / fast:true shortens timers for testing.
const FAST_CONFIG = {
hideMs: 10 * 1000, // 快速測試：躲藏期縮短為 10 秒
missionMs: 60 * 1000,
exposeMs: 15 * 1000,
survivalMs: 30 * 1000,
offlineMs: 60 * 1000, // 快速測試不縮短離線判定（測試以 config 覆寫）
offlineKickMs: 10 * 60 * 1000,
checkinRadiusM: 40,
radarRadiusM: 100,
intuitionIntervalMs: 30 * 1000, // 快速測試：30 秒沒抓到人觸發獵人直覺
intuitionDurationMs: 5 * 1000,
photoSimilarityThreshold: 0.75,
dhashPhotoSimilarityThreshold: 0.6,
outOfBoundsMs: 5 * 1000,
outOfBoundsGraceMs: 0,
outOfBoundsTickMs: 2 * 1000,
outOfBoundsPenaltySchedule: [10, 20, 40, 80, 160],
outOfBoundsPenaltyCap: 200,
};

const rooms = new Map(); // code -> room

function randCode() {
const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
let c;
do {
c = Array.from({ length: 6}, () => chars[crypto.randomInt(chars.length)]).join('');
} while (rooms.has(c));
return c;
}
const uid = () => crypto.randomUUID();
const now = () => Date.now();

function haversineM(a, b) {
const R = 6371000, rad = Math.PI / 180;
const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
const s = Math.sin(dLat / 2) ** 2 +
Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
return 2 * R * Math.asin(Math.sqrt(s));
}

function makePlayer(name, isHost) {
return {
id: uid(), token: uid(), name: String(name || '玩家').slice(0, 20),
isHost:!!isHost, role: null, // 'hunter' | 'runner'
pos: null, posAt: null,
missionId: null, missionDeadline: null, lastMissionId: null,
exposedUntil: null, exposedTo: null, // 'hunter' | 'runner'
hunterSnapshot: null, // 打卡成功獎勵：{ at, hunters: [{id,name,lat,lng}] }，只有本人看得到
hunterSince: null, runnerSince: null,
lastActivityAt: now(), offline: false, offlineAtEnd: false,
survivalOnlineMs: 0, survivalCreditedIntervals: 0, survivalLastAccountedAt: null,
scores: { mission: 0, survival: 0, infection: 0, wipeoutBonus: 0, survivorBonus: 0, penalty: 0},
outSince: null, outLevel: 0, outNextDeductAt: null, // 出界計時／遞增扣分階級／下次扣分時間
missionsDone: 0, infections: 0,
modelReady: false, // AI 辨識模型下載完成（大廳顯示準備狀態）
waiting: false, // 大廳按了「等一下」
clients: new Set(), // SSE responses
};
}
const totalScore = p => Math.max(0,
p.scores.mission + p.scores.survival + p.scores.infection + p.scores.wipeoutBonus + (p.scores.survivorBonus || 0)
- (p.scores.penalty || 0));

// Offline handling (user decisions 2026-12-17): a player is offline when
// they have no SSE connection AND no activity (position/heartbeat/action/
// state fetch/reconnect) for config.offlineMs (default 60s). The player
// list shows 離線 to everyone. An offline runner still counts as alive
// during the game, but survival points accrue only for online time:
// accrual runs until lastActivityAt + offlineMs (the grace threshold),
// then stops until they reconnect. At time-end an offline runner is in
// the ranking but is NOT a survivor (no +300); if every remaining runner
// is offline, hunters get the wipeout bonus as if wipeout (no infection
// 500 for the offline runner). Continuous offline for config.offlineKickMs
// (default 10 min) auto-removes the player; reconnecting within that
// window preserves identity and score.
function isOffline(room, p, t = now()) {
return p.clients.size === 0 && t - p.lastActivityAt > room.config.offlineMs;
}
function displayOffline(room, p, t = now()) {
return room.status === 'ended' ? !!p.offlineAtEnd : isOffline(room, p, t);
}
function accountSurvival(room, p, t = now()) {
if (p.role !== 'runner' || !p.survivalLastAccountedAt) return false;
const onlineEnd = p.clients.size ? t
: Math.min(t, p.lastActivityAt + room.config.offlineMs);
let changed = false;
if (onlineEnd > p.survivalLastAccountedAt) {
p.survivalOnlineMs += onlineEnd - p.survivalLastAccountedAt;
p.survivalLastAccountedAt = onlineEnd;
changed = true;
}
const intervals = Math.floor(p.survivalOnlineMs / room.config.survivalMs);
if (intervals > p.survivalCreditedIntervals) {
p.scores.survival += (intervals - p.survivalCreditedIntervals) * 50;
p.survivalCreditedIntervals = intervals;
changed = true;
}
return changed;
}
function touchPlayer(room, p, t = now()) {
const wasOffline = p.offline || isOffline(room, p, t);
accountSurvival(room, p, t);
// Skip the offline gap: accrual resumes from the reconnect moment.
if (p.role === 'runner' && p.survivalLastAccountedAt &&
p.survivalLastAccountedAt < t) p.survivalLastAccountedAt = t;
p.lastActivityAt = t;
p.offline = false;
if (wasOffline && room.status === 'playing') announce(room, `${p.name} 已重新連線`);
return wasOffline;
}
function removePlayer(room, target, message) {
room.players.delete(target.id);
for (const client of target.clients) {
sendSSE(client, 'kicked', { message });
try { client.end(); } catch (_) {}
}
target.clients.clear();
let promoted = null;
if (target.isHost && room.players.size) {
promoted = [...room.players.values()][0];
promoted.isHost = true;
}
return promoted;
}

// Distance-weighted mission draw (user decision 2026-12-17): weight decays
// nonlinearly (Gaussian) with distance from the player's CURRENT GPS
// position, so far checkpoints are very unlikely but never impossible —
// no hard distance cap ("抽到算運氣不好"). w(d) = exp(-(d/450)^2):
// 200m→0.82, 500m→0.29, 800m→0.042, 1000m→0.0072, 1100m→0.0025.
const missionWeight = d => Math.exp(-((d / 450) ** 2));

// Catch point splitting (user decision 2026-12-17): hunters within 20m of
// the caught runner split the 500 infection points equally, each share
// rounded to the nearest 10 (2->250, 3->170, 4->130; total may differ
// slightly from 500, user OK). No hunter within 20m / GPS unknown ->
// fallback: runner picks one catcher who gets the full 500.
const splitShare = n => Math.round(500 / n / 10) * 10;

// Hunter radar (user decision 2026-12-17): hunters otherwise wander blind,
// so during the hunt a hunter sees the distance to the nearest alive
// runner when within config.radarRadiusM (default 100m) — distance only,
// no direction and no exact position, rounded to the nearest 10m to
// soften GPS jitter. Runners get no hunter distance, and there is no
// radar during the hide phase. The server computes it per viewer, so
// runner coordinates never leak to hunters through this field.
const roundRadarM = d => Math.round(d / 10) * 10;
function nearestRunnerDistanceM(room, viewer) {
if (room.status !== 'playing' || !room.huntStarted ||
viewer.role !== 'hunter' || !viewer.pos ||
!Number.isFinite(viewer.pos.lat) || !Number.isFinite(viewer.pos.lng)) return null;
let nearest = null;
for (const p of room.players.values()) {
if (p.role !== 'runner' || !p.pos ||
!Number.isFinite(p.pos.lat) || !Number.isFinite(p.pos.lng)) continue;
const d = haversineM(viewer.pos, p.pos);
if (nearest === null || d < nearest) nearest = d;
}
if (nearest === null || nearest > (room.config.radarRadiusM || 100)) return null;
return roundRadarM(nearest);
}
// Snapshot of every hunter's radar value, to push state only when a
// rounded distance actually changes (position updates arrive every ~5s).
function radarSnapshot(room) {
const snap = {};
for (const p of room.players.values()) {
if (p.role === 'hunter') snap[p.id] = nearestRunnerDistanceM(room, p);
}
return snap;
}

// Hunter intuition (user decision 2026-12-17): hunter disadvantage
// compensation. If no infection happens for config.intuitionIntervalMs
// continuously (team-wide; timer starts at hide-phase end and resets on
// every infection and every trigger), all hunters see a frozen snapshot
// of every alive runner's current position for config.intuitionDurationMs.
// Announced to everyone so runners know to move. The snapshot lives only
// in hunter state during that window — runners never receive other
// runners' coordinates through it.
function intuitionSnapshotFor(room, viewer, t = now()) {
if (viewer.role !== 'hunter' || !room.intuitionSnapshot ||
room.intuitionSnapshot.until <= t) return null;
const aliveIds = new Set([...room.players.values()]
.filter(p => p.role === 'runner').map(p => p.id));
return { at: room.intuitionSnapshot.at, until: room.intuitionSnapshot.until,
runners: room.intuitionSnapshot.runners.filter(r => aliveIds.has(r.id)) };
}
// 獵人直覺間隔：常態分布平均 8 分鐘、標準差 3 分鐘，截斷在 2–14 分鐘
// （使用者 2026-12-22 決定，取代固定 8 分鐘；計時從開局躲藏期就開始）。
// 快速測試／config 明確給小間隔時用固定值，方便測試。
function sampleIntuitionIntervalMs(cfg) {
if (!cfg || cfg.intuitionIntervalMs < 120000) return cfg.intuitionIntervalMs;
let u = 0, v = 0;
while (!u) u = Math.random();
while (!v) v = Math.random();
const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
const minutes = Math.min(14, Math.max(2, 8 + z * 3));
return Math.round(minutes * 60 * 1000);
}
function scheduleIntuition(room, t) {
room.intuitionTimerStartedAt = t;
room.intuitionNextAt = t + sampleIntuitionIntervalMs(room.config);
}
function triggerIntuition(room, t) {
room.intuitionSnapshot = {
at: t, until: t + room.config.intuitionDurationMs,
runners: [...room.players.values()]
.filter(p => p.role === 'runner' && p.pos &&
Number.isFinite(p.pos.lat) && Number.isFinite(p.pos.lng))
.map(p => ({ id: p.id, name: p.name, lat: p.pos.lat, lng: p.pos.lng })),
};
scheduleIntuition(room, t); // reset with a fresh random interval
const sec = Math.round(room.config.intuitionDurationMs / 1000);
announce(room, `🧠 獵人直覺觸發！獵人看到所有逃跑者位置快照 ${sec} 秒，逃跑者快移動！`);
}

function weightedPick(candidates, pos, rand = Math.random) {
const hasPos = pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lng);
if (!hasPos) { // GPS unknown -> uniform random fallback
return candidates[Math.floor(rand() * candidates.length)];
}
const weights = candidates.map(c => missionWeight(haversineM(pos, c)));
const total = weights.reduce((a, b) => a + b, 0);
let r = rand() * total;
for (let i = 0; i < candidates.length; i++) {
r -= weights[i];
if (r < 0) return candidates[i];
}
return candidates[candidates.length - 1];
}

function drawMission(room, player) {
const prev = CHECKPOINTS.find(c => c.id === player.lastMissionId);
let candidates = CHECKPOINTS.filter(c => c.id!== player.lastMissionId);
if (prev) {
// Avoid too-close to previous checkpoint (no challenge).
const notClose = candidates.filter(c => haversineM(prev, c) >= 250);
if (notClose.length) candidates = notClose;
}
const pick = weightedPick(candidates, player.pos);
player.missionId = pick.id;
player.missionDeadline = now() + room.config.missionMs;
return pick;
}

// Out-of-bounds (battle-royale zone style): continuously outside for
// config.outOfBoundsMs -> judged out of bounds, announce once, then deduct
// every config.outOfBoundsTickMs with escalating amounts
// (schedule, then cap). First deduction happens at judgement.
// Returning inside stops deductions and resets escalation.
// Applies to runners and hunters alike. Score floored at 0.
function outPenaltyForLevel(room, level) {
const schedule = room.config.outOfBoundsPenaltySchedule || [10, 20, 40, 80, 160];
return level < schedule.length ? schedule[level]
: (room.config.outOfBoundsPenaltyCap || 200);
}
function deductOutOfBounds(room, p) {
const amount = outPenaltyForLevel(room, p.outLevel);
const actual = Math.min(amount, totalScore(p)); // floor at 0
p.scores.penalty = (p.scores.penalty || 0) + actual;
p.outLevel += 1;
}
function evaluateBoundary(room, p, t) {
if (room.status !== 'playing' || !p.role || !p.pos) return false;
const reset = () => {
const had = p.outSince !== null || p.outLevel > 0;
p.outSince = null; p.outLevel = 0; p.outNextDeductAt = null;
return had;
};
if (t < room.hideEndsAt || t < room.startedAt + room.config.outOfBoundsGraceMs) return reset();
if (pointInPolygon(p.pos, BOUNDARY)) return reset();
if (p.outSince === null) { p.outSince = t; return true; }
let changed = false;
if (p.outNextDeductAt === null && t - p.outSince >= room.config.outOfBoundsMs) {
// Judged out of bounds: announce once + first deduction immediately.
deductOutOfBounds(room, p);
p.outNextDeductAt = t + room.config.outOfBoundsTickMs;
announce(room, `${p.name} 出界，開始扣分`);
changed = true;
}
while (p.outNextDeductAt !== null && t >= p.outNextDeductAt) {
deductOutOfBounds(room, p);
p.outNextDeductAt += room.config.outOfBoundsTickMs;
changed = true;
}
return changed;
}

function announce(room, text, extra) {
const msg = {
id: uid(), channel: 'all', type: 'system', fromName: '系統',
text, at: now(), ...(extra || {}),
};
room.messages.push(msg);
broadcast(room);
return msg;
}

function publicPlayer(room, p, t = now()) {
return {
id: p.id, name: p.name, isHost: p.isHost, role: p.role,
offline: displayOffline(room, p, t),
score: totalScore(p), scores: p.scores,
missionsDone: p.missionsDone, infections: p.infections,
exposed:!!(p.exposedUntil && p.exposedUntil > now()),
modelReady:!!p.modelReady, waiting:!!p.waiting,
outOfBounds: p.outSince !== null,
};
}

// Tailored state for one viewer (chat permissions, exposure visibility).
function stateFor(room, viewer) {
const t = now();
const players = [...room.players.values()];
const canSeeChannel = ch =>
ch === 'all' || room.status === 'ended' ||
(ch === 'hunter' && viewer.role === 'hunter') ||
(ch === 'runner' && viewer.role === 'runner');
const mission = viewer.missionId
? CHECKPOINTS.find(c => c.id === viewer.missionId): null;

// Live exposed positions visible to viewer (opposing role only).
const liveExposed = players
.filter(p => p.id!== viewer.id && p.pos && p.exposedUntil && p.exposedUntil > t &&
p.exposedTo === viewer.role)
.map(p => ({ id: p.id, name: p.name, role: p.role, lat: p.pos.lat, lng: p.pos.lng,
exposedUntil: p.exposedUntil}));

return {
code: room.code, status: room.status, durationMin: room.durationMin,
phase: room.status === 'playing' ? (room.huntStarted ? 'hunt' : 'hide') : room.status,
hideEndsAt: room.hideEndsAt || null,
startedAt: room.startedAt, endsAt: room.endsAt, serverNow: t,
config: room.config, fast: room.fast,
checkpoints: CHECKPOINTS, boundary: BOUNDARY,
players: players.map(p => publicPlayer(room, p, t)),
aliveRunners: players.filter(p => p.role === 'runner').length,
me: {
id: viewer.id, name: viewer.name, isHost: viewer.isHost, role: viewer.role,
score: totalScore(viewer), scores: viewer.scores,
offline: displayOffline(room, viewer, t),
mission: mission? {...mission, deadline: viewer.missionDeadline,
referenceUrl: referencePhotoUrl(mission.id)}: null,
exposedUntil: viewer.exposedUntil && viewer.exposedUntil > t? viewer.exposedUntil: null,
// Mission reward snapshot: only the runner who earned it sees it, frozen
// at check-in time; cleared on infection / game end.
hunterSnapshot: viewer.role === 'runner' ? viewer.hunterSnapshot : null,
// Hunter radar: nearest alive runner distance (rounded to 10m) within
// radarRadiusM, hunt phase only; null for runners / hide / out of range.
radarDistanceM: nearestRunnerDistanceM(room, viewer),
// Hunter intuition snapshot: hunters only, frozen, expires after
// intuitionDurationMs; always null for runners.
intuitionSnapshot: intuitionSnapshotFor(room, viewer, t),
hunterSince: viewer.hunterSince,
outSince: viewer.outSince,
outDeadline: viewer.outSince !== null && viewer.outNextDeductAt === null
? viewer.outSince + room.config.outOfBoundsMs : null,
outNextDeductAt: viewer.outNextDeductAt,
outNextPenalty: viewer.outNextDeductAt !== null
? outPenaltyForLevel(room, viewer.outLevel) : null,
},
liveExposed,
messages: room.messages.filter(m => canSeeChannel(m.channel)).slice(-200),
ranking: room.status === 'ended'
? players.map(p => ({...publicPlayer(room, p, t),
hunterMinutes: p.hunterSince
? Math.round(((room.endedAt || t) - p.hunterSince) / 60000 * 10) / 10: 0}))
.sort((a, b) => b.score - a.score)
: null,
wipeout: room.wipeout || false,
};
}

function sendSSE(res, event, data) {
try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);} catch (_) {}
}
function broadcast(room) {
for (const p of room.players.values()) {
if (!p.clients.size) continue;
const state = stateFor(room, p);
for (const res of p.clients) sendSSE(res, 'state', state);
}
}

function endGame(room, wipeout, reason) {
if (room.status === 'ended') return;
room.status = 'ended';
room.endedAt = now();
room.intuitionSnapshot = null;
room.intuitionTimerStartedAt = null;
for (const p of room.players.values()) {
p.hunterSnapshot = null;
accountSurvival(room, p, room.endedAt);
p.offlineAtEnd = isOffline(room, p, room.endedAt);
p.offline = p.offlineAtEnd;
}
const timeEnd = !wipeout && (!reason || reason === 'time');
let offlineWipeout = false;
let anyOfflineRunner = false;
if (timeEnd) {
// Survivor bonus (user decision 2026-12-17): each runner still alive AND
// online when game time ends gets +300. A runner offline at the end is
// in the ranking but is not a survivor (no bonus); if every remaining
// runner is offline, hunters get the wipeout bonus as if wipeout.
const runners = [...room.players.values()].filter(p => p.role === 'runner');
const onlineSurvivors = runners.filter(p => !p.offlineAtEnd);
anyOfflineRunner = runners.some(p => p.offlineAtEnd);
if (runners.length && onlineSurvivors.length === 0) {
offlineWipeout = true;
wipeout = true;
} else {
for (const p of onlineSurvivors) p.scores.survivorBonus = 300;
}
}
room.wipeout = !!wipeout;
if (wipeout) {
for (const p of room.players.values()) {
if (p.role === 'hunter' && p.hunterSince) {
p.scores.wipeoutBonus = Math.round((room.endedAt - p.hunterSince) / 60000 * 5);
}
}
if (offlineWipeout) {
announce(room, '時間到！剩餘逃跑者都在離線，不算存活者，獵人全滅獲勝！');
} else if (reason === 'offline') {
announce(room, '剩餘逃跑者離線過久已被移出，獵人全滅獲勝！');
} else {
announce(room, '所有逃跑者已被感染，獵人全滅獲勝！');
}
} else if (reason === 'host') {
announce(room, '房主提前結束遊戲，依總分排名。');
} else if (reason === 'noRunners') {
announce(room, '所有逃跑者已離場，遊戲結束，依總分排名。');
} else if (anyOfflineRunner) {
announce(room, '時間到！遊戲結束，在線存活逃跑者各 +300 分（離線者列入排名但不算存活者），依總分排名。');
} else {
announce(room, '時間到！遊戲結束，存活逃跑者各 +300 分，依總分排名。');
}
broadcast(room);
}

// Rematch in the same room (user report 2026-12-17): after a game ends the
// invite code was nowhere on the end screen, and there was no way back to
// the lobby, so friends had to create/join a brand-new room. The host can
// reset the ended room to the lobby instead: same code, same players and
// tokens (nobody rejoins), but roles/scores/missions and all per-game
// timers are cleared. Previous hunter/runner channel messages are dropped
// so last game's team chat cannot leak to whoever draws that role next;
// all-channel messages (including check-in photos) are kept.
function resetRoomToLobby(room) {
const t = now();
room.status = 'lobby';
room.startedAt = null;
for (const pl of room.players.values()) pl.waiting = false;
room.hideEndsAt = null;
room.huntStarted = false;
room.endsAt = null;
room.endedAt = null;
room.wipeout = false;
room.intuitionTimerStartedAt = null;
room.intuitionSnapshot = null;
room._radarCache = {};
room.messages = room.messages.filter(m => m.channel === 'all');
for (const p of room.players.values()) {
p.role = null;
p.missionId = null; p.missionDeadline = null; p.lastMissionId = null;
p.exposedUntil = null; p.exposedTo = null;
p.hunterSnapshot = null;
p.hunterSince = null; p.runnerSince = null;
p.offlineAtEnd = false;
p.survivalOnlineMs = 0; p.survivalCreditedIntervals = 0;
p.survivalLastAccountedAt = null;
p.scores = { mission: 0, survival: 0, infection: 0, wipeoutBonus: 0,
survivorBonus: 0, penalty: 0 };
p.outSince = null; p.outLevel = 0; p.outNextDeductAt = null;
p.missionsDone = 0; p.infections = 0;
if (p.clients.size) {
// Still connected over SSE: they are here for the rematch.
p.lastActivityAt = t;
p.offline = false;
} else {
// Disconnected players stay in the room for the rematch, shown offline,
// with a fresh auto-kick grace window instead of being removed on the
// next tick because the ended screen sat idle past the kick threshold.
const staleMs = Math.min(room.config.offlineMs + 1,
Math.max(0, room.config.offlineKickMs - 1000));
p.lastActivityAt = t - staleMs;
p.offline = isOffline(room, p, t);
}
}
announce(room, `房主已回到大廳，同一房間再來一局！邀請碼 ${room.code}，原玩家不用重新加入。`);
}

function startGame(room) {
const players = [...room.players.values()];
const total = players.length;
const hunterCount = total <= 9? 1: Math.ceil(total * 0.15);
const shuffled = [...players].sort(() => crypto.randomInt(3) - 1);
const t = now();
room.status = 'playing';
room.startedAt = t;
room.hideEndsAt = t + Math.max(0, Number(room.config.hideMs) || 0);
room.huntStarted = room.hideEndsAt <= t;
room.intuitionSnapshot = null;
// Intuition timer starts at game start, including the hide phase.
scheduleIntuition(room, t);
room.endsAt = t + room.durationMin * 60 * 1000;
shuffled.forEach((p, i) => {
// Defensive per-game reset (resetRoomToLobby already cleared these, but a
// fresh start must never inherit stale scores/missions from a prior game).
p.missionId = null; p.missionDeadline = null; p.lastMissionId = null;
p.exposedUntil = null; p.exposedTo = null; p.hunterSnapshot = null;
p.hunterSince = null; p.runnerSince = null; p.offlineAtEnd = false;
p.survivalOnlineMs = 0; p.survivalCreditedIntervals = 0;
p.survivalLastAccountedAt = null;
p.scores = { mission: 0, survival: 0, infection: 0, wipeoutBonus: 0,
survivorBonus: 0, penalty: 0 };
p.outSince = null; p.outLevel = 0; p.outNextDeductAt = null;
p.missionsDone = 0; p.infections = 0;
if (i < hunterCount) {
p.role = 'hunter'; p.hunterSince = room.huntStarted ? t : null;
} else {
p.role = 'runner'; p.runnerSince = t;
p.survivalOnlineMs = 0; p.survivalCreditedIntervals = 0;
p.survivalLastAccountedAt = t;
// First mission is assigned only when hunting begins, so the opening
// hide phase is purely for runners to scatter and hide.
if (room.huntStarted) drawMission(room, p);
}
});
if (room.huntStarted) {
announce(room, `遊戲開始！共 ${total} 人，初始獵人 ${hunterCount} 人。獵人出發，逃跑者開始跑任務！`);
} else {
const hideSec = Math.round((room.hideEndsAt - t) / 1000);
announce(room, `遊戲開始！共 ${total} 人，初始獵人 ${hunterCount} 人。躲藏期 ${hideSec} 秒：逃跑者先散開躲好，獵人還不能抓人！`);
}
broadcast(room);
}

function beginHunt(room, t) {
if (room.status !== 'playing' || room.huntStarted) return;
room.huntStarted = true;
// intuition timer already running since game start (hide phase counts)
for (const p of room.players.values()) {
if (p.role === 'hunter' && !p.hunterSince) p.hunterSince = room.hideEndsAt;
if (p.role === 'runner' && !p.missionId && !p.exposedUntil) drawMission(room, p);
}
announce(room, '躲藏期結束，獵人出發！逃跑者開始跑任務！');
broadcast(room);
}

// 1-second game tick: offline marking/auto-kick, survival (online time
// only), mission timeouts, exposure end, game end.
setInterval(() => {
const t = now();
for (const room of [...rooms.values()]) {
if (room.status === 'ended') continue;
const cfg = room.config;
// Time end takes precedence over auto-kick so a runner offline at the
// end is still included in the ranking (just not a survivor).
if (room.status === 'playing' && t >= room.endsAt) { endGame(room, false); continue; }
let changed = false;

// Offline transitions + continuous-offline auto-kick (10 min default).
const toKick = [];
for (const p of room.players.values()) {
if (accountSurvival(room, p, t)) changed = true;
const off = isOffline(room, p, t);
if (off !== p.offline) {
p.offline = off;
changed = true;
if (off && room.status === 'playing') announce(room, `${p.name} 已離線`);
}
if (p.clients.size === 0 && t - p.lastActivityAt >= cfg.offlineKickMs) toKick.push(p);
}
const kickLabel = cfg.offlineKickMs >= 60000
? `${Math.round(cfg.offlineKickMs / 60000)} 分鐘`
: `${Math.round(cfg.offlineKickMs / 1000)} 秒`;
for (const target of toKick) {
const promoted = removePlayer(room, target, `你離線滿 ${kickLabel}，已被移出遊戲`);
announce(room, `${target.name} 離線滿 ${kickLabel}，已被移出遊戲`);
if (promoted) announce(room, `${promoted.name} 成為新房主`);
changed = true;
}
if (toKick.length) {
if (room.players.size === 0) { rooms.delete(room.code); continue; }
if (room.status === 'playing' &&
![...room.players.values()].some(p => p.role === 'runner')) {
// Last runner auto-removed for being offline: hunters are not denied
// the wipeout bonus because of a disconnect (no infection 500 though).
if (room.huntStarted) endGame(room, true, 'offline');
else endGame(room, false, 'noRunners');
continue;
}
}
if (room.status !== 'playing') { if (changed) broadcast(room); continue; }

if (!room.huntStarted && t >= room.hideEndsAt) beginHunt(room, t);

// Hunter intuition: expire the snapshot, or trigger a new one after a
// full interval with no infection.
if (room.intuitionSnapshot && t >= room.intuitionSnapshot.until) {
room.intuitionSnapshot = null;
changed = true;
}
if (room.huntStarted && room.intuitionNextAt &&
t >= room.intuitionNextAt &&
[...room.players.values()].some(p => p.role === 'runner') &&
[...room.players.values()].some(p => p.role === 'hunter')) {
triggerIntuition(room, t); // announces + broadcasts
changed = true;
}

for (const p of room.players.values()) {
if (evaluateBoundary(room, p, t)) changed = true;
// Mission timeout -> expose live location to hunters, then next mission after exposure
if (p.role === 'runner' && p.missionId && p.missionDeadline && t >= p.missionDeadline) {
const cp = CHECKPOINTS.find(c => c.id === p.missionId);
p.lastMissionId = p.missionId;
p.missionId = null; p.missionDeadline = null;
p.exposedUntil = t + cfg.exposeMs; p.exposedTo = 'hunter';
announce(room, `${p.name} 任務失敗（${cp? cp.name: ''}），行蹤暴露中`);
changed = true;
}
// Exposure ended -> runner draws next mission
if (p.exposedUntil && t >= p.exposedUntil) {
p.exposedUntil = null; p.exposedTo = null;
if (p.role === 'runner' && !p.missionId && room.status === 'playing') {
drawMission(room, p);
}
changed = true;
}
}

if (changed) broadcast(room);
}
}, 1000);

// ---------- HTTP ----------
function json(res, status, obj) {
const body = JSON.stringify(obj);
res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8'});
res.end(body);
}
function readBody(req) {
return new Promise((resolve, reject) => {
const chunks = []; let size = 0;
req.on('data', c => {
size += c.length;
if (size > 3 * 1024 * 1024) { reject(new Error('body too large')); req.destroy();}
chunks.push(c);
});
req.on('end', () => {
try { resolve(chunks.length? JSON.parse(Buffer.concat(chunks).toString()): {});}
catch (e) { reject(e);}
});
req.on('error', reject);
});
}
function authPlayer(room, token) {
if (!room ||!token) return null;
for (const p of room.players.values()) if (p.token === token) return p;
return null;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript',
'.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
'.svg': 'image/svg+xml', '.ico': 'image/x-icon'};

const server = http.createServer(async (req, res) => {
const url = new URL(req.url, 'http://localhost');
const parts = url.pathname.split('/').filter(Boolean);
try {
// Static files
if (req.method === 'GET' && parts[0]!== 'api') {
const file = url.pathname === '/'? 'index.html': url.pathname.slice(1);
const full = path.join(PUBLIC_DIR, file);
if (!full.startsWith(PUBLIC_DIR) ||!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
res.writeHead(404); return res.end('not found');
}
res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream'});
return fs.createReadStream(full).pipe(res);
}

if (req.method === 'GET' && url.pathname === '/api/checkpoints') {
return json(res, 200, { checkpoints: CHECKPOINTS, boundary: BOUNDARY});
}

// Reference photo for a checkpoint: shown on the runner's mission card as
// angle guidance, and used by their browser to compute photo similarity
// (MobileNet embedding cosine; dHash only as model-load fallback).
// Lookup is by known checkpoint id only, so no path traversal is possible.
if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'references' && parts[2]) {
const cp = CHECKPOINTS.find(c => c.id === parts[2]);
const full = cp && referencePhotoPath(cp.id);
if (!full) return json(res, 404, { error: '此任務點尚無參考照片' });
const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp' };
res.writeHead(200, { 'Content-Type': types[path.extname(full).toLowerCase()] || 'image/jpeg',
  'Cache-Control': 'private, max-age=3600' });
return fs.createReadStream(full).pipe(res);
}

// Create room
if (req.method === 'POST' && url.pathname === '/api/rooms') {
const body = await readBody(req);
const fast =!!(body.fast || url.searchParams.get('fast') === '1');
const durationMin = [60, 90].includes(body.durationMin)
? body.durationMin
: (fast && Number(body.durationMin) > 0? Number(body.durationMin): 60);
const room = {
code: randCode(), status: 'lobby', durationMin, fast,
config: (() => { const cfg = {...(fast? FAST_CONFIG: DEFAULT_CONFIG),...(body.config || {})};
cfg.photoSimilarityThreshold = Math.min(1, Math.max(0,
  Number(cfg.photoSimilarityThreshold ?? 0.75) || 0));
cfg.dhashPhotoSimilarityThreshold = Math.min(1, Math.max(0,
  Number(cfg.dhashPhotoSimilarityThreshold ?? 0.6) || 0));
for (const k of ['offlineMs', 'offlineKickMs', 'radarRadiusM',
'intuitionIntervalMs', 'intuitionDurationMs']) {
cfg[k] = Number(cfg[k]) > 0 ? Number(cfg[k]) : DEFAULT_CONFIG[k];
}
return cfg; })(),
players: new Map(), messages: [],
startedAt: null, hideEndsAt: null, huntStarted: false, endsAt: null, endedAt: null, wipeout: false,
intuitionTimerStartedAt: null, intuitionNextAt: null, intuitionSnapshot: null,
createdAt: now(),
};
const host = makePlayer(body.name, true);
room.players.set(host.id, host);
rooms.set(room.code, room);
return json(res, 201, { code: room.code, playerId: host.id, token: host.token,
state: stateFor(room, host)});
}

// Room-scoped routes: /api/rooms/:code/...
if (parts[0] === 'api' && parts[1] === 'rooms' && parts[2]) {
const room = rooms.get(parts[2].toUpperCase());
if (!room) return json(res, 404, { error: '找不到房間，請確認邀請碼', code: 'ROOM_NOT_FOUND' });
const sub = parts[3];

if (req.method === 'POST' && sub === 'join') {
const body = await readBody(req);
// Reconnect with existing token
const existing = authPlayer(room, body.token);
if (existing) {
touchPlayer(room, existing); // reconnect within kick window: identity/score preserved
return json(res, 200, { code: room.code, playerId: existing.id,
token: existing.token, state: stateFor(room, existing)});
}
if (room.status!== 'lobby') {
  // 重新整理／換瀏覽器後憑證遺失：同名且目前離線的玩家可以把身分
  // 認領回來（換發新 token），不用整局重開。在線中的玩家不能被認領，
  // 避免別人冒名接管。
  const reclaimName = String(body.name || '').trim();
  if (reclaimName) { // 手動用原名字加入也算認領，不用另外帶旗標
    const target = [...room.players.values()].find(pl =>
      pl.name === reclaimName && (pl.clients.size === 0 || now() - pl.lastActivityAt > 15000));
    if (target) {
      target.token = crypto.randomBytes(16).toString('hex');
      touchPlayer(room, target);
      announce(room, `${target.name} 重新連線了`);
      return json(res, 200, { code: room.code, playerId: target.id,
        token: target.token, state: stateFor(room, target)});
    }
  }
  return json(res, 409, { error: '遊戲已經開始，無法加入（若是重新整理被跳出，請用原本的名字再加入一次）'});
}
if (!body.name ||!String(body.name).trim()) return json(res, 400, { error: '請輸入名字'});
const player = makePlayer(body.name, false);
room.players.set(player.id, player);
announce(room, `${player.name} 加入了房間`);
return json(res, 201, { code: room.code, playerId: player.id, token: player.token,
state: stateFor(room, player)});
}

if (req.method === 'GET' && sub === 'state') {
const player = authPlayer(room, url.searchParams.get('token'));
if (!player) return json(res, 401, { error: '無效的玩家憑證', code: 'INVALID_SESSION' });
touchPlayer(room, player);
return json(res, 200, { state: stateFor(room, player)});
}

if (req.method === 'GET' && sub === 'events') {
const player = authPlayer(room, url.searchParams.get('token'));
if (!player) return json(res, 401, { error: '無效的玩家憑證', code: 'INVALID_SESSION' });
res.writeHead(200, {
'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
});
touchPlayer(room, player);
player.clients.add(res);
sendSSE(res, 'state', stateFor(room, player));
const heartbeat = setInterval(() => { try { res.write(': ping\n\n');} catch (_) {}}, 25000);
req.on('close', () => {
clearInterval(heartbeat);
player.clients.delete(res);
if (player.clients.size === 0) {
// Offline grace (offlineMs) runs from disconnect; survival accrual
// stops after that until reconnect.
accountSurvival(room, player, now());
player.lastActivityAt = Math.max(player.lastActivityAt, now());
}
});
return;
}

if (req.method === 'POST' && sub === 'start') {
const body = await readBody(req);
const player = authPlayer(room, body.token);
if (!player) return json(res, 401, { error: '無效的玩家憑證', code: 'INVALID_SESSION' });
if (!player.isHost) return json(res, 403, { error: '只有房主可以開始遊戲'});
if (room.status!== 'lobby') return json(res, 409, { error: '遊戲已經開始'});
if (room.players.size < 2) return json(res, 400, { error: '至少需要 2 位玩家'});
const notReady = [...room.players.values()].filter(pl => !pl.modelReady);
if (notReady.length) return json(res, 409,
{ error: '還有玩家 AI 模型下載中：' + notReady.map(pl => pl.name).join('、')});
const waiting = [...room.players.values()].filter(pl => pl.waiting);
if (waiting.length) return json(res, 409,
{ error: waiting.map(pl => pl.name).join('、') + ' 說你們再等等'});
touchPlayer(room, player);
startGame(room);
return json(res, 200, { state: stateFor(room, player)});
}

if (req.method === 'POST' && sub === 'action') {
const body = await readBody(req);
const player = authPlayer(room, body.token);
if (!player) return json(res, 401, { error: '無效的玩家憑證', code: 'INVALID_SESSION' });
const t = now();
touchPlayer(room, player, t);

switch (body.type) {
case 'heartbeat': {
return json(res, 200, { ok: true });
}
case 'waitToggle': {
player.waiting = !player.waiting;
broadcast(room);
return json(res, 200, { ok: true, waiting: player.waiting });
}
case 'modelReady': {
if (!player.modelReady) { player.modelReady = true; broadcast(room); }
return json(res, 200, { ok: true });
}
case 'position': {
const { lat, lng} = body;
if (typeof lat!== 'number' || typeof lng!== 'number') {
return json(res, 400, { error: '座標格式錯誤'});
}
player.pos = { lat, lng}; player.posAt = t;
const boundaryChanged = evaluateBoundary(room, player, t);
// Hunter radar updates live with positions: push state when any hunter's
// rounded nearest-runner distance changes (appears / moves / disappears).
const radarNow = radarSnapshot(room);
const radarChanged = JSON.stringify(radarNow) !== JSON.stringify(room._radarCache || {});
room._radarCache = radarNow;
// Push live position to opponents while exposed (throttled by client);
// also push out-of-bounds warning start/clear immediately.
if (boundaryChanged || radarChanged ||
(player.exposedUntil && player.exposedUntil > t)) broadcast(room);
return json(res, 200, { ok: true});
}
case 'checkin': {
if (room.status!== 'playing' || player.role!== 'runner' ||!player.missionId) {
return json(res, 409, { error: '目前沒有可打卡的任務'});
}
if (player.missionDeadline && t >= player.missionDeadline) {
return json(res, 409, { error: '任務時間已到，無法再打卡' });
}
const cp = CHECKPOINTS.find(c => c.id === player.missionId);
let photo = null, similarity = null;
// Failed GPS/photo/similarity checks below only reject this attempt:
// the mission stays active, so the runner may retake/retry unlimited
// times until the mission deadline. Only expiry causes exposure.
// 正式打卡：GPS 40 公尺內 + 遊戲內相機即時拍照（前端不允許相簿上傳）
if (!player.pos) return json(res, 400, { error: '尚未取得定位'});
const d = haversineM(player.pos, cp);
if (d > room.config.checkinRadiusM) {
return json(res, 400, { error: `距離任務點還有 ${Math.round(d)} 公尺，未進入打卡範圍；任務尚未失敗，可靠近後重拍`});
}
if (!body.photo || typeof body.photo!== 'string') {
return json(res, 400, { error: '打卡需要用遊戲內相機拍一張照片'});
}
photo = body.photo.replace(/^data:image\/[a-z]+;base64,/, '');
if (photo.length < 100 || photo.length > 1_500_000 ||
!/^[A-Za-z0-9+/=\s]+$/.test(photo)) {
return json(res, 400, { error: '照片格式錯誤或過大，請重拍'});
}
// 有參考照片時驗證照片相似度（前端計算、伺服器依 method 選門檻判定）：
// mobilenet = MobileNet embedding cosine（門檻 photoSimilarityThreshold，
// 預設 0.75）；dhash = 模型載入失敗時的 fallback（門檻 0.6）。
// 未知／缺漏 method 直接拒絕，避免亂填 method 繞過門檻。
if (referencePhotoPath(cp.id)) {
const method = body.method;
if (method !== 'mobilenet' && method !== 'dhash') {
return json(res, 400, { error: '照片辨識方式不正確，請重新整理頁面後再打卡' });
}
similarity = Number(body.similarity);
const threshold = method === 'mobilenet'
? room.config.photoSimilarityThreshold
: room.config.dhashPhotoSimilarityThreshold;
if (!Number.isFinite(similarity) || similarity < -1 || similarity > 1) {
return json(res, 400, { error: '照片相似度計算失敗，請重拍', threshold });
}
if (similarity < threshold) {
return json(res, 400, {
error: `照片相似度 ${Math.round(similarity * 100)}%，需要至少 ${Math.round(threshold * 100)}%。任務尚未失敗，可換個角度無限重拍`,
similarity, threshold });
}
}
player.scores.mission += 100;
player.missionsDone += 1;
player.lastMissionId = cp.id;
// Mission reward (user decision 2026-12-17): successful runner gets a
// one-time frozen snapshot of all hunters' current positions (only they
// see it; no live updates). Replaced on next successful check-in,
// cleared on infection / game end.
player.hunterSnapshot = {
at: t,
hunters: [...room.players.values()]
.filter(p => p.role === 'hunter' && p.pos &&
Number.isFinite(p.pos.lat) && Number.isFinite(p.pos.lng))
.map(p => ({ id: p.id, name: p.name, lat: p.pos.lat, lng: p.pos.lng })),
};
// 公布只給名字與打卡照片，不透露任務點名稱，獵人自行從照片背景判斷位置
announce(room, `${player.name} 完成打卡`,
photo? { photo, photoMime: 'image/jpeg'}: null);
drawMission(room, player);
broadcast(room);
return json(res, 200, { ok: true, similarity, state: stateFor(room, player)});
}
case 'infect': {
if (room.status!== 'playing' || player.role!== 'runner') {
return json(res, 409, { error: '只有逃跑者可以被感染'});
}
if (!room.huntStarted) {
return json(res, 409, { error: '躲藏期尚未結束，獵人還不能抓人', hideEndsAt: room.hideEndsAt });
}
const hasPos = player.pos && Number.isFinite(player.pos.lat) && Number.isFinite(player.pos.lng);
const nearby = hasPos ? [...room.players.values()].filter(p =>
p.role === 'hunter' && p.pos && Number.isFinite(p.pos.lat) &&
haversineM(player.pos, p.pos) <= 20) : [];
let sharers;
if (nearby.length) {
sharers = nearby; // auto-split; runner does not pick a catcher
} else {
if (!body.catcherId) {
return json(res, 409, { error: '附近沒有獵人，請選擇抓到你的獵人', needCatcher: true });
}
const catcher = room.players.get(body.catcherId);
if (!catcher || catcher.role!== 'hunter') {
return json(res, 400, { error: '指定的獵人不存在'});
}
sharers = [catcher];
}
const share = splitShare(sharers.length);
accountSurvival(room, player, t);
player.survivalLastAccountedAt = null;
player.role = 'hunter';
player.hunterSince = t;
player.missionId = null; player.missionDeadline = null;
player.exposedUntil = null; player.exposedTo = null;
player.hunterSnapshot = null; // infected: snapshot reward cleared
scheduleIntuition(room, t); // a catch resets the intuition timer (fresh random interval)
room.intuitionSnapshot = null; // and ends any active intuition snapshot
for (const h of sharers) {
h.scores.infection += share; h.infections += 1;
}
const alive = [...room.players.values()].filter(p => p.role === 'runner').length;
announce(room, sharers.length > 1
? `${player.name} 已被感染（${sharers.map(h => h.name).join('、')} 平分，各 +${share} 分），剩餘存活者 ${alive} 人`
: `${player.name} 已被感染（${sharers[0].name} +${share} 分），剩餘存活者 ${alive} 人`);
if (alive === 0) endGame(room, true); else broadcast(room);
return json(res, 200, { ok: true, state: stateFor(room, player)});
}
case 'hostEnd': {
if (!player.isHost) return json(res, 403, { error: '只有房主可以提前結束遊戲' });
if (room.status !== 'playing') return json(res, 409, { error: '遊戲尚未開始或已經結束' });
endGame(room, false, 'host');
return json(res, 200, { ok: true, state: stateFor(room, player) });
}
case 'hostReset': {
// Back to the lobby for a rematch in the same room (same code/players).
if (!player.isHost) return json(res, 403, { error: '只有房主可以回到大廳再來一局' });
if (room.status !== 'ended') {
return json(res, 409, { error: '遊戲尚未結束，不能回到大廳' });
}
resetRoomToLobby(room);
return json(res, 200, { ok: true, state: stateFor(room, player) });
}
case 'hostKick': {
if (!player.isHost) return json(res, 403, { error: '只有房主可以踢除玩家' });
if (room.status === 'ended') return json(res, 409, { error: '遊戲已經結束' });
const target = room.players.get(body.targetId);
if (!target) return json(res, 404, { error: '找不到要踢除的玩家' });
if (target.id === player.id) return json(res, 400, { error: '房主不能踢除自己' });
// A kicked runner is simply removed: neither a survivor nor infected,
// and they do not appear in the final ranking.
room.players.delete(target.id);
for (const client of target.clients) {
sendSSE(client, 'kicked', { message: '你已被房主移出遊戲' });
try { client.end(); } catch (_) {}
}
target.clients.clear();
announce(room, `${target.name} 已被房主移出遊戲`);
if (room.status === 'playing' && room.huntStarted &&
![...room.players.values()].some(p => p.role === 'runner')) {
endGame(room, false, 'noRunners');
} else {
broadcast(room);
}
return json(res, 200, { ok: true, state: stateFor(room, player) });
}
case 'chat': {
const channel = body.channel;
if (!['all', 'hunter', 'runner'].includes(channel)) {
return json(res, 400, { error: '頻道錯誤'});
}
if (channel === 'hunter' && player.role!== 'hunter') {
return json(res, 403, { error: '只有獵人可以在獵人頻道發言'});
}
if (channel === 'runner' && player.role!== 'runner') {
return json(res, 403, { error: '只有逃跑者可以在逃跑者頻道發言'});
}
const isVoice = body.kind === 'voice';
let voiceMime = null;
if (isVoice) {
// Normalize e.g. 'audio/webm;codecs=opus' -> 'audio/webm' so the data:
// URL receivers build stays well-formed; reject unknown types/bad base64.
voiceMime = Voice.normalizeMime(body.mime || 'audio/webm');
if (!voiceMime || !Voice.isValidBase64(body.audio) ||
body.audio.length > 2_000_000) {
return json(res, 400, { error: '語音訊息過大或格式錯誤'});
}
} else if (!body.text ||!String(body.text).trim()) {
return json(res, 400, { error: '訊息不可為空'});
}
room.messages.push({
id: uid(), channel, type: isVoice? 'voice': 'text',
fromId: player.id, fromName: player.name, role: player.role,
text: isVoice? '': String(body.text).slice(0, 500),
audio: isVoice? body.audio: undefined,
mime: isVoice? voiceMime: undefined,
durationSec: isVoice? Math.min(15, Number(body.durationSec) || 0): undefined,
at: t,
});
if (room.messages.length > 500) room.messages = room.messages.slice(-500);
broadcast(room);
return json(res, 200, { ok: true});
}
default:
return json(res, 400, { error: '未知的 action type'});
}
}
}
return json(res, 404, { error: 'not found'});
} catch (e) {
return json(res, 500, { error: String(e && e.message || e)});
}
});

if (require.main === module) {
server.listen(PORT, () => {
console.log(`台大校園感染躲貓貓 server listening on http://localhost:${PORT}`);
});
}
module.exports = { server, rooms, CHECKPOINTS, BOUNDARY, pointInPolygon, missionWeight, weightedPick, splitShare, roundRadarM, nearestRunnerDistanceM, sampleIntuitionIntervalMs };
