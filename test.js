'use strict';
/* Automated smoke/integration test. Run: node test.js
 * Spawns server on PORT 3199, simulates a full game flow via REST.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const DHash = require('./public/dhash.js');
const Invite = require('./public/invite.js');
const Compass = require('./public/compass.js');
const Voice = require('./public/voice.js');
const { missionWeight, weightedPick, splitShare, roundRadarM } = require('./server.js');
const BASE = 'http://localhost:3199';
let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓', name); }
  else { failed++; console.log('  ✗', name, extra ? JSON.stringify(extra) : ''); }
}
const knownTokens = {}; // code -> Set(token)，測試用來模擬模型下載完成
async function rawPost(path, body) {
  const r = await fetch(BASE + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function post(path, body) {
  const m = path.match(/^\/api\/rooms\/([^/]+)\/start$/);
  if (m && knownTokens[m[1]]) {
    for (const tk of knownTokens[m[1]]) {
      await rawPost(`/api/rooms/${m[1]}/action`, { token: tk, type: 'modelReady' });
    }
  }
  const res = await rawPost(path, body);
  if (res.data && res.data.code && res.data.token) {
    (knownTokens[res.data.code] ||= new Set()).add(res.data.token);
  }
  return res;
}
async function getState(code, token) {
  const r = await fetch(`${BASE}/api/rooms/${code}/state?token=${token}`);
  return (await r.json()).state;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function realCheckin(code, token) {
  const st = await getState(code, token);
  const m = st.me.mission;
  await post(`/api/rooms/${code}/action`,
    { token, type: 'position', lat: m.lat, lng: m.lng });
  return post(`/api/rooms/${code}/action`,
    { token, type: 'checkin', photo: Buffer.alloc(2000, 9).toString('base64'),
      method: 'mobilenet', similarity: 0.9 });
}


(async () => {
  // dHash 單元檢查
  console.log('dHash 相似度');
  const grad = Array.from({ length: 72 }, (_, i) => 255 - (i % 9) * 20);
  const gradHash = DHash.grayscaleToDHash(grad);
  check('相同圖片 dHash 相似度 = 100%', DHash.similarity(gradHash, gradHash) === 1);
  const inverse = grad.map(v => 255 - v);
  check('反轉圖片 dHash 相似度 = 0%',
    DHash.similarity(gradHash, DHash.grayscaleToDHash(inverse)) === 0);
  check('dHash 為 16 字元 hex', /^[0-9a-f]{16}$/.test(gradHash));

  // 邀請連結：?room= 預填邀請碼、?code= 別名、複製文字格式
  console.log('邀請連結');
  check('?room= 解析邀請碼', Invite.parseRoomCode('?room=ABC123') === 'ABC123');
  check('?room= 小寫自動轉大寫', Invite.parseRoomCode('?room=abc123') === 'ABC123');
  check('?code= 別名可用', Invite.parseRoomCode('?code=XYZ789') === 'XYZ789');
  check('?room= 優先於 ?code=',
    Invite.parseRoomCode('?code=XYZ789&room=ABC123') === 'ABC123');
  check('無效邀請碼回空字串',
    Invite.parseRoomCode('?room=AB1') === '' &&
    Invite.parseRoomCode('?room=ABC1234') === '' &&
    Invite.parseRoomCode('') === '' && Invite.parseRoomCode('?x=1') === '');
  check('邀請連結用 origin 組 ?room=',
    Invite.inviteUrl('https://ntu-hide-and-seek.onrender.com', 'ABC123') ===
      'https://ntu-hide-and-seek.onrender.com/?room=ABC123' &&
    Invite.inviteUrl('http://localhost:3000/', 'abc123') ===
      'http://localhost:3000/?room=ABC123');
  check('複製邀請文字格式',
    Invite.inviteText('https://ntu-hide-and-seek.onrender.com', 'ABC123') ===
      '來玩台大校園感染躲貓貓！點連結加入房間：' +
      'https://ntu-hide-and-seek.onrender.com/?room=ABC123（邀請碼 ABC123）');

  // 距離加權抽點：w(d)=exp(-(d/450)^2)，無硬上限
  // 羅盤 heading-up：方向換算、平滑、GPS 方位角
  console.log('羅盤方向');
  check('normalizeHeading 正規化到 0–360',
    Compass.normalizeHeading(370) === 10 && Compass.normalizeHeading(-90) === 270 &&
    Compass.normalizeHeading(NaN) === null);
  check('angleDelta 取最短轉向（350→10 為 +20）',
    Compass.angleDelta(350, 10) === 20 && Compass.angleDelta(10, 350) === -20);
  check('iOS webkitCompassHeading 直接是朝向',
    Compass.headingFromOrientation({ webkitCompassHeading: 90 }, 0) === 90);
  check('absolute alpha 換算朝向（alpha 270 → 朝東 90）',
    Compass.headingFromOrientation(
      { type: 'deviceorientationabsolute', alpha: 270, absolute: true }, 0) === 90);
  check('非 absolute alpha 不是羅盤、回傳 null（走 GPS fallback）',
    Compass.headingFromOrientation(
      { type: 'deviceorientation', alpha: 270, absolute: false }, 0) === null);
  check('螢幕旋轉角度有補償',
    Compass.headingFromOrientation({ webkitCompassHeading: 0 }, 90) === 90);
  check('平滑忽略 3 度內抖動',
    Compass.smoothHeading(100, 102, 0.25, 3) === 100);
  check('平滑低通：100 朝 180 只先轉 20 度',
    Compass.smoothHeading(100, 180, 0.25, 3) === 120);
  check('平滑跨越北方走最短路（350 朝 10 轉到 355）',
    Compass.smoothHeading(350, 10, 0.25, 3) === 355);
  check('GPS 方位角：往北 0、往東 90',
    Math.abs(Compass.gpsBearing({ lat: 25, lng: 121.5 },
      { lat: 25.001, lng: 121.5 })) < 0.01 &&
    Math.abs(Compass.gpsBearing({ lat: 25, lng: 121.5 },
      { lat: 25, lng: 121.501 }) - 90) < 0.1);
  check('heading-up 地圖 bearing = -heading（朝東 90 → 270）',
    Compass.mapBearingForHeading(90) === 270 &&
    Compass.mapBearingForHeading(0) === 0 &&
    Compass.mapBearingForHeading(180) === 180);

  console.log('語音訊息格式');
  check('mime 正規化去掉 codecs 參數',
    Voice.normalizeMime('audio/webm;codecs=opus') === 'audio/webm' &&
    Voice.normalizeMime('audio/mp4') === 'audio/mp4' &&
    Voice.normalizeMime('audio/x-m4a') === 'audio/mp4' &&
    Voice.normalizeMime('text/html') === null &&
    Voice.normalizeMime('') === null);
  check('錄音格式優先 mp4/aac（iPhone 可播），其次 webm',
    Voice.pickRecorderMime(() => true) === 'audio/mp4' &&
    Voice.pickRecorderMime(t => t.startsWith('audio/webm')) ===
      'audio/webm;codecs=opus' &&
    Voice.pickRecorderMime(() => false) === '');
  check('base64 驗證',
    Voice.isValidBase64(Buffer.from('fake-audio').toString('base64')) &&
    !Voice.isValidBase64('!!!not-base64!!!') && !Voice.isValidBase64(''));

  console.log('距離加權抽點');
  check('權重隨距離單調遞減',
    missionWeight(200) > missionWeight(500) &&
    missionWeight(500) > missionWeight(800) &&
    missionWeight(800) > missionWeight(1100));
  check('500m 權重約 0.29', Math.abs(missionWeight(500) - 0.291) < 0.01, missionWeight(500));
  check('1000m 權重約 0.0072（>0，無硬上限）',
    missionWeight(1000) > 0 && Math.abs(missionWeight(1000) - 0.0072) < 0.002, missionWeight(1000));
  const pos = { lat: 25.017, lng: 121.540 };
  const nearFar = [
    { id: 'near', lat: 25.0188, lng: 121.540 },   // ~200m
    { id: 'far', lat: 25.0269, lng: 121.540 },    // ~1100m
  ];
  check('加權抽：一般隨機值抽近點', weightedPick(nearFar, pos, () => 0.5).id === 'near');
  check('加權抽：極端隨機值仍可能抽遠點（無硬上限）',
    weightedPick(nearFar, pos, () => 0.9999999).id === 'far');
  check('GPS 未知退回均勻隨機',
    weightedPick(nearFar, null, () => 0).id === 'near' &&
    weightedPick(nearFar, null, () => 0.99).id === 'far');

  console.log('感染分數平分');
  check('平分四捨五入到十位數（1→500、2→250、3→170、4→130）',
    splitShare(1) === 500 && splitShare(2) === 250 &&
    splitShare(3) === 170 && splitShare(4) === 130);

  console.log('獵人雷達距離');
  check('雷達距離四捨五入到十位數',
    roundRadarM(54) === 50 && roundRadarM(55) === 60 &&
    roundRadarM(96) === 100 && roundRadarM(4) === 0);

  // 參考照片：每個任務點都放一張（內容不重要，伺服器只檢查存在與否）
  const refDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ntu-refs-'));
  for (const id of ['library','fuzhong','lake','farm','gym','eso','soclib','maingate',
    'crescent','xinsheng','law','lixian']) {
    fs.writeFileSync(path.join(refDir, id + '.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  }
  const server = spawn('node', ['server.js'],
    { cwd: __dirname,
      env: { ...process.env, PORT: '3199', REFERENCES_DIR: refDir }, stdio: 'ignore' });
  try {
    await sleep(700);
    console.log('建立房間與加入');
    // fast mode + short timers via config override for testability
    const created = await post('/api/rooms', { name: '房主', durationMin: 60, fast: true,
      config: { hideMs: 0, missionMs: 4000, exposeMs: 1500, survivalMs: 2000 } });
    check('建立房間回傳 6 碼邀請碼', created.status === 201 && created.data.code.length === 6, created);
    const code = created.data.code;
    const players = [{ name: '房主', token: created.data.token, id: created.data.playerId }];
    for (let i = 2; i <= 10; i++) {
      const j = await post(`/api/rooms/${code}/join`, { name: '玩家' + i });
      players.push({ name: '玩家' + i, token: j.data.token, id: j.data.playerId });
    }
    check('10 位玩家加入成功', players.every(p => p.token));
    const badJoin = await post('/api/rooms/ZZZZZZ/join', { name: 'x' });
    check('錯誤邀請碼被拒', badJoin.status === 404 &&
      badJoin.data.code === 'ROOM_NOT_FOUND', badJoin);
    const staleRoomAction = await post('/api/rooms/ZZZZZZ/action',
      { token: 'old-token', type: 'hostEnd' });
    check('伺服器重啟後舊房間 action 回 ROOM_NOT_FOUND',
      staleRoomAction.status === 404 &&
      staleRoomAction.data.code === 'ROOM_NOT_FOUND', staleRoomAction);
    const staleTokenAction = await post(`/api/rooms/${code}/action`,
      { token: 'not-a-real-token', type: 'heartbeat' });
    check('session 憑證失效回 INVALID_SESSION',
      staleTokenAction.status === 401 &&
      staleTokenAction.data.code === 'INVALID_SESSION', staleTokenAction);

    console.log('開始遊戲與獵人分配');
    const nonHostStart = await post(`/api/rooms/${code}/start`, { token: players[1].token });
    check('非房主不能開始', nonHostStart.status === 403);
    await post(`/api/rooms/${code}/start`, { token: players[0].token });
    let states = await Promise.all(players.map(p => getState(code, p.token)));
    const hunters = players.filter((p, i) => states[i].me.role === 'hunter');
    const runners = players.filter((p, i) => states[i].me.role === 'runner');
    check('10 人 -> 2 位獵人（15% 無條件進位）', hunters.length === 2, hunters.length);
    check('8 位逃跑者都有任務', runners.length === 8 &&
      states.filter(s => s.me.role === 'runner').every(s => s.me.mission));

    console.log('任務卡參考照');
    // refDir has photos for 12 of 17 checkpoints; mission payload must carry
    // referenceUrl only when that checkpoint's photo file exists.
    const withPhoto = new Set(['library','fuzhong','lake','farm','gym','eso',
      'soclib','maingate','crescent','xinsheng','law','lixian']);
    check('任務 payload referenceUrl 與參考照存在與否一致',
      states.filter(s => s.me.role === 'runner').every(s =>
        withPhoto.has(s.me.mission.id)
          ? s.me.mission.referenceUrl === '/api/references/' + s.me.mission.id
          : s.me.mission.referenceUrl === null));
    const refOk = await fetch(BASE + '/api/references/library');
    check('有參考照的任務點回傳圖片', refOk.status === 200 &&
      (refOk.headers.get('content-type') || '').startsWith('image/'));
    const refMissing = await fetch(BASE + '/api/references/mingda');
    check('無參考照的任務點回傳 404', refMissing.status === 404);
    const refTraversal = await fetch(BASE + '/api/references/..%2fserver');
    check('參考照路由擋路徑穿越', refTraversal.status === 404);
    const refUnknown = await fetch(BASE + '/api/references/nonexistent');
    check('未知任務點 id 回傳 404', refUnknown.status === 404);

    console.log('任務打卡');
    // 挑任務點有參考照片的逃跑者，相似度門檻測試才確定（無參考照直接接受）
    const runner = players[states.findIndex(s =>
      s.me.role === 'runner' && s.me.mission.referenceUrl)];
    const rState = await getState(code, runner.token);
    // position far away -> checkin rejected; at mission -> accepted
    await post(`/api/rooms/${code}/action`, { token: runner.token, type: 'position', lat: 25.0, lng: 121.5 });
    const farCheckin = await post(`/api/rooms/${code}/action`, { token: runner.token, type: 'checkin' });
    check('距離太遠打卡被拒', farCheckin.status === 400, farCheckin);
    await post(`/api/rooms/${code}/action`, { token: runner.token, type: 'position',
      lat: rState.me.mission.lat, lng: rState.me.mission.lng });
    const fakePhoto = Buffer.alloc(2000, 7).toString('base64');
    const noPhoto = await post(`/api/rooms/${code}/action`, { token: runner.token, type: 'checkin' });
    check('到點但沒拍照打卡被拒', noPhoto.status === 400, noPhoto);
    const lowSim = await post(`/api/rooms/${code}/action`, { token: runner.token,
      type: 'checkin', photo: fakePhoto, similarity: 0.3, method: 'mobilenet' });
    check('MobileNet 相似度低於 75% 門檻被拒且回報相似度', lowSim.status === 400 &&
      lowSim.data.similarity === 0.3 && lowSim.data.threshold === 0.75 &&
      lowSim.data.error.includes('30%'), lowSim);
    const lowSimAgain = await post(`/api/rooms/${code}/action`, { token: runner.token,
      type: 'checkin', photo: fakePhoto, similarity: 0.7, method: 'mobilenet' });
    const afterRetakeFail = await getState(code, runner.token);
    check('相似度失敗可重拍：任務不變、未暴露、未得分', lowSimAgain.status === 400 &&
      afterRetakeFail.me.mission.id === rState.me.mission.id &&
      !afterRetakeFail.me.exposedUntil && afterRetakeFail.me.scores.mission === 0,
      afterRetakeFail.me);
    const badMethod = await post(`/api/rooms/${code}/action`, { token: runner.token,
      type: 'checkin', photo: fakePhoto, similarity: 0.99, method: 'whatever' });
    check('未知 method 被拒（防亂填繞過門檻）', badMethod.status === 400, badMethod);
    const noMethod = await post(`/api/rooms/${code}/action`, { token: runner.token,
      type: 'checkin', photo: fakePhoto, similarity: 0.99 });
    check('缺 method 被拒', noMethod.status === 400, noMethod);
    await post(`/api/rooms/${code}/action`, { token: runner.token, type: 'position', lat: 25.0, lng: 121.5 });
    const farPhoto = await post(`/api/rooms/${code}/action`, { token: runner.token,
      type: 'checkin', photo: fakePhoto, similarity: 0.9, method: 'mobilenet' });
    check('GPS 太遠失敗也可重試、不算任務失敗', farPhoto.status === 400 &&
      (await getState(code, runner.token)).me.mission.id === rState.me.mission.id, farPhoto);
    await post(`/api/rooms/${code}/action`, { token: runner.token, type: 'position',
      lat: rState.me.mission.lat, lng: rState.me.mission.lng });
    const okCheckin = await post(`/api/rooms/${code}/action`, { token: runner.token,
      type: 'checkin', photo: fakePhoto, similarity: 0.82, method: 'mobilenet' });
    check('GPS 到點＋拍照＋MobileNet 相似度達 75% 打卡成功 +100',
      okCheckin.status === 200 &&
      okCheckin.data.state.me.scores.mission === 100, okCheckin.data);
    check('打卡後抽到新任務', !!okCheckin.data.state.me.mission &&
      okCheckin.data.state.me.mission.id !== rState.me.mission.id);
    // dHash fallback：門檻 0.6（模型載入失敗時）。新任務若無參考照則跳過拒絕測試
    const nextMission = okCheckin.data.state.me.mission;
    await post(`/api/rooms/${code}/action`, { token: runner.token, type: 'position',
      lat: nextMission.lat, lng: nextMission.lng });
    if (nextMission.referenceUrl) {
      const dhashLow = await post(`/api/rooms/${code}/action`, { token: runner.token,
        type: 'checkin', photo: fakePhoto, similarity: 0.5, method: 'dhash' });
      check('dHash fallback 相似度低於 60% 被拒', dhashLow.status === 400 &&
        dhashLow.data.threshold === 0.6, dhashLow);
    }
    const dhashOk = await post(`/api/rooms/${code}/action`, { token: runner.token,
      type: 'checkin', photo: fakePhoto, similarity: 0.65, method: 'dhash' });
    check('dHash fallback 相似度達 60% 打卡成功', dhashOk.status === 200 &&
      dhashOk.data.state.me.scores.mission === 200, dhashOk.data);
    const hunterState = await getState(code, hunters[0].token);
    const checkinMsg = hunterState.messages.find(m =>
      m.type === 'system' && m.text.includes('完成打卡'));
    check('全體公布打卡訊息（名字＋完成打卡）', !!checkinMsg &&
      checkinMsg.text === runner.name + ' 完成打卡', checkinMsg);
    check('打卡公布不透露任務點名稱', !!checkinMsg &&
      !checkinMsg.text.includes(rState.me.mission.name), checkinMsg);
    check('打卡照片有廣播給獵人', !!checkinMsg && checkinMsg.photo === fakePhoto);

    console.log('聊天室權限');
    await post(`/api/rooms/${code}/action`, { token: hunters[0].token, type: 'chat',
      channel: 'hunter', text: '我堵醉月湖' });
    const runnerView = await getState(code, runners[1].token);
    check('逃跑者看不到獵人頻道訊息',
      !runnerView.messages.some(m => m.text === '我堵醉月湖'));
    const hunterView = await getState(code, hunters[1].token);
    check('獵人看得到獵人頻道訊息',
      hunterView.messages.some(m => m.text === '我堵醉月湖'));
    const forbidden = await post(`/api/rooms/${code}/action`, { token: runners[1].token,
      type: 'chat', channel: 'hunter', text: '偷看' });
    check('逃跑者不能在獵人頻道發言', forbidden.status === 403);
    const voice = await post(`/api/rooms/${code}/action`, { token: runners[1].token,
      type: 'chat', channel: 'runner', kind: 'voice',
      audio: Buffer.from('fake-audio').toString('base64'), mime: 'audio/webm', durationSec: 2 });
    check('語音訊息可送出', voice.status === 200, voice);
    const voiceOpus = await post(`/api/rooms/${code}/action`, { token: runners[1].token,
      type: 'chat', channel: 'runner', kind: 'voice',
      audio: Buffer.from('fake-opus').toString('base64'),
      mime: 'audio/webm;codecs=opus', durationSec: 2 });
    const voiceState = await getState(code, runners[1].token);
    check('語音 mime 存成正規化 audio/webm（data URL 不壞）',
      voiceOpus.status === 200 &&
      voiceState.messages.some(m => m.type === 'voice' && m.mime === 'audio/webm'));
    const voiceBadMime = await post(`/api/rooms/${code}/action`, { token: runners[1].token,
      type: 'chat', channel: 'runner', kind: 'voice',
      audio: Buffer.from('x').toString('base64'), mime: 'text/html', durationSec: 1 });
    const voiceBadB64 = await post(`/api/rooms/${code}/action`, { token: runners[1].token,
      type: 'chat', channel: 'runner', kind: 'voice',
      audio: '!!!not-base64!!!', mime: 'audio/mp4', durationSec: 1 });
    check('語音壞 mime／壞 base64 被拒絕',
      voiceBadMime.status === 400 && voiceBadB64.status === 400);

    console.log('感染與計分');
    const victim = runners[1];
    const infect = await post(`/api/rooms/${code}/action`, { token: victim.token,
      type: 'infect', catcherId: hunters[0].id });
    check('被感染者變成獵人', infect.data.state.me.role === 'hunter');
    const catcherState = await getState(code, hunters[0].token);
    check('抓人獵人 +500 分', catcherState.me.scores.infection === 500, catcherState.me.scores);
    check('感染公布含剩餘存活者', catcherState.messages.some(m =>
      m.type === 'system' && m.text.includes(victim.name) && m.text.includes('剩餘存活者 7 人')));
    const victimView = await getState(code, victim.token);
    check('感染後可看獵人頻道、不可看逃跑者頻道新訊息權限切換',
      victimView.messages.some(m => m.text === '我堵醉月湖'));
    const runnerChatAfter = await post(`/api/rooms/${code}/action`, { token: victim.token,
      type: 'chat', channel: 'runner', text: '我還在' });
    check('感染後不能在逃跑者頻道發言', runnerChatAfter.status === 403);

    console.log('任務失敗暴露與存活計分（等待計時器）');
    await sleep(6200); // mission 4s timeout + exposure 1.5s + margin; survival every 2s
    const afterState = await getState(code, hunters[0].token);
    check('任務失敗有全體公布', afterState.messages.some(m =>
      m.type === 'system' && m.text.includes('任務失敗')));
    const survivor = runners[2];
    const survivorState = await getState(code, survivor.token);
    check('存活計分有累積（每間隔 +50）', survivorState.me.scores.survival >= 50,
      survivorState.me.scores);
    // Poll: exposure ends -> new mission drawn (timing may straddle a cycle)
    let gotMission = !!survivorState.me.mission;
    for (let i = 0; i < 10 && !gotMission; i++) {
      await sleep(500);
      gotMission = !!(await getState(code, survivor.token)).me.mission;
    }
    check('暴露結束後逃跑者有新任務', gotMission);
    check('已移除位置快照（state 無 snapshot）',
      (await getState(code, hunters[0].token)).snapshot === undefined);

    console.log('全滅結束與獎勵');
    const remaining = [];
    for (const p of players) {
      const s = await getState(code, p.token);
      if (s.me.role === 'runner') remaining.push(p);
    }
    for (const p of remaining) {
      await post(`/api/rooms/${code}/action`, { token: p.token, type: 'infect',
        catcherId: hunters[0].id });
    }
    const endState = await getState(code, players[0].token);
    check('全滅後遊戲結束', endState.status === 'ended' && endState.wipeout === true);
    check('結算排名存在且依總分排序', Array.isArray(endState.ranking) &&
      endState.ranking.length === 10 &&
      endState.ranking[0].score >= endState.ranking[9].score);
    check('全滅獎勵欄位存在（獵人時間 x5）',
      endState.ranking.every(p => typeof p.scores.wipeoutBonus === 'number'));
    check('全滅不發存活獎勵', endState.ranking.every(p => p.scores.survivorBonus === 0));

    console.log('重連');
    const rejoin = await post(`/api/rooms/${code}/join`, { token: players[0].token });
    check('用 token 可重連同一玩家', rejoin.status === 200 &&
      rejoin.data.playerId === players[0].id);

    console.log('獵人閒置不暴露（機制已移除）');
    const room2 = await post('/api/rooms', { name: 'A', durationMin: 60, fast: true,
      config: { hideMs: 0, exposeMs: 5000, missionMs: 60000 } });
    const code2 = room2.data.code;
    const joinB = await post(`/api/rooms/${code2}/join`, { name: 'B' });
    await post(`/api/rooms/${code2}/start`, { token: room2.data.token });
    await sleep(3200);
    const sA = await getState(code2, room2.data.token);
    check('獵人閒置無全體公布', !sA.messages.some(m =>
      m.type === 'system' && m.text.includes('太久沒有感染')));
    const hunterP = sA.me.role === 'hunter' ? sA : await getState(code2, joinB.data.token);
    check('閒置獵人不處於暴露狀態', !hunterP.me.exposedUntil);

    console.log('無參考照片時照片直接接受');
    const emptyRefDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ntu-refs-empty-'));
    const server2 = spawn('node', ['server.js'],
      { cwd: __dirname,
        env: { ...process.env, PORT: '3200', REFERENCES_DIR: emptyRefDir },
        stdio: 'ignore' });
    try {
      await sleep(700);
      const post2 = async (path2, body) => {
        const r = await fetch('http://localhost:3200' + path2, { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {}) });
        return { status: r.status, data: await r.json().catch(() => ({})) };
      };
      const room3 = await post2('/api/rooms', { name: 'C', durationMin: 60, fast: true,
        config: { hideMs: 0, missionMs: 60000 } });
      const joinD = await post2(`/api/rooms/${room3.data.code}/join`, { name: 'D' });
      for (const tk of [room3.data.token, joinD.data.token]) {
        await post2(`/api/rooms/${room3.data.code}/action`, { token: tk, type: 'modelReady' });
      }
      await post2(`/api/rooms/${room3.data.code}/start`, { token: room3.data.token });
      const toks = [room3.data.token, joinD.data.token];
      let runnerTok = null, runnerMission = null;
      for (const tok of toks) {
        const st = (await (await fetch(
          `http://localhost:3200/api/rooms/${room3.data.code}/state?token=${tok}`)).json()).state;
        if (st.me.role === 'runner') { runnerTok = tok; runnerMission = st.me.mission; }
      }
      await post2(`/api/rooms/${room3.data.code}/action`,
        { token: runnerTok, type: 'position', lat: runnerMission.lat, lng: runnerMission.lng });
      const noRefCheckin = await post2(`/api/rooms/${room3.data.code}/action`,
        { token: runnerTok, type: 'checkin',
          photo: Buffer.alloc(2000, 9).toString('base64') });
      check('無參考照片：GPS 到點＋拍照即打卡成功（不需相似度）',
        noRefCheckin.status === 200 &&
        noRefCheckin.data.state.me.scores.mission === 100, noRefCheckin);
      const simCheckin = await post2(`/api/rooms/${room3.data.code}/action`,
        { token: runnerTok, type: 'checkin', simulate: true });
      check('simulate 已移除：無照片打卡被拒', simCheckin.status === 400, simCheckin);
    } finally { server2.kill(); }


    console.log('出界判定（毒圈式遞增扣分）');
    const room4 = await post('/api/rooms', { name: 'OOB房主', durationMin: 60, fast: true,
      config: { hideMs: 0, missionMs: 600000,
        survivalMs: 600000, outOfBoundsMs: 2000, outOfBoundsGraceMs: 0,
        outOfBoundsTickMs: 1000 } });
    const code4 = room4.data.code;
    const oobPlayers = [{ name: 'OOB房主', token: room4.data.token, id: room4.data.playerId }];
    for (const nm of ['OOB乙', 'OOB丙']) {
      const j = await post(`/api/rooms/${code4}/join`, { name: nm });
      oobPlayers.push({ name: nm, token: j.data.token, id: j.data.playerId });
    }
    await post(`/api/rooms/${code4}/start`, { token: oobPlayers[0].token });
    const oobStates = await Promise.all(oobPlayers.map(p => getState(code4, p.token)));
    const oobHunter = oobPlayers[oobStates.findIndex(s2 => s2.me.role === 'hunter')];
    const oobRunners = oobPlayers.filter((p, i) => oobStates[i].me.role === 'runner');
    const oobRunner = oobRunners[0];
    check('狀態含邊界多邊形', Array.isArray(oobStates[0].boundary) &&
      oobStates[0].boundary.length >= 4);
    const INSIDE = { lat: 25.0173, lng: 121.5400 };
    const OUTSIDE = { lat: 25.0, lng: 121.5 };
    await post(`/api/rooms/${code4}/action`, { token: oobRunner.token, type: 'position', ...INSIDE });
    let oobState = await getState(code4, oobRunner.token);
    check('界內位置不觸發出界警告', oobState.me.outSince === null && !oobState.me.outDeadline);
    for (let i = 0; i < 10; i++) {
      await realCheckin(code4, oobRunner.token);
    }
    oobState = await getState(code4, oobRunner.token);
    check('出界測試前先累積 1000 分', oobState.me.score === 1000, oobState.me.score);
    await post(`/api/rooms/${code4}/action`, { token: oobRunner.token, type: 'position', ...OUTSIDE });
    oobState = await getState(code4, oobRunner.token);
    check('剛出界只警告倒數、尚未扣分', !!oobState.me.outDeadline &&
      oobState.me.score === 1000 && oobState.me.role === 'runner', oobState.me);
    await sleep(600); // < 2s threshold
    await post(`/api/rooms/${code4}/action`, { token: oobRunner.token, type: 'position', ...INSIDE });
    oobState = await getState(code4, oobRunner.token);
    check('門檻內返回界內：計時重置、不扣分', oobState.me.outSince === null &&
      oobState.me.score === 1000 && (oobState.me.scores.penalty || 0) === 0, oobState.me);
    // Escalation: judged at +2s deduct 10, then every 1s: 20,40,80,160,200(cap),200
    await post(`/api/rooms/${code4}/action`, { token: oobRunner.token, type: 'position', ...OUTSIDE });
    for (let i = 0; i < 25; i++) { // poll: server tick is 1s, judgement may land late
      oobState = await getState(code4, oobRunner.token);
      if (oobState.me.scores.penalty >= 10) break;
      await sleep(200);
    }
    check('判定出界先扣 10 分、仍是逃跑者', oobState.me.scores.penalty === 10 &&
      oobState.me.role === 'runner', oobState.me.scores);
    check('出界只公布一次「XX 出界，開始扣分」', oobState.messages.filter(m =>
      m.type === 'system' && m.text === oobRunner.name + ' 出界，開始扣分').length === 1);
    check('玩家看得到下一次扣分金額與時間', oobState.me.outNextPenalty === 20 &&
      !!oobState.me.outNextDeductAt, oobState.me);
    for (let i = 0; i < 40; i++) { // +20+40+80+160+200(cap) = 510 total
      oobState = await getState(code4, oobRunner.token);
      if (oobState.me.scores.penalty >= 510) break;
      await sleep(200);
    }
    check('遞增扣分 10/20/40/80/160 後上限 200（累計 510）',
      oobState.me.scores.penalty === 510 && oobState.me.score === 490,
      oobState.me.scores);
    check('扣分期間不重複公布', oobState.messages.filter(m =>
      m.type === 'system' && m.text === oobRunner.name + ' 出界，開始扣分').length === 1);
    // Return inside: stops + resets escalation
    await post(`/api/rooms/${code4}/action`, { token: oobRunner.token, type: 'position', ...INSIDE });
    await sleep(1500);
    oobState = await getState(code4, oobRunner.token);
    check('返回界內停止扣分', oobState.me.scores.penalty === 510 &&
      oobState.me.outSince === null, oobState.me.scores);
    await post(`/api/rooms/${code4}/action`, { token: oobRunner.token, type: 'position', ...OUTSIDE });
    for (let i = 0; i < 25; i++) {
      oobState = await getState(code4, oobRunner.token);
      if (oobState.me.scores.penalty >= 520) break;
      await sleep(200);
    }
    check('再次出界遞增重置、從 10 分重新扣', oobState.me.scores.penalty === 520,
      oobState.me.scores);
    await post(`/api/rooms/${code4}/action`, { token: oobRunner.token, type: 'position', ...INSIDE });
    // Hunter outside: same escalating deduction, not removed
    await post(`/api/rooms/${code4}/action`, { token: oobRunners[1].token,
      type: 'infect', catcherId: oobHunter.id });
    let hunterOob = await getState(code4, oobHunter.token);
    check('獵人出界測試前先有感染分 500', hunterOob.me.scores.infection === 500);
    await post(`/api/rooms/${code4}/action`, { token: oobHunter.token, type: 'position', ...OUTSIDE });
    for (let i = 0; i < 30; i++) { // judged 10 + next tick 20 = 30
      hunterOob = await getState(code4, oobHunter.token);
      if (hunterOob.me.scores.penalty >= 30) break;
      await sleep(200);
    }
    check('獵人出界同樣遞增扣分（10+20）、仍是獵人', hunterOob.me.scores.penalty === 30 &&
      hunterOob.me.score === 470 && hunterOob.me.role === 'hunter', hunterOob.me);
    check('獵人出界有公布', hunterOob.messages.some(m =>
      m.type === 'system' && m.text === oobHunter.name + ' 出界，開始扣分'));

    console.log('感染平分（20 公尺內獵人）與備案');
    async function splitRoom(n, label) {
      const r = await post('/api/rooms', { name: label + '房主', durationMin: 60, fast: true, config: { hideMs: 0 } });
      const c = r.data.code;
      const ps = [{ name: label + '房主', token: r.data.token, id: r.data.playerId }];
      for (let i = 2; i <= n; i++) {
        const j = await post(`/api/rooms/${c}/join`, { name: label + i });
        ps.push({ name: label + i, token: j.data.token, id: j.data.playerId });
      }
      await post(`/api/rooms/${c}/start`, { token: ps[0].token });
      const sts = await Promise.all(ps.map(x => getState(c, x.token)));
      return { code: c,
        hunters: ps.filter((x, i) => sts[i].me.role === 'hunter'),
        runners: ps.filter((x, i) => sts[i].me.role === 'runner') };
    }
    const NEAR = { lat: 25.0170, lng: 121.5400 };
    for (const [n, expectHunters, expectShare] of [[5, 1, 500], [10, 2, 250], [14, 3, 170]]) {
      const room = await splitRoom(n, '平分' + n + '-');
      check(`平分測試房 ${n} 人有 ${expectHunters} 位獵人`, room.hunters.length === expectHunters, room.hunters.length);
      for (const h of room.hunters)
        await post(`/api/rooms/${room.code}/action`, { token: h.token, type: 'position', ...NEAR });
      await post(`/api/rooms/${room.code}/action`, { token: room.runners[0].token, type: 'position', ...NEAR });
      const inf = await post(`/api/rooms/${room.code}/action`,
        { token: room.runners[0].token, type: 'infect' }); // no catcherId: auto-split
      check(`${expectHunters} 位獵人在 20 公尺內自動平分、不用選抓人者`, inf.status === 200, inf);
      for (const h of room.hunters) {
        const hs = await getState(room.code, h.token);
        check(`平分獵人 ${h.name} 得 ${expectShare} 分`, hs.me.scores.infection === expectShare, hs.me.scores);
      }
      if (expectHunters > 1) {
        const hs = await getState(room.code, room.hunters[0].token);
        check('平分公布寫明獵人名字與各得分', hs.messages.some(m =>
          m.type === 'system' && m.text.includes('平分') &&
          room.hunters.every(h => m.text.includes(h.name))), hs.messages.slice(-3));
      }
    }
    // Fallback: no hunter within 20m -> needCatcher, then pick one for full 500
    const fb = await splitRoom(5, '備案-');
    await post(`/api/rooms/${fb.code}/action`, { token: fb.runners[0].token, type: 'position', ...NEAR });
    await post(`/api/rooms/${fb.code}/action`, { token: fb.hunters[0].token, type: 'position', lat: 25.0200, lng: 121.5400 });
    const need = await post(`/api/rooms/${fb.code}/action`, { token: fb.runners[0].token, type: 'infect' });
    check('附近無獵人時要求選抓人者（needCatcher）', need.status === 409 && need.data.needCatcher === true, need);
    const fbInf = await post(`/api/rooms/${fb.code}/action`,
      { token: fb.runners[0].token, type: 'infect', catcherId: fb.hunters[0].id });
    check('備案選獵人感染成功', fbInf.status === 200, fbInf);
    const fbHunter = await getState(fb.code, fb.hunters[0].token);
    check('備案獵人拿全分 500', fbHunter.me.scores.infection === 500, fbHunter.me.scores);

    console.log('打卡成功獵人快照獎勵');
    const snap = await splitRoom(10, '快照-'); // 2 hunters, 8 runners
    const [snapRunner, snapOther] = snap.runners;
    await post(`/api/rooms/${snap.code}/action`,
      { token: snap.hunters[0].token, type: 'position', lat: 25.0180, lng: 121.5400 });
    const snapCheckin = await realCheckin(snap.code, snapRunner.token);
    const snap1 = snapCheckin.data.state.me.hunterSnapshot;
    check('打卡成功者拿到獵人快照（含時間戳）', !!snap1 &&
      typeof snap1.at === 'number' && snap1.hunters.length === 1 &&
      snap1.hunters[0].id === snap.hunters[0].id &&
      snap1.hunters[0].lat === 25.0180 && snap1.hunters[0].lng === 121.5400, snap1);
    check('其他逃跑者沒有獵人快照',
      (await getState(snap.code, snapOther.token)).me.hunterSnapshot === null);
    check('獵人自己沒有獵人快照',
      (await getState(snap.code, snap.hunters[0].token)).me.hunterSnapshot === null);
    // Second hunter appears + first hunter moves: frozen until next check-in
    await post(`/api/rooms/${snap.code}/action`,
      { token: snap.hunters[1].token, type: 'position', lat: 25.0190, lng: 121.5410 });
    await post(`/api/rooms/${snap.code}/action`,
      { token: snap.hunters[0].token, type: 'position', lat: 25.0200, lng: 121.5420 });
    const snapFrozen = (await getState(snap.code, snapRunner.token)).me.hunterSnapshot;
    check('快照凍結不即時更新', !!snapFrozen && snapFrozen.at === snap1.at &&
      snapFrozen.hunters.length === 1 && snapFrozen.hunters[0].lat === 25.0180, snapFrozen);
    const snapCheckin2 = await realCheckin(snap.code, snapRunner.token);
    const snap2 = snapCheckin2.data.state.me.hunterSnapshot;
    check('下次打卡成功換新快照（兩位獵人新位置）', !!snap2 &&
      snap2.at >= snap1.at && snap2.hunters.length === 2 &&
      snap2.hunters.find(h => h.id === snap.hunters[0].id).lat === 25.0200 &&
      snap2.hunters.find(h => h.id === snap.hunters[1].id).lat === 25.0190, snap2);
    const snapInfect = await post(`/api/rooms/${snap.code}/action`,
      { token: snapRunner.token, type: 'infect', catcherId: snap.hunters[0].id });
    check('被感染後獵人快照清除', snapInfect.status === 200 &&
      snapInfect.data.state.me.role === 'hunter' &&
      snapInfect.data.state.me.hunterSnapshot === null, snapInfect.data.state.me);


    console.log('開局躲藏期');
    const hideRoom = await post('/api/rooms', { name: '躲藏房主', durationMin: 60, fast: true });
    const hideCode = hideRoom.data.code;
    const hideJoin = await post(`/api/rooms/${hideCode}/join`, { name: '躲藏玩家' });
    await post(`/api/rooms/${hideCode}/start`, { token: hideRoom.data.token });
    const hideStates = await Promise.all([
      getState(hideCode, hideRoom.data.token), getState(hideCode, hideJoin.data.token)]);
    const hideRunnerState = hideStates.find(x => x.me.role === 'runner');
    const hideRunnerToken = hideStates[0].me.role === 'runner'
      ? hideRoom.data.token : hideJoin.data.token;
    const hideHunterId = hideStates.find(x => x.me.role === 'hunter').me.id;
    check('快速測試躲藏期為 10 秒且 phase=hide', hideRunnerState.phase === 'hide' &&
      Math.abs((hideRunnerState.hideEndsAt - hideRunnerState.startedAt) - 10000) < 100,
      hideRunnerState);
    check('躲藏期不派任務', hideRunnerState.me.mission === null);
    check('躲藏期有全體公布', hideRunnerState.messages.some(m =>
      m.type === 'system' && m.text.includes('躲藏期 10 秒')));
    const hideInfect = await post(`/api/rooms/${hideCode}/action`,
      { token: hideRunnerToken, type: 'infect', catcherId: hideHunterId });
    check('躲藏期伺服器拒絕感染', hideInfect.status === 409 &&
      hideInfect.data.hideEndsAt === hideRunnerState.hideEndsAt, hideInfect);
    // Short hide phase: transition assigns first mission and announces hunt.
    const huntRoom = await post('/api/rooms', { name: '出發房主', durationMin: 60, fast: true,
      config: { hideMs: 1200, missionMs: 60000 } });
    const huntCode = huntRoom.data.code;
    const huntJoin = await post(`/api/rooms/${huntCode}/join`, { name: '出發玩家' });
    await post(`/api/rooms/${huntCode}/start`, { token: huntRoom.data.token });
    let huntStates = await Promise.all([
      getState(huntCode, huntRoom.data.token), getState(huntCode, huntJoin.data.token)]);
    check('短躲藏期開始時 phase=hide', huntStates[0].phase === 'hide');
    for (let i = 0; i < 20 && huntStates[0].phase !== 'hunt'; i++) {
      await sleep(250);
      huntStates = await Promise.all([
        getState(huntCode, huntRoom.data.token), getState(huntCode, huntJoin.data.token)]);
    }
    const huntRunnerIdx = huntStates.findIndex(x => x.me.role === 'runner');
    const huntHunter = huntStates.find(x => x.me.role === 'hunter').me;
    check('躲藏期結束 phase=hunt 並派第一個任務', huntStates[0].phase === 'hunt' &&
      !!huntStates[huntRunnerIdx].me.mission, huntStates[huntRunnerIdx].me);
    check('躲藏期結束有「獵人出發」公布', huntStates[0].messages.some(m =>
      m.type === 'system' && m.text.includes('獵人出發')));
    const huntInfect = await post(`/api/rooms/${huntCode}/action`, {
      token: huntRunnerIdx === 0 ? huntRoom.data.token : huntJoin.data.token,
      type: 'infect', catcherId: huntHunter.id });
    check('躲藏期結束後可感染', huntInfect.status === 200, huntInfect);

    console.log('房主控制：踢除與提前結束');
    const lobbyRoom = await post('/api/rooms', { name: '大廳房主', durationMin: 60, fast: true,
      config: { hideMs: 0 } });
    const lobbyJoin1 = await post(`/api/rooms/${lobbyRoom.data.code}/join`, { name: '大廳甲' });
    const lobbyJoin2 = await post(`/api/rooms/${lobbyRoom.data.code}/join`, { name: '大廳乙' });
    const lobbyKick = await post(`/api/rooms/${lobbyRoom.data.code}/action`,
      { token: lobbyRoom.data.token, type: 'hostKick', targetId: lobbyJoin2.data.playerId });
    check('房主可在大廳踢除玩家', lobbyKick.status === 200 &&
      lobbyKick.data.state.players.length === 2 &&
      !lobbyKick.data.state.players.some(x => x.id === lobbyJoin2.data.playerId), lobbyKick);
    const hostRoom = await post('/api/rooms', { name: '控制房主', durationMin: 60, fast: true,
      config: { hideMs: 0, missionMs: 60000 } });
    const hostCode = hostRoom.data.code;
    const hostPlayers = [{ name: '控制房主', token: hostRoom.data.token, id: hostRoom.data.playerId }];
    for (let i = 2; i <= 5; i++) {
      const j = await post(`/api/rooms/${hostCode}/join`, { name: '控制玩家' + i });
      hostPlayers.push({ name: '控制玩家' + i, token: j.data.token, id: j.data.playerId });
    }
    await post(`/api/rooms/${hostCode}/start`, { token: hostRoom.data.token });
    const hostStates = await Promise.all(hostPlayers.map(x => getState(hostCode, x.token)));
    const kickTargetIdx = hostStates.findIndex((x, i) => i !== 0 && x.me.role === 'runner');
    const kickTarget = hostPlayers[kickTargetIdx];
    const aliveBeforeKick = hostStates[0].aliveRunners;
    const nonHostEnd = await post(`/api/rooms/${hostCode}/action`,
      { token: hostPlayers[1].token, type: 'hostEnd' });
    const nonHostKick = await post(`/api/rooms/${hostCode}/action`,
      { token: hostPlayers[1].token, type: 'hostKick', targetId: kickTarget.id });
    check('非房主不能提前結束或踢除', nonHostEnd.status === 403 && nonHostKick.status === 403);
    const kickSelf = await post(`/api/rooms/${hostCode}/action`,
      { token: hostRoom.data.token, type: 'hostKick', targetId: hostRoom.data.playerId });
    check('房主不能踢除自己', kickSelf.status === 400, kickSelf);
    const hostKick = await post(`/api/rooms/${hostCode}/action`,
      { token: hostRoom.data.token, type: 'hostKick', targetId: kickTarget.id });
    check('房主踢除逃跑者：不算存活者且公布', hostKick.status === 200 &&
      hostKick.data.state.aliveRunners === aliveBeforeKick - 1 &&
      !hostKick.data.state.players.some(x => x.id === kickTarget.id) &&
      hostKick.data.state.messages.some(m => m.type === 'system' &&
        m.text === kickTarget.name + ' 已被房主移出遊戲'), hostKick.data.state);
    const kickedStateRes = await fetch(
      `${BASE}/api/rooms/${hostCode}/state?token=${kickTarget.token}`);
    check('被踢玩家憑證失效', kickedStateRes.status === 401);
    // Seed scores / team chat so the rematch reset below has something to clear.
    const remainingPlayers = hostPlayers.filter(x => x.id !== kickTarget.id);
    const rematchStates = await Promise.all(
      remainingPlayers.map(x => getState(hostCode, x.token)));
    const rematchHunter =
      remainingPlayers[rematchStates.findIndex(x => x.me.role === 'hunter')];
    const rematchRunners = remainingPlayers.filter((x, i) =>
      rematchStates[i].me.role === 'runner');
    await realCheckin(hostCode, rematchRunners[0].token);
    await post(`/api/rooms/${hostCode}/action`, { token: rematchRunners[0].token,
      type: 'chat', channel: 'runner', text: '上一局逃跑者秘密' });
    await post(`/api/rooms/${hostCode}/action`, { token: rematchRunners[0].token,
      type: 'chat', channel: 'all', text: '上一局全體訊息' });
    await post(`/api/rooms/${hostCode}/action`, { token: rematchRunners[1].token,
      type: 'infect', catcherId: rematchHunter.id });
    const hostEnd = await post(`/api/rooms/${hostCode}/action`,
      { token: hostRoom.data.token, type: 'hostEnd' });
    check('房主提前結束並顯示排名（被踢者不在排名）', hostEnd.status === 200 &&
      hostEnd.data.state.status === 'ended' && hostEnd.data.state.wipeout === false &&
      hostEnd.data.state.ranking.length === 4 &&
      !hostEnd.data.state.ranking.some(x => x.id === kickTarget.id) &&
      hostEnd.data.state.messages.some(m => m.type === 'system' &&
        m.text.includes('房主提前結束遊戲')) &&
      hostEnd.data.state.ranking.every(x => x.scores.survivorBonus === 0), hostEnd.data.state);
    const kickAfterEnd = await post(`/api/rooms/${hostCode}/action`,
      { token: hostRoom.data.token, type: 'hostKick', targetId: hostPlayers[1].id });
    check('遊戲結束後不能再踢除', kickAfterEnd.status === 409, kickAfterEnd);

    console.log('結算後同房再來一局（邀請碼不變、原玩家不用重加）');
    check('結算 state 仍帶邀請碼', hostEnd.data.state.code === hostCode, hostEnd.data.state);
    const nonHostReset = await post(`/api/rooms/${hostCode}/action`,
      { token: remainingPlayers.find(x => x.id !== hostRoom.data.playerId).token,
        type: 'hostReset' });
    check('非房主不能回到大廳再來一局', nonHostReset.status === 403, nonHostReset);
    const hostReset = await post(`/api/rooms/${hostCode}/action`,
      { token: hostRoom.data.token, type: 'hostReset' });
    const resetState = hostReset.data.state;
    check('房主回到大廳：同一邀請碼、同一批玩家、排名清除',
      hostReset.status === 200 && resetState.code === hostCode &&
      resetState.status === 'lobby' && resetState.phase === 'lobby' &&
      resetState.ranking === null && resetState.startedAt === null &&
      resetState.endsAt === null && resetState.wipeout === false &&
      resetState.players.length === remainingPlayers.length &&
      remainingPlayers.every(x => resetState.players.some(p => p.id === x.id)),
      resetState);
    check('重置後角色／分數／任務／統計全部歸零',
      resetState.me.role === null && resetState.me.mission === null &&
      resetState.aliveRunners === 0 &&
      resetState.players.every(p => p.role === null && p.score === 0 &&
        Object.values(p.scores).every(v => v === 0) &&
        p.missionsDone === 0 && p.infections === 0), resetState.players);
    check('重置公布邀請碼且上一局隊伍頻道訊息不外流',
      resetState.messages.some(m => m.type === 'system' &&
        m.text.includes('同一房間再來一局') && m.text.includes(hostCode)) &&
      resetState.messages.some(m => m.text === '上一局全體訊息') &&
      !resetState.messages.some(m => m.text === '上一局逃跑者秘密'),
      resetState.messages.slice(-4));
    const guestState = await getState(hostCode, remainingPlayers[1].token);
    check('原玩家 token 不變、直接回到同一大廳',
      guestState.status === 'lobby' && guestState.code === hostCode &&
      guestState.me.id === remainingPlayers[1].id, guestState.me);
    const lateJoin = await post(`/api/rooms/${hostCode}/join`, { name: '新朋友' });
    check('回到大廳後新朋友可用同一邀請碼加入', lateJoin.status === 201 &&
      lateJoin.data.code === hostCode &&
      lateJoin.data.state.players.length === remainingPlayers.length + 1, lateJoin);
    const rematchStart = await post(`/api/rooms/${hostCode}/start`,
      { token: hostRoom.data.token });
    check('同一房間可直接開始新局（重新抽角色、逃跑者有任務）',
      rematchStart.status === 200 && rematchStart.data.state.status === 'playing' &&
      rematchStart.data.state.code === hostCode &&
      rematchStart.data.state.players.every(p => p.role && p.score === 0) &&
      rematchStart.data.state.players.filter(p => p.role === 'hunter').length === 1,
      rematchStart.data.state);
    const resetWhilePlaying = await post(`/api/rooms/${hostCode}/action`,
      { token: hostRoom.data.token, type: 'hostReset' });
    check('遊戲進行中不能回到大廳', resetWhilePlaying.status === 409, resetWhilePlaying);
    await post(`/api/rooms/${hostCode}/action`,
      { token: hostRoom.data.token, type: 'hostEnd' });


    console.log('時間到存活獎勵 +300');
    const bonusRoom = await post('/api/rooms', { name: '存活房主', durationMin: 0.03, fast: true,
      config: { hideMs: 0, missionMs: 600000, survivalMs: 600000 } });
    const bonusCode = bonusRoom.data.code;
    const bonusJoin = await post(`/api/rooms/${bonusCode}/join`, { name: '存活玩家' });
    await post(`/api/rooms/${bonusCode}/start`, { token: bonusRoom.data.token });
    let bonusState = await getState(bonusCode, bonusRoom.data.token);
    for (let i = 0; i < 30 && bonusState.status !== 'ended'; i++) {
      await sleep(250);
      bonusState = await getState(bonusCode, bonusRoom.data.token);
    }
    const bonusRunner = bonusState.ranking.find(x => x.role === 'runner');
    const bonusHunter = bonusState.ranking.find(x => x.role === 'hunter');
    check('時間到存活逃跑者 +300、獵人無存活獎勵', bonusState.status === 'ended' &&
      bonusState.wipeout === false && bonusRunner.scores.survivorBonus === 300 &&
      bonusRunner.score >= 300 && bonusHunter.scores.survivorBonus === 0, bonusState.ranking);
    check('時間到公布含存活獎勵', bonusState.messages.some(m =>
      m.type === 'system' && m.text.includes('存活逃跑者各 +300 分')));


    console.log('離線判定／存活分只計在線／重連保留');
    async function waitKeepingActive(codeX, tokens, totalMs) {
      const until = Date.now() + totalMs;
      while (Date.now() < until) {
        for (const tok of tokens)
          await post(`/api/rooms/${codeX}/action`, { token: tok, type: 'heartbeat' });
        await sleep(Math.min(350, Math.max(0, until - Date.now())));
      }
    }
    async function offlineRoom(n, label, config, durationMin = 60) {
      const r = await post('/api/rooms', { name: label + '房主', durationMin, fast: true, config });
      const c = r.data.code;
      const ps = [{ name: label + '房主', token: r.data.token, id: r.data.playerId }];
      for (let i = 2; i <= n; i++) {
        const j = await post(`/api/rooms/${c}/join`, { name: label + i });
        ps.push({ name: label + i, token: j.data.token, id: j.data.playerId });
      }
      await post(`/api/rooms/${c}/start`, { token: ps[0].token });
      const sts = await Promise.all(ps.map(x => getState(c, x.token)));
      return { code: c, host: ps[0],
        hunters: ps.filter((x, i) => sts[i].me.role === 'hunter'),
        runners: ps.filter((x, i) => sts[i].me.role === 'runner') };
    }
    // NOTE: getState touches that player, so observe the offline target
    // through another player's state.
    const offA = await offlineRoom(3, '離線甲-', { hideMs: 0, missionMs: 600000,
      survivalMs: 1000, offlineMs: 800, offlineKickMs: 60000 });
    const offTarget = offA.runners.find(x => x.id !== offA.host.id);
    const offObserver = offA.runners.find(x => x.id !== offTarget.id);
    await realCheckin(offA.code, offTarget.token); // +100, then go silent
    await waitKeepingActive(offA.code,
      [offA.hunters[0].token, offObserver.token], 2600);
    let offView = await getState(offA.code, offObserver.token);
    let offTargetView = offView.players.find(x => x.id === offTarget.id);
    check('60 秒級門檻後玩家清單標示離線（縮短設定驗證）',
      offTargetView.offline === true &&
      offView.players.find(x => x.id === offObserver.id).offline === false, offView.players);
    check('離線逃跑者仍算存活', offView.aliveRunners === 2 &&
      offView.messages.some(m => m.type === 'system' &&
        m.text === offTarget.name + ' 已離線'), offView.messages.slice(-3));
    check('離線期間存活分未累積到第一個間隔', offTargetView.scores.survival === 0 &&
      offTargetView.score === 100, offTargetView);
    await waitKeepingActive(offA.code,
      [offA.hunters[0].token, offObserver.token], 2200);
    offView = await getState(offA.code, offObserver.token);
    offTargetView = offView.players.find(x => x.id === offTarget.id);
    check('持續離線存活分仍不增加', offTargetView.scores.survival === 0 &&
      offTargetView.score === 100, offTargetView);
    const offRejoin = await post(`/api/rooms/${offA.code}/join`, { token: offTarget.token });
    check('10 分鐘內重連保留身份／角色／分數', offRejoin.status === 200 &&
      offRejoin.data.playerId === offTarget.id &&
      offRejoin.data.state.me.role === 'runner' &&
      offRejoin.data.state.me.score === 100 &&
      offRejoin.data.state.me.offline === false, offRejoin.data);
    check('重連有全體公布', offRejoin.data.state.messages.some(m =>
      m.type === 'system' && m.text === offTarget.name + ' 已重新連線'));
    await waitKeepingActive(offA.code,
      [offTarget.token, offA.hunters[0].token, offObserver.token], 1700);
    const offBackView = await getState(offA.code, offObserver.token);
    const offBackTarget = offBackView.players.find(x => x.id === offTarget.id);
    check('重連後存活分恢復累積（在線時間計入）',
      offBackTarget.offline === false && offBackTarget.scores.survival >= 100,
      offBackTarget);

    console.log('結束時離線：列入排名、不算存活者、獵人全滅獎勵');
    const offB = await offlineRoom(2, '離線乙-', { hideMs: 0, missionMs: 600000,
      survivalMs: 600000, offlineMs: 700, offlineKickMs: 60000 }, 0.12); // 7.2s game
    const offBHunter = offB.hunters[0], offBRunner = offB.runners[0];
    let offBState = await getState(offB.code, offBHunter.token);
    for (let i = 0; i < 40 && offBState.status !== 'ended'; i++) {
      await post(`/api/rooms/${offB.code}/action`,
        { token: offBHunter.token, type: 'heartbeat' });
      await sleep(350);
      offBState = await getState(offB.code, offBHunter.token);
    }
    const offBRankRunner = (offBState.ranking || []).find(x => x.id === offBRunner.id);
    const offBRankHunter = (offBState.ranking || []).find(x => x.id === offBHunter.id);
    check('剩餘逃跑者都在離線：遊戲以全滅結束', offBState.status === 'ended' &&
      offBState.wipeout === true, offBState);
    check('結束時離線者列入排名但無存活獎勵、標示離線', !!offBRankRunner &&
      offBRankRunner.scores.survivorBonus === 0 && offBRankRunner.offline === true,
      offBState.ranking);
    check('獵人拿全滅獎勵（分鐘x5）但無感染 500', !!offBRankHunter &&
      offBRankHunter.scores.wipeoutBonus >= 1 &&
      offBRankHunter.scores.infection === 0, offBRankHunter);
    check('離線全滅有公布說明', offBState.messages.some(m =>
      m.type === 'system' && m.text.includes('不算存活者') &&
      m.text.includes('獵人全滅獲勝')), offBState.messages.slice(-3));

    console.log('結束時一人在線一離線：只有在線者拿存活獎勵');
    const offD = await offlineRoom(3, '離線丁-', { hideMs: 0, missionMs: 600000,
      survivalMs: 600000, offlineMs: 700, offlineKickMs: 60000 }, 0.08); // 4.8s game
    const offDOffline = offD.runners.find(x => x.id !== offD.host.id);
    const offDOnline = offD.runners.find(x => x.id !== offDOffline.id);
    let offDState = await getState(offD.code, offDOnline.token);
    for (let i = 0; i < 40 && offDState.status !== 'ended'; i++) {
      await post(`/api/rooms/${offD.code}/action`,
        { token: offDOnline.token, type: 'heartbeat' });
      await post(`/api/rooms/${offD.code}/action`,
        { token: offD.hunters[0].token, type: 'heartbeat' });
      await sleep(350);
      offDState = await getState(offD.code, offDOnline.token);
    }
    const offDRankOnline = (offDState.ranking || []).find(x => x.id === offDOnline.id);
    const offDRankOffline = (offDState.ranking || []).find(x => x.id === offDOffline.id);
    check('有在線存活者時不算全滅', offDState.status === 'ended' &&
      offDState.wipeout === false, offDState);
    check('在線存活者 +300、離線者列入排名無獎勵',
      !!offDRankOnline && offDRankOnline.scores.survivorBonus === 300 &&
      !!offDRankOffline && offDRankOffline.scores.survivorBonus === 0 &&
      offDRankOffline.offline === true, offDState.ranking);

    console.log('連續離線自動移出（縮短設定驗證 10 分鐘規則）');
    const offC = await offlineRoom(3, '離線丙-', { hideMs: 0, missionMs: 600000,
      survivalMs: 600000, offlineMs: 500, offlineKickMs: 2500 });
    const offCTarget = offC.runners.find(x => x.id !== offC.host.id);
    const offCObserver = offC.runners.find(x => x.id !== offCTarget.id);
    let offCState = await getState(offC.code, offCObserver.token);
    for (let i = 0; i < 30 &&
        offCState.players.some(x => x.id === offCTarget.id); i++) {
      await post(`/api/rooms/${offC.code}/action`,
        { token: offCObserver.token, type: 'heartbeat' });
      await post(`/api/rooms/${offC.code}/action`,
        { token: offC.hunters[0].token, type: 'heartbeat' });
      await sleep(350);
      offCState = await getState(offC.code, offCObserver.token);
    }
    check('連續離線達門檻自動移出並公布', offCState.status === 'playing' &&
      !offCState.players.some(x => x.id === offCTarget.id) &&
      offCState.aliveRunners === 1 &&
      offCState.messages.some(m => m.type === 'system' &&
        m.text.includes(offCTarget.name) && m.text.includes('已被移出遊戲')),
      offCState.messages.slice(-3));
    const offCKickedRes = await fetch(
      `${BASE}/api/rooms/${offC.code}/state?token=${offCTarget.token}`);
    check('自動移出後憑證失效', offCKickedRes.status === 401);
    const offCLateRejoin = await post(`/api/rooms/${offC.code}/join`,
      { token: offCTarget.token });
    check('自動移出後不能再重連回遊戲', offCLateRejoin.status === 409, offCLateRejoin);

    console.log('獵人雷達（距離-only）');
    async function radarRoom(label, config) {
      const r = await post('/api/rooms', { name: label + '房主', durationMin: 60,
        fast: true, config });
      const ps = [{ name: label + '房主', token: r.data.token, id: r.data.playerId }];
      for (let i = 2; i <= 3; i++) {
        const j = await post(`/api/rooms/${r.data.code}/join`, { name: label + '玩家' + i });
        ps.push({ name: label + '玩家' + i, token: j.data.token, id: j.data.playerId });
      }
      await post(`/api/rooms/${r.data.code}/start`, { token: ps[0].token });
      const sts = await Promise.all(ps.map(x => getState(r.data.code, x.token)));
      return { code: r.data.code,
        hunter: ps[sts.findIndex(x => x.me.role === 'hunter')],
        runners: ps.filter((x, i) => sts[i].me.role === 'runner') };
    }
    const BASE_POS = { lat: 25.0170, lng: 121.5400 };
    const radar = await radarRoom('雷達-', { hideMs: 0, missionMs: 600000 });
    await post(`/api/rooms/${radar.code}/action`,
      { token: radar.hunter.token, type: 'position', ...BASE_POS });
    // ~55m north -> rounded to 60; other runner far away
    await post(`/api/rooms/${radar.code}/action`,
      { token: radar.runners[0].token, type: 'position',
        lat: BASE_POS.lat + 0.0005, lng: BASE_POS.lng });
    await post(`/api/rooms/${radar.code}/action`,
      { token: radar.runners[1].token, type: 'position', lat: 25.0210, lng: 121.5400 });
    const radarHunter = await getState(radar.code, radar.hunter.token);
    check('獵人看到最近獵物距離（約55m→60m）',
      radarHunter.me.radarDistanceM === 60, radarHunter.me);
    check('雷達不洩漏逃跑者座標',
      radarHunter.players.every(x => !('pos' in x) && !('lat' in x)) &&
      !JSON.stringify(radarHunter.me).includes('25.0175'));
    const radarRunner = await getState(radar.code, radar.runners[0].token);
    check('逃跑者看不到獵人距離', radarRunner.me.radarDistanceM === null);
    // Move nearest runner to ~83m -> 80; then ~167m -> out of range
    await post(`/api/rooms/${radar.code}/action`,
      { token: radar.runners[0].token, type: 'position',
        lat: BASE_POS.lat + 0.00075, lng: BASE_POS.lng });
    check('獵物移動後雷達即時更新（約83m→80m）',
      (await getState(radar.code, radar.hunter.token)).me.radarDistanceM === 80);
    await post(`/api/rooms/${radar.code}/action`,
      { token: radar.runners[0].token, type: 'position',
        lat: BASE_POS.lat + 0.0015, lng: BASE_POS.lng });
    check('最近獵物超過100m雷達不顯示',
      (await getState(radar.code, radar.hunter.token)).me.radarDistanceM === null);
    // Hide phase: no radar even when close
    const radarHide = await radarRoom('雷達躲藏-', { missionMs: 600000 });
    await post(`/api/rooms/${radarHide.code}/action`,
      { token: radarHide.hunter.token, type: 'position', ...BASE_POS });
    await post(`/api/rooms/${radarHide.code}/action`,
      { token: radarHide.runners[0].token, type: 'position',
        lat: BASE_POS.lat + 0.0003, lng: BASE_POS.lng });
    const radarHideState = await getState(radarHide.code, radarHide.hunter.token);
    check('躲藏期沒有雷達', radarHideState.phase === 'hide' &&
      radarHideState.me.radarDistanceM === null, radarHideState.me);

    console.log('獵人直覺（8 分鐘沒抓到人觸發快照）');
    const intu = await radarRoom('直覺-', { hideMs: 0, missionMs: 600000,
      intuitionIntervalMs: 2500, intuitionDurationMs: 1500 });
    await post(`/api/rooms/${intu.code}/action`,
      { token: intu.hunter.token, type: 'position', ...BASE_POS });
    await post(`/api/rooms/${intu.code}/action`,
      { token: intu.runners[0].token, type: 'position', lat: 25.0181, lng: 121.5411 });
    await post(`/api/rooms/${intu.code}/action`,
      { token: intu.runners[1].token, type: 'position', lat: 25.0192, lng: 121.5422 });
    check('未滿間隔前沒有直覺快照',
      (await getState(intu.code, intu.hunter.token)).me.intuitionSnapshot === null);
    await sleep(3200); // interval 2.5s + 1s tick
    const intuHunter = await getState(intu.code, intu.hunter.token);
    check('滿間隔觸發：獵人看到全部逃跑者快照',
      !!intuHunter.me.intuitionSnapshot &&
      intuHunter.me.intuitionSnapshot.runners.length === 2 &&
      intuHunter.me.intuitionSnapshot.runners.some(r => r.lat === 25.0181) &&
      intuHunter.me.intuitionSnapshot.runners.some(r => r.lat === 25.0192),
      intuHunter.me.intuitionSnapshot);
    check('觸發全體公布「獵人直覺觸發」',
      intuHunter.messages.some(m => m.channel === 'all' &&
        m.text.includes('獵人直覺觸發')));
    const intuRunner = await getState(intu.code, intu.runners[0].token);
    check('逃跑者拿不到直覺快照、也不洩漏其他逃跑者座標',
      intuRunner.me.intuitionSnapshot === null &&
      !JSON.stringify(intuRunner).includes('"lat":25.0192,'),
      { role: intuRunner.me.role, snap: intuRunner.me.intuitionSnapshot,
        live: intuRunner.liveExposed });
    // Frozen: runner moves, snapshot stays
    await post(`/api/rooms/${intu.code}/action`,
      { token: intu.runners[0].token, type: 'position', lat: 25.0203, lng: 121.5433 });
    const intuFrozen = (await getState(intu.code, intu.hunter.token)).me.intuitionSnapshot;
    check('快照凍結不即時更新',
      !!intuFrozen && intuFrozen.runners.some(r => r.lat === 25.0181) &&
      !intuFrozen.runners.some(r => r.lat === 25.0203), intuFrozen);
    await sleep(1800); // duration 1.5s expired
    check('快照到期消失',
      (await getState(intu.code, intu.hunter.token)).me.intuitionSnapshot === null);
    // Infection resets the timer
    const intu2 = await radarRoom('直覺重置-', { hideMs: 0, missionMs: 600000,
      intuitionIntervalMs: 3000, intuitionDurationMs: 1000 });
    await post(`/api/rooms/${intu2.code}/action`,
      { token: intu2.runners[0].token, type: 'position', lat: 25.0181, lng: 121.5411 });
    await post(`/api/rooms/${intu2.code}/action`,
      { token: intu2.runners[1].token, type: 'position', lat: 25.0192, lng: 121.5422 });
    await sleep(2000);
    await post(`/api/rooms/${intu2.code}/action`,
      { token: intu2.runners[0].token, type: 'infect', catcherId: intu2.hunter.id });
    await sleep(1800); // >3s since hunt start, <3s since infection
    check('感染重置直覺計時（未再觸發）',
      (await getState(intu2.code, intu2.hunter.token)).me.intuitionSnapshot === null);
    await sleep(2200); // now >3s since infection
    const intu2Hunter = await getState(intu2.code, intu2.hunter.token);
    check('重置後滿間隔再觸發，只剩存活逃跑者',
      !!intu2Hunter.me.intuitionSnapshot &&
      intu2Hunter.me.intuitionSnapshot.runners.length === 1 &&
      intu2Hunter.me.intuitionSnapshot.runners[0].lat === 25.0192,
      intu2Hunter.me.intuitionSnapshot);

    const home = await fetch(BASE + '/');
    const cps = await (await fetch(BASE + '/api/checkpoints')).json();
  check('任務點共 17 個且都有拍照指引', cps.checkpoints.length === 17 &&
    cps.checkpoints.every(c => c.photoGuide));
  const be = await fetch(BASE + '/boundary-editor.html');
  check('邊界編輯頁可載入', be.status === 200 &&
    (await be.text()).includes('邊界編輯'));
  const homeText = await home.text();
  check('首頁可載入且規則含躲藏期／無限重拍／房主控制', home.status === 200 &&
    homeText.includes('感染躲貓貓') && homeText.includes('2 分鐘躲藏期') &&
    homeText.includes('可無限重拍') && homeText.includes('房主可以提前結束遊戲') &&
    homeText.includes('+300 分存活獎勵') && homeText.includes('離線滿 10 分鐘自動移出'));
  check('首頁含 MobileNet AI 特徵比對（CDN 版本固定、lazy load）',
    homeText.includes('AI 特徵比對') &&
    homeText.includes('@tensorflow/tfjs@4.22.0') &&
    homeText.includes('@tensorflow-models/mobilenet@2.1.1') &&
    homeText.includes('AI 準備中') &&
    homeText.includes("method: 'mobilenet'") &&
    homeText.includes("method: 'dhash'"));
  check('首頁含複製邀請按鈕與 invite.js',
    homeText.includes('copyInviteBtn') && homeText.includes('複製邀請連結') &&
    homeText.includes('invite.js') && homeText.includes('joinPrefillHint'));
  check('結算畫面顯示邀請碼、複製連結與同房再來一局（非房主等待）',
    homeText.includes('id="endRoomCode"') &&
    homeText.includes('id="endCopyInviteBtn"') &&
    homeText.includes("$('endCopyInviteBtn').onclick = copyInvite") &&
    homeText.includes("$('endRoomCode').textContent = s.code") &&
    homeText.includes('id="rematchBtn"') &&
    homeText.includes('回到大廳，再來一局') &&
    homeText.includes("type: 'hostReset'") &&
    homeText.includes('id="waitRematch"') &&
    homeText.includes('等待房主回到大廳再來一局') &&
    homeText.includes("$('rematchBtn').classList.toggle('hidden', !s.me.isHost)") &&
    homeText.includes("$('waitRematch').classList.toggle('hidden', s.me.isHost)"));
  check('房間不存在/session 失效自動清 session 回首頁並提示伺服器重啟',
    homeText.includes('房間已不存在（伺服器重啟），請重新建立或加入') &&
    homeText.includes('isStaleSessionResponse') &&
    homeText.includes("data.code === 'ROOM_NOT_FOUND'") &&
    homeText.includes("data.code === 'INVALID_SESSION'") &&
    homeText.includes('expireStaleSession()') &&
    homeText.includes("localStorage.removeItem('ntuHideSeek')") &&
    homeText.includes("$('viewHome').classList.remove('hidden')") &&
    homeText.includes('verifySessionAfterSseError') &&
    homeText.includes('e.sessionExpired = true'));
  check('地圖含回到自己位置按鈕',
    homeText.includes('locateBtn') && homeText.includes('回到自己位置') &&
    homeText.includes('centerOnMe') && homeText.includes('尚未取得 GPS 位置'));
  check('地圖含羅盤 heading-up 按鈕與外掛',
    homeText.includes('compassBtn') && homeText.includes('羅盤模式') &&
    homeText.includes('leaflet-rotate') && homeText.includes('compass.js') &&
    homeText.includes('requestPermission') &&
    homeText.includes('deviceorientationabsolute') &&
    homeText.includes('webkitCompassHeading'));
  const compassJs = await fetch(BASE + '/compass.js');
  check('compass.js 可載入', compassJs.status === 200 &&
    (await compassJs.text()).includes('headingFromOrientation'));
  check('獵人不用打卡：隱藏任務卡、顯示全部打卡點標記與巡邏提示',
    homeText.includes('hunterInfo') && homeText.includes('獵人巡邏中') &&
    homeText.includes('updateHunterCheckpoints') &&
    homeText.includes('hunterCheckpointLayer') &&
    homeText.includes('打卡點：') &&
    homeText.includes("$('missionCard').classList.toggle('hidden', s.me.role !== 'runner')") &&
    homeText.includes('獵人不用做任務打卡'));
  check('首頁含獵人直覺橫幅與規則',
    homeText.includes('intuitionBanner') && homeText.includes('獵人直覺') &&
    homeText.includes('連續 8 分鐘沒有任何人被感染') &&
    homeText.includes('intuitionSnapshot'));
  check('首頁含電量與網路提醒',
    homeText.includes('20–40% 電量') && homeText.includes('帶行動電源') &&
    homeText.includes('連續斷線滿 10 分鐘會被自動移出遊戲'));
  check('首頁含獵人雷達橫幅與規則',
    homeText.includes('radarBanner') && homeText.includes('最近獵物約') &&
    homeText.includes('獵人雷達') && homeText.includes('只給距離、不給方向'));
  check('開局抽籤翻卡（卡背／卡面／3D flip／點卡翻開）',
    homeText.includes('drawOverlay') && homeText.includes('drawBack') &&
    homeText.includes('drawFront') && homeText.includes('backface-visibility') &&
    homeText.includes('rotateY(180deg)') && homeText.includes('flipDraw') &&
    homeText.includes('點卡翻開') && homeText.includes('你的角色是'));
  check('角色主題：獵人紅、逃跑者綠、大廳中性',
    homeText.includes('body[data-role="hunter"]') &&
    homeText.includes('body[data-role="runner"]') &&
    homeText.includes('document.body.dataset.role'));
  check('語音播放：聊天節點快取不重建 audio、格式不支援有 fallback',
    homeText.includes('chatNodeCache') && homeText.includes('voice.js') &&
    homeText.includes('canPlayType') && homeText.includes('此裝置無法播放') &&
    homeText.includes('pickRecorderMime'));
  const voiceJs = await fetch(BASE + '/voice.js');
  check('voice.js 可載入', voiceJs.status === 200 &&
    (await voiceJs.text()).includes('normalizeMime'));
  check('房主控制在遊戲畫面最下方（聊天室之後）且結束/踢除用頁面內確認彈窗',
    homeText.indexOf('id="hostGameControls"') >
      homeText.indexOf('id="chatSection"') &&
    homeText.indexOf('id="hostGameControls"') >
      homeText.indexOf('id="sendBtn"') &&
    homeText.includes('hostConfirmModal') &&
    homeText.includes("hostConfirm('提前結束遊戲？'") &&
    homeText.includes("hostConfirm('踢除玩家？'") &&
    !homeText.includes("if (!confirm("));
  const inviteJs = await fetch(BASE + '/invite.js');
  check('invite.js 可載入', inviteJs.status === 200 &&
    (await inviteJs.text()).includes('parseRoomCode'));
  } finally {
    server.kill();
  }
  console.log(`\n結果：${passed} 通過，${failed} 失敗`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
