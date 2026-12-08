'use strict';
/*
 * MA SÓI LEGENDS – máy chủ multiplayer (v1.0)
 * Không cần cài thư viện: chỉ dùng Node.js có sẵn (>=18).
 * - Đồng bộ thời gian thực: Server-Sent Events (/events) + POST (/api/action)
 * - Voice chat: WebRTC (máy chủ chỉ chuyển tín hiệu), TURN cấu hình qua biến môi trường
 * - Toàn bộ luật chơi, bộ đếm giờ, thắng/thua đều do máy chủ quyết định
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const VERSION = '1.0.0';
const SPEED = Math.max(1, Number(process.env.MSL_SPEED) || 1); // chỉ dùng khi kiểm thử

// ---------------------------------------------------------------- tiện ích
const now = () => Date.now();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rid = (n = 8) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const rint = (n) => crypto.randomInt(0, n);
const pick = (arr) => arr[rint(arr.length)];
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rint(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function newCode() { let c; do { c = ''; for (let i = 0; i < 6; i++) c += CODE_CHARS[rint(CODE_CHARS.length)]; } while (rooms.has(c)); return c; }
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 18);

// ---------------------------------------------------------------- vai trò
const ROLES = {
  wolf:     { name: 'Ma Sói',     icon: '🐺', team: 'wolf',    desc: 'Mỗi đêm cùng bầy sói chọn một người để cắn. Thắng khi số sói bằng hoặc nhiều hơn phe dân.' },
  seer:     { name: 'Tiên Tri',   icon: '🔮', team: 'village', min: 5,  desc: 'Mỗi đêm soi một người để biết người đó có phải Ma Sói không.' },
  guard:    { name: 'Bảo Vệ',     icon: '🛡️', team: 'village', min: 5,  desc: 'Mỗi đêm bảo vệ một người khỏi sói cắn. Không được bảo vệ cùng một người hai đêm liên tiếp.' },
  witch:    { name: 'Phù Thủy',   icon: '🧪', team: 'village', min: 7,  desc: 'Có 1 bình cứu (cứu người bị sói cắn) và 1 bình độc (giết 1 người) – mỗi bình dùng một lần.' },
  hunter:   { name: 'Thợ Săn',    icon: '🏹', team: 'village', min: 8,  desc: 'Khi chết (trừ bị đầu độc) được bắn kéo theo một người.' },
  silencer: { name: 'Bà Câm',     icon: '🤐', team: 'village', min: 9,  desc: 'Mỗi đêm phong ấn một người: ngày hôm sau người đó bị tắt mic và không được chat.' },
  elder:    { name: 'Già Làng',   icon: '👴', team: 'village', min: 11, desc: 'Sống sót được lần đầu tiên bị sói cắn.' },
  idiot:    { name: 'Thằng Ngốc', icon: '🤪', team: 'village', min: 13, desc: 'Nếu bị treo cổ sẽ lộ vai và không chết, nhưng mất quyền bỏ phiếu.' },
  villager: { name: 'Dân Làng',   icon: '🌾', team: 'village', desc: 'Không có kỹ năng đêm. Dùng suy luận, giọng nói và lá phiếu để tìm ra Ma Sói.' },
};
const SPECIALS = ['seer', 'guard', 'witch', 'hunter', 'silencer', 'elder', 'idiot'];
const MIN_PLAYERS = 5, MAX_PLAYERS = 20, MAX_IN_ROOM = 30;

function wolfCount(n) { return Math.max(1, Math.round(n / 4.5)); }
function buildDeck(n, roleCfg) {
  const deck = Array(wolfCount(n)).fill('wolf');
  for (const k of SPECIALS) {
    const v = roleCfg[k];
    const on = v === true || (v == null && n >= ROLES[k].min);
    if (on && deck.length < n) deck.push(k);
  }
  while (deck.length < n) deck.push('villager');
  return deck;
}
function deckSummary(deck) { const c = {}; deck.forEach(r => c[r] = (c[r] || 0) + 1); return c; }

const BOT_NAMES = ['Minh Trí', 'Quỳnh Anh', 'Thanh An', 'Hà My', 'Duy Quang', 'Gia Hân', 'Bảo Long', 'An Nhiên', 'Tuấn Kiệt', 'Mộc Lan', 'Thiên Vũ', 'Linh Đan', 'Hoàng Nam', 'Khánh Vy', 'Đức Anh', 'Mai Chi', 'Nhật Minh', 'Phương Thảo', 'Gia Bảo', 'Tú Uyên'];
const BOT_LINES = ['Tôi thấy đêm qua có gì đó lạ lạ...', 'Ai nhận Tiên tri thì lên tiếng đi!', 'Đừng vội treo người khi chưa có bằng chứng.', 'Tôi là dân thường, thề luôn 🙏', 'Người im lặng nhất thường đáng ngờ nhất.', 'Hôm qua ai vote lung tung vậy?', 'Tôi nghi người bên trái tôi.', 'Bình tĩnh, nghe mọi người nói đã.', 'Sói đang trà trộn trong chúng ta 🐺', 'Tôi bỏ phiếu theo số đông lần này.'];

// ---------------------------------------------------------------- trạng thái
const rooms = new Map();      // code -> room
const sessions = new Map();   // token -> { token, res, roomCode, pid, bucket, bucketAt }

function getSession(token) {
  let s = sessions.get(token);
  if (!s) { s = { token, res: null, roomCode: null, pid: null, bucket: 0, bucketAt: now(), lastAlive: now() }; sessions.set(token, s); }
  return s;
}
function sse(res, event, data) {
  if (!res) return;
  try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) { /* bỏ qua */ }
}

function defaultSettings() {
  return { discussSec: 120, nightSec: 30, voteSec: 30, nightMute: false, ghostVoice: false, revealOnDeath: false, roles: {} };
}
function createRoom() {
  const room = {
    code: newCode(), hostId: null, players: [], phase: 'lobby', step: 0, day: 0, endsAt: 0, timer: null, phaseId: 0,
    settings: defaultSettings(), night: null, votes: {}, chat: [], events: [], seq: 0, winner: null,
    silencedId: null, lastGuard: null, lastSilence: null, pending: [], hunterId: null, afterHunter: null,
    voice: new Set(), mics: {}, deck: null, dirty: false, emptySince: null, createdAt: now(),
  };
  rooms.set(room.code, room);
  return room;
}
function newPlayer(name, token, bot = false) {
  return { id: rid(8), token, name, bot, connected: !bot, discAt: null, spectator: false, role: null, alive: true,
    witchSave: true, witchPoison: true, elderUsed: false, idiotRevealed: false, hunterUsed: false, canVote: true,
    deathCause: null, seerLog: [], lastChat: 0 };
}
const P = (room, id) => room.players.find(p => p.id === id);
const inGame = (room) => !['lobby', 'end'].includes(room.phase);
const actives = (room) => room.players.filter(p => !p.spectator);
const alive = (room) => room.players.filter(p => !p.spectator && p.alive);

function addEvent(room, ev) {
  room.events.push({ seq: ++room.seq, t: now(), kind: ev.kind || 'info', text: ev.text, to: ev.to || null, sfx: ev.sfx || null, say: ev.say || null, icon: ev.icon || null });
  if (room.events.length > 160) room.events.splice(0, room.events.length - 160);
  markDirty(room);
}
function addChat(room, ch, from, text) {
  room.chat.push({ id: ++room.seq, t: now(), ch, from: from ? from.id : null, name: from ? from.name : 'Quản trò', text });
  if (room.chat.length > 250) room.chat.splice(0, room.chat.length - 250);
  markDirty(room);
}
function markDirty(room) {
  if (room.dirty) return;
  room.dirty = true;
  setImmediate(() => { room.dirty = false; broadcast(room); });
}
function broadcast(room) {
  for (const p of room.players) {
    if (p.bot || !p.token) continue;
    const s = sessions.get(p.token);
    if (s && s.res && s.roomCode === room.code) sse(s.res, 'state', view(room, p));
  }
}
function setTimer(room, ms, fn) {
  clearTimeout(room.timer);
  const id = ++room.phaseId;
  room.endsAt = now() + ms;
  room.timer = setTimeout(() => { if (room.phaseId === id && rooms.has(room.code)) fn(); }, ms / SPEED);
  return id;
}
function later(room, ms, fn) { const id = room.phaseId; setTimeout(() => { if (room.phaseId === id && rooms.has(room.code)) fn(); }, ms / SPEED); }

// ---------------------------------------------------------------- quyền nói / nghe
function silencedNow(room, p) { return room.silencedId === p.id && ['day', 'vote', 'hunter'].includes(room.phase); }
function isGhost(p) { return p.spectator || !p.alive; }
function audible(room, L, S) {
  if (silencedNow(room, S)) return false;
  if (!inGame(room)) return true;
  const sG = isGhost(S), lG = isGhost(L);
  if (room.settings.ghostVoice && sG && !lG) return false;
  if (room.settings.nightMute && room.phase === 'night' && !sG) {
    if (S.role !== 'wolf') return false;
    return lG || L.role === 'wolf';
  }
  return true;
}
function chatChannel(room, p) {
  if (!inGame(room)) return { ch: 'all' };
  if (isGhost(p)) return { ch: 'ghost' };
  if (room.phase === 'night') return p.role === 'wolf' ? { ch: 'wolf' } : { ch: null, why: 'Ban đêm chỉ Ma Sói được nhắn tin (mic vẫn dùng được).' };
  if (silencedNow(room, p)) return { ch: null, why: 'Bạn đang bị Bà Câm phong ấn – hôm nay không được nói.' };
  return { ch: 'all' };
}
function canSeeChat(room, p, m) {
  if (m.ch === 'all') return true;
  if (!inGame(room)) return true; // hết trận: công khai mọi kênh
  if (isGhost(p)) return true;    // linh hồn được xem mọi thứ
  if (m.ch === 'wolf') return p.role === 'wolf';
  return false;
}

// ---------------------------------------------------------------- dữ liệu gửi cho từng người (đã lọc bí mật)
function view(room, me) {
  const ended = room.phase === 'end';
  const iAmWolf = me.role === 'wolf';
  const players = room.players.map(p => {
    let role = null;
    if (p.id === me.id || ended) role = p.role;
    else if (iAmWolf && p.role === 'wolf' && !me.spectator) role = 'wolf';
    else if (!p.alive && room.settings.revealOnDeath) role = p.role;
    else if (p.idiotRevealed) role = 'idiot';
    else if (room.phase === 'hunter' && p.id === room.hunterId) role = 'hunter';
    else if (isGhost(me) && inGame(room) && !me.spectator) role = p.role; // linh hồn biết hết
    else if (me.spectator && inGame(room)) role = p.role;
    return {
      id: p.id, name: p.name, bot: p.bot, connected: p.bot || p.connected, alive: p.alive, spectator: p.spectator,
      host: p.id === room.hostId, role, silenced: silencedNow(room, p), canVote: p.canVote,
      voice: room.voice.has(p.id), mic: room.mics[p.id] !== false,
    };
  });
  const v = {
    v: VERSION, now: now(), code: room.code, hostId: room.hostId, meId: me.id, phase: room.phase, step: room.step,
    day: room.day, endsAt: room.endsAt, settings: room.settings, winner: room.winner,
    deck: room.deck ? deckSummary(room.deck) : deckSummary(buildDeck(Math.max(MIN_PLAYERS, actives(room).length), room.settings.roles)),
    deckSize: room.deck ? room.deck.length : actives(room).length,
    players, hunterId: room.phase === 'hunter' ? room.hunterId : null,
  };
  // phiếu bầu công khai
  if (room.phase === 'vote') v.votes = room.votes;
  // thông tin riêng
  const mine = { role: me.role, alive: me.alive, spectator: me.spectator, canVote: me.canVote, seerLog: me.seerLog };
  if (me.role === 'witch') mine.witch = { save: me.witchSave, poison: me.witchPoison };
  if (me.role === 'guard') mine.lastGuard = room.lastGuard;
  if (me.role === 'silencer') mine.lastSilence = room.lastSilence;
  if (room.phase === 'night' && room.night && me.alive && !me.spectator) {
    const n = room.night;
    if (me.role === 'wolf') mine.wolfVotes = n.wolfVotes;
    if (me.role === 'guard') mine.act = n.guard;
    if (me.role === 'seer') mine.act = n.seer;
    if (me.role === 'silencer') mine.act = n.silence;
    if (me.role === 'witch' && room.step === 2) { mine.victim = n.wolfTarget; mine.save = n.save; mine.poison = n.poison; }
  }
  const cc = chatChannel(room, me);
  mine.chatCh = cc.ch; mine.chatWhy = cc.why || null;
  const speakers = room.players.filter(p => p.id !== me.id && room.voice.has(p.id));
  mine.canSpeak = audible(room, me, me) && !(room.settings.nightMute && room.phase === 'night' && inGame(room) && !isGhost(me) && me.role !== 'wolf');
  mine.mutedFrom = speakers.filter(s => !audible(room, me, s)).map(s => s.id);
  v.me = mine;
  v.chat = room.chat.filter(m => canSeeChat(room, me, m)).slice(-120);
  v.events = room.events.filter(e => !e.to || e.to.includes(me.id)).slice(-80);
  return v;
}

// ---------------------------------------------------------------- vòng chơi
function startGame(room) {
  const ps = actives(room);
  if (ps.length < MIN_PLAYERS) return 'Cần ít nhất ' + MIN_PLAYERS + ' người (có thể thêm bot).';
  const deck = shuffle(buildDeck(ps.length, room.settings.roles));
  room.deck = deck.slice();
  ps.forEach((p, i) => Object.assign(p, { role: deck[i], alive: true, witchSave: true, witchPoison: true, elderUsed: false,
    idiotRevealed: false, hunterUsed: false, canVote: true, deathCause: null, seerLog: [] }));
  room.players.filter(p => p.spectator).forEach(p => { p.role = null; p.alive = false; });
  Object.assign(room, { day: 1, winner: null, silencedId: null, lastGuard: null, lastSilence: null, pending: [], votes: {}, chat: [], events: [] });
  addEvent(room, { kind: 'start', text: 'Trận đấu bắt đầu! ' + ps.length + ' người chơi, ' + wolfCount(ps.length) + ' Ma Sói.', sfx: 'card', icon: '🎴' });
  for (const p of ps) {
    const r = ROLES[p.role];
    addEvent(room, { kind: 'role', to: [p.id], text: 'Bạn là ' + r.icon + ' ' + r.name + '. ' + r.desc, icon: r.icon });
    if (p.role === 'wolf') {
      const mates = ps.filter(x => x.role === 'wolf' && x.id !== p.id).map(x => x.name);
      addEvent(room, { kind: 'wolf', to: [p.id], text: mates.length ? 'Đồng bọn Ma Sói: ' + mates.join(', ') : 'Bạn là con sói duy nhất.', icon: '🐺' });
    }
  }
  startNight(room, true);
  return null;
}

function startNight(room, first) {
  if (!first) room.day += 1;
  room.phase = 'night'; room.step = 1; room.silencedId = null; room.votes = {};
  room.night = { wolfVotes: {}, guard: null, seer: null, silence: null, save: false, poison: null, wolfTarget: null };
  addEvent(room, { kind: 'night', text: '🌙 Đêm ' + room.day + ' buông xuống. Các vai trò hãy thức dậy và hành động.', sfx: 'night', say: first ? 'Màn đêm đầu tiên buông xuống. Cả làng đi ngủ. Ma sói, hãy thức dậy.' : 'Màn đêm buông xuống. Ma sói, hãy thức dậy.', icon: '🌙' });
  setTimer(room, room.settings.nightSec * 1000, () => nightStep2(room));
  botsNight(room);
  markDirty(room);
}

function nightStep2(room) {
  const n = room.night;
  // tính mục tiêu của sói
  const tally = {};
  for (const w of alive(room).filter(p => p.role === 'wolf')) {
    const t = n.wolfVotes[w.id];
    if (t && P(room, t) && P(room, t).alive) tally[t] = (tally[t] || 0) + 1;
  }
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter(k => tally[k] === max && max > 0);
  n.wolfTarget = top.length ? pick(top) : null;
  // kết quả soi
  if (n.seer) {
    const seer = alive(room).find(p => p.role === 'seer');
    const t = P(room, n.seer);
    if (seer && t) {
      const isWolf = t.role === 'wolf';
      seer.seerLog.push({ day: room.day, id: t.id, name: t.name, wolf: isWolf });
      addEvent(room, { kind: 'seer', to: [seer.id], text: '🔮 ' + t.name + (isWolf ? ' LÀ MA SÓI!' : ' không phải Ma Sói.'), sfx: 'magic', icon: '🔮' });
    }
  }
  const hasWitch = room.deck.includes('witch');
  if (!hasWitch) return resolveNight(room);
  room.step = 2;
  const witch = alive(room).find(p => p.role === 'witch');
  if (witch) {
    const v = n.wolfTarget ? P(room, n.wolfTarget) : null;
    addEvent(room, { kind: 'witch', to: [witch.id], text: v ? '🧪 Đêm nay Ma Sói tấn công ' + v.name + '. Bạn có muốn cứu không?' : '🧪 Đêm nay Ma Sói không tấn công ai.', sfx: 'poison', icon: '🧪' });
  }
  addEvent(room, { kind: 'night2', text: '🧪 Phù Thủy thức dậy…', say: 'Phù thủy, hãy thức dậy.', icon: '🧪' });
  setTimer(room, 15000, () => resolveNight(room));
  botsWitch(room);
  markDirty(room);
}

function kill(room, p, cause) {
  if (!p || !p.alive) return false;
  p.alive = false; p.deathCause = cause;
  room.pending.push(p.id);
  return true;
}
function roleTxt(p) { const r = ROLES[p.role]; return r ? ' (' + r.icon + ' ' + r.name + ')' : ''; }

function resolveNight(room) {
  const n = room.night;
  const dead = [];
  const t = n.wolfTarget ? P(room, n.wolfTarget) : null;
  if (t && t.alive) {
    const protectedT = n.guard === t.id;
    if (!protectedT && !n.save) {
      if (t.role === 'elder' && !t.elderUsed) {
        t.elderUsed = true;
        addEvent(room, { kind: 'elder', to: [t.id], text: '👴 Bạn bị sói cắn nhưng đã gượng dậy được! Lần sau sẽ không may mắn vậy.', icon: '👴' });
      } else if (kill(room, t, 'wolf')) dead.push(t);
    }
  }
  const witch = room.players.find(p => p.role === 'witch');
  if (witch && n.save && n.wolfTarget) witch.witchSave = false;
  if (n.poison) {
    const pt = P(room, n.poison);
    if (witch) witch.witchPoison = false;
    if (pt && pt.alive && kill(room, pt, 'poison')) dead.push(pt);
  }
  room.lastGuard = n.guard; room.lastSilence = n.silence;
  room.phase = 'day'; room.step = 0; // tạm, để silencedNow hoạt động trong pha thợ săn
  const sil = n.silence ? P(room, n.silence) : null;
  room.silencedId = sil && sil.alive ? sil.id : null;
  if (dead.length) {
    addEvent(room, { kind: 'death', text: '☀️ Trời sáng. Đêm qua ' + dead.map(d => d.name + (room.settings.revealOnDeath ? roleTxt(d) : '')).join(', ') + ' đã chết.', sfx: 'death', say: 'Trời sáng rồi. Đêm qua, ' + dead.map(d => d.name).join(' và ') + ' đã ra đi.', icon: '💀' });
    dead.forEach(d => { if (d.token) addEvent(room, { kind: 'you-died', to: [d.id], text: '👻 Bạn đã chết. Bạn trở thành linh hồn: xem được vai của mọi người và chat với linh hồn khác.', sfx: 'spirit', icon: '👻' }); });
  } else {
    addEvent(room, { kind: 'peace', text: '☀️ Trời sáng. Một đêm bình yên – không ai chết.', sfx: 'bell', say: 'Trời sáng rồi. Đêm qua thật bình yên, không ai chết cả.', icon: '🌅' });
  }
  if (room.silencedId) addEvent(room, { kind: 'silence', text: '🤐 ' + sil.name + ' đã bị Bà Câm phong ấn – hôm nay không được nói và chat.', sfx: 'spirit', icon: '🤐' });
  room.night = null;
  afterDeaths(room, 'day');
}

function checkWin(room) {
  const al = alive(room);
  const wolves = al.filter(p => p.role === 'wolf').length, others = al.length - wolves;
  let w = null;
  if (wolves === 0) w = 'village'; else if (wolves >= others) w = 'wolf';
  if (!w) return false;
  endGame(room, w);
  return true;
}

function afterDeaths(room, next) {
  const ids = room.pending; room.pending = [];
  if (checkWin(room)) return;
  const h = ids.map(id => P(room, id)).find(p => p && p.role === 'hunter' && !p.hunterUsed && p.deathCause !== 'poison');
  if (h) return startHunter(room, h, next);
  if (next === 'day') startDay(room); else startNight(room);
}

function startHunter(room, h, next) {
  room.phase = 'hunter'; room.hunterId = h.id; room.afterHunter = next; h.hunterUsed = true; room.hunterPick = null;
  addEvent(room, { kind: 'hunter', text: '🏹 ' + h.name + ' là Thợ Săn! Trước khi gục ngã, anh ấy giương cung nhắm bắn…', sfx: 'tension', say: 'Thợ săn đã ngã xuống. Thợ săn, hãy chọn người bắn theo.', icon: '🏹' });
  setTimer(room, 15000, () => hunterShoot(room, room.hunterPick));
  if (h.bot) later(room, 3000 + rint(5000), () => { const ts = alive(room).filter(p => p.id !== h.id); hunterShoot(room, ts.length ? pick(ts).id : null); });
  markDirty(room);
}
function hunterShoot(room, targetId) {
  if (room.phase !== 'hunter') return;
  const h = P(room, room.hunterId);
  const t = targetId ? P(room, targetId) : null;
  if (t && t.alive) {
    kill(room, t, 'hunter');
    addEvent(room, { kind: 'shot', text: '🏹 Mũi tên bay ra! ' + t.name + (room.settings.revealOnDeath ? roleTxt(t) : '') + ' bị Thợ Săn ' + (h ? h.name : '') + ' bắn chết.', sfx: 'death', say: t.name + ' đã bị thợ săn bắn hạ.', icon: '🎯' });
  } else {
    addEvent(room, { kind: 'shot', text: '🏹 Thợ Săn hạ cung, không bắn ai.', icon: '🏹' });
  }
  room.hunterId = null;
  room.phase = room.afterHunter === 'day' ? 'day' : 'vote';
  afterDeaths(room, room.afterHunter);
}

function startDay(room) {
  room.phase = 'day'; room.step = 0;
  addEvent(room, { kind: 'day', text: '🗣️ Ngày ' + room.day + ': thảo luận tự do. Mic luôn mở – hãy tìm ra Ma Sói!', sfx: 'bell', icon: '🗣️' });
  setTimer(room, room.settings.discussSec * 1000, () => startVote(room));
  botsDay(room);
  markDirty(room);
}

function startVote(room) {
  room.phase = 'vote'; room.step = 0; room.votes = {};
  addEvent(room, { kind: 'vote', text: '⚖️ Đến giờ bỏ phiếu! Chạm vào người bạn nghi là Ma Sói.', sfx: 'tension', say: 'Đã đến giờ phán xử. Hãy bỏ phiếu treo cổ.', icon: '⚖️' });
  setTimer(room, room.settings.voteSec * 1000, () => resolveVote(room));
  botsVote(room);
  markDirty(room);
}
function voters(room) { return alive(room).filter(p => p.canVote); }
function maybeEndVote(room) {
  const vs = voters(room);
  if (vs.length && vs.every(p => room.votes[p.id])) {
    // mọi người đã bầu: rút ngắn còn 3 giây để còn kịp đổi ý
    if (room.endsAt - now() > 3500) setTimer(room, 3000, () => resolveVote(room));
  }
}
function resolveVote(room) {
  if (room.phase !== 'vote') return;
  const tally = {}; let skip = 0;
  for (const p of voters(room)) {
    const t = room.votes[p.id];
    if (!t) continue;
    if (t === 'skip') skip++; else if (P(room, t) && P(room, t).alive) tally[t] = (tally[t] || 0) + 1;
  }
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter(k => tally[k] === max);
  const summary = Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([id, c]) => P(room, id).name + ': ' + c).join(' · ') + (skip ? ' · Bỏ qua: ' + skip : '');
  room.votes = {};
  if (max === 0 || top.length !== 1 || skip > max) {
    addEvent(room, { kind: 'novote', text: '⚖️ Không ai bị treo cổ' + (top.length > 1 ? ' (hòa phiếu)' : '') + '. ' + (summary || 'Không ai bỏ phiếu.'), sfx: 'bell', say: 'Không ai bị treo cổ hôm nay.', icon: '⚖️' });
    return afterDeaths(room, 'night');
  }
  const t = P(room, top[0]);
  if (t.role === 'idiot' && !t.idiotRevealed) {
    t.idiotRevealed = true; t.canVote = false;
    addEvent(room, { kind: 'idiot', text: '🤪 ' + t.name + ' bị đưa lên giá treo… nhưng hóa ra là Thằng Ngốc! Được tha chết, nhưng mất quyền bỏ phiếu. (' + summary + ')', sfx: 'bell', icon: '🤪' });
    return afterDeaths(room, 'night');
  }
  kill(room, t, 'vote');
  addEvent(room, { kind: 'hang', text: '🪢 ' + t.name + (room.settings.revealOnDeath ? roleTxt(t) : '') + ' bị dân làng treo cổ. (' + summary + ')', sfx: 'death', say: t.name + ' đã bị treo cổ.', icon: '🪢' });
  if (t.token) addEvent(room, { kind: 'you-died', to: [t.id], text: '👻 Bạn đã bị treo cổ và trở thành linh hồn.', sfx: 'spirit', icon: '👻' });
  afterDeaths(room, 'night');
}

function endGame(room, w) {
  clearTimeout(room.timer); room.phaseId++;
  room.phase = 'end'; room.step = 0; room.winner = w; room.endsAt = 0; room.night = null; room.silencedId = null;
  addEvent(room, { kind: 'end', text: w === 'wolf' ? '🐺 PHE MA SÓI CHIẾN THẮNG! Ngôi làng đã thất thủ.' : '🏆 PHE DÂN LÀNG CHIẾN THẮNG! Mọi con sói đã bị tiêu diệt.', sfx: w === 'wolf' ? 'defeat' : 'victory', say: w === 'wolf' ? 'Phe ma sói đã chiến thắng.' : 'Phe dân làng đã chiến thắng.', icon: w === 'wolf' ? '🐺' : '🏆' });
  markDirty(room);
}

function backToLobby(room) {
  clearTimeout(room.timer); room.phaseId++;
  room.players = room.players.filter(p => p.bot || p.connected);
  room.players.forEach(p => Object.assign(p, { role: null, alive: true, spectator: false, canVote: true, idiotRevealed: false, deathCause: null, seerLog: [] }));
  Object.assign(room, { phase: 'lobby', step: 0, day: 0, endsAt: 0, winner: null, deck: null, votes: {}, night: null, silencedId: null, events: [] });
  while (actives(room).length > MAX_PLAYERS) { const p = room.players.filter(x => x.bot).pop(); if (!p) break; room.players.splice(room.players.indexOf(p), 1); }
  ensureHost(room);
  addEvent(room, { kind: 'lobby', text: '🔁 Về phòng chờ. Chủ phòng có thể bắt đầu ván mới.', icon: '🔁' });
}

// ---------------------------------------------------------------- bot
function botsNight(room) {
  const n = room.night;
  const al = alive(room);
  const bots = al.filter(p => p.bot);
  const nonWolves = al.filter(p => p.role !== 'wolf');
  const sharedTarget = nonWolves.length ? pick(nonWolves).id : null; // bầy sói bot đồng lòng
  for (const b of bots) {
    const delay = 2000 + rint(Math.max(1000, room.settings.nightSec * 600));
    later(room, delay, () => {
      if (!room.night || room.step !== 1 || !b.alive) return;
      const others = alive(room).filter(p => p.id !== b.id);
      if (b.role === 'wolf' && sharedTarget) { const humanPick = Object.entries(n.wolfVotes).find(([k]) => !P(room, k).bot); n.wolfVotes[b.id] = humanPick ? humanPick[1] : sharedTarget; }
      if (b.role === 'seer') { const pool = others.filter(p => !b.seerLog.some(l => l.id === p.id)); if (pool.length) n.seer = pick(pool).id; }
      if (b.role === 'guard') { const pool = alive(room).filter(p => p.id !== room.lastGuard); if (pool.length) n.guard = pick(pool).id; }
      if (b.role === 'silencer') { const pool = others.filter(p => p.id !== room.lastSilence); if (pool.length && Math.random() < .7) n.silence = pick(pool).id; }
      markDirty(room);
    });
  }
}
function botsWitch(room) {
  const w = alive(room).find(p => p.role === 'witch' && p.bot);
  if (!w) return;
  later(room, 2500 + rint(6000), () => {
    const n = room.night; if (!n) return;
    if (w.witchSave && n.wolfTarget && Math.random() < .45) n.save = true;
    else if (w.witchPoison && Math.random() < .12) { const pool = alive(room).filter(p => p.id !== w.id); if (pool.length) n.poison = pick(pool).id; }
    markDirty(room);
  });
}
function botsDay(room) {
  const bots = alive(room).filter(p => p.bot && !silencedNow(room, p));
  const lines = shuffle(BOT_LINES.slice());
  const k = Math.min(bots.length, 2 + rint(3));
  for (let i = 0; i < k; i++) {
    const b = pick(bots);
    later(room, 3000 + rint(Math.max(2000, room.settings.discussSec * 700)), () => { if (b.alive && room.phase === 'day' && !silencedNow(room, b)) addChat(room, 'all', b, lines[i % lines.length]); });
  }
}
function botsVote(room) {
  for (const b of voters(room).filter(p => p.bot)) {
    later(room, 1500 + rint(Math.max(1500, room.settings.voteSec * 650)), () => {
      if (room.phase !== 'vote' || !b.alive) return;
      const pool = alive(room).filter(p => p.id !== b.id && !(b.role === 'wolf' && p.role === 'wolf'));
      if (!pool.length) return;
      // hơi theo số đông cho giống người thật
      const tally = {}; Object.values(room.votes).forEach(t => { if (t !== 'skip') tally[t] = (tally[t] || 0) + 1; });
      const lead = Object.keys(tally).sort((a, c) => tally[c] - tally[a])[0];
      let t = (lead && lead !== b.id && Math.random() < .5 && P(room, lead).alive && !(b.role === 'wolf' && P(room, lead).role === 'wolf')) ? lead : pick(pool).id;
      if (Math.random() < .08) t = 'skip';
      room.votes[b.id] = t;
      markDirty(room); maybeEndVote(room);
    });
  }
}

// ---------------------------------------------------------------- phòng: vào / ra / chủ phòng
function ensureHost(room) {
  const h = P(room, room.hostId);
  if (h && !h.bot && h.connected) return;
  const next = room.players.find(p => !p.bot && p.connected) || room.players.find(p => !p.bot);
  if (next && next.id !== room.hostId) {
    room.hostId = next.id;
    addEvent(room, { kind: 'host', text: '👑 ' + next.name + ' trở thành chủ phòng.', icon: '👑' });
  }
}
function leaveRoom(sess, explicit) {
  const room = rooms.get(sess.roomCode);
  sess.roomCode = null; const pid = sess.pid; sess.pid = null;
  if (!room) return;
  const p = P(room, pid);
  if (!p) return;
  room.voice.delete(p.id); delete room.mics[p.id];
  if (inGame(room) && !p.spectator) {
    // rời giữa trận: nhân vật chết, ván vẫn tiếp tục
    p.token = null; p.connected = false;
    if (p.alive) {
      p.alive = false; p.deathCause = 'left';
      addEvent(room, { kind: 'left', text: '🚪 ' + p.name + ' đã rời trận và bị loại.', icon: '🚪' });
      if (room.phase === 'hunter' && room.hunterId === p.id) hunterShoot(room, null);
      else if (checkWin(room)) { /* kết thúc */ }
      else if (room.phase === 'vote') maybeEndVote(room);
    }
  } else {
    room.players.splice(room.players.indexOf(p), 1);
    addEvent(room, { kind: 'leave', text: '🚪 ' + p.name + ' đã rời phòng.', icon: '🚪' });
  }
  ensureHost(room);
  markDirty(room);
}
function joinRoom(sess, room, name) {
  if (sess.roomCode && sess.roomCode !== room.code) leaveRoom(sess, true);
  let p = room.players.find(x => x.token === sess.token);
  if (p) { p.connected = true; p.name = name || p.name; }
  else {
    if (room.players.length >= MAX_IN_ROOM) return 'Phòng đã đầy.';
    p = newPlayer(name, sess.token);
    if (room.phase !== 'lobby') { p.spectator = true; p.alive = false; }
    else if (actives(room).length >= MAX_PLAYERS) {
      const bot = room.players.filter(x => x.bot).pop();
      if (bot) room.players.splice(room.players.indexOf(bot), 1); else return 'Phòng đã đủ ' + MAX_PLAYERS + ' người.';
    }
    room.players.push(p);
    addEvent(room, { kind: 'join', text: '✨ ' + name + (p.spectator ? ' vào xem (sẽ chơi từ ván sau).' : ' đã vào phòng.'), sfx: 'confirm', icon: '✨' });
  }
  sess.roomCode = room.code; sess.pid = p.id;
  if (!room.hostId || !P(room, room.hostId)) room.hostId = p.id;
  ensureHost(room);
  markDirty(room);
  return null;
}

// ---------------------------------------------------------------- xử lý hành động
const NUM = (v, list, d) => list.includes(Number(v)) ? Number(v) : d;

function handle(sess, body) {
  const type = body.type;
  if (type === 'create') {
    const name = cleanName(body.name); if (!name) return { error: 'Hãy nhập tên hiển thị.' };
    const room = createRoom();
    const err = joinRoom(sess, room, name);
    return err ? { error: err } : { code: room.code };
  }
  if (type === 'join') {
    const name = cleanName(body.name); if (!name) return { error: 'Hãy nhập tên hiển thị.' };
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const room = rooms.get(code); if (!room) return { error: 'Không tìm thấy phòng ' + code + '.' };
    const err = joinRoom(sess, room, name);
    return err ? { error: err } : { code };
  }
  const room = rooms.get(sess.roomCode);
  if (type === 'sync') { pushState(sess); return {}; }
  if (!room) return { error: 'Bạn chưa ở trong phòng nào.' };
  const me = P(room, sess.pid);
  if (!me) { sess.roomCode = null; pushState(sess); return { error: 'Bạn không còn trong phòng.' }; }
  const isHost = room.hostId === me.id;
  const target = body.target ? P(room, body.target) : null;

  switch (type) {
    case 'leave': leaveRoom(sess, true); pushState(sess); return {};
    case 'rename': { const n = cleanName(body.name); if (n) { me.name = n; markDirty(room); } return {}; }
    case 'addBot': {
      if (!isHost || room.phase !== 'lobby') return { error: 'Chỉ chủ phòng thêm bot ở phòng chờ.' };
      const k = Math.max(1, Math.min(10, Number(body.count) || 1));
      for (let i = 0; i < k && actives(room).length < MAX_PLAYERS; i++) {
        const used = new Set(room.players.map(p => p.name));
        const nm = BOT_NAMES.find(x => !used.has(x)) || ('Bot ' + rid(3));
        room.players.push(newPlayer(nm, null, true));
      }
      markDirty(room); return {};
    }
    case 'kick': {
      if (!isHost || room.phase !== 'lobby' || !target || target.id === me.id) return { error: 'Không thể mời ra.' };
      room.players.splice(room.players.indexOf(target), 1); room.voice.delete(target.id);
      if (target.token) { const s = sessions.get(target.token); if (s) { s.roomCode = null; s.pid = null; sse(s.res, 'kicked', {}); pushState(s); } }
      addEvent(room, { kind: 'kick', text: target.name + ' đã bị mời ra khỏi phòng.', icon: '🚪' });
      return {};
    }
    case 'settings': {
      if (!isHost || room.phase !== 'lobby') return { error: 'Chỉ chủ phòng chỉnh luật ở phòng chờ.' };
      const s = room.settings, b = body.settings || {};
      if ('discussSec' in b) s.discussSec = NUM(b.discussSec, [30, 60, 90, 120, 180, 240, 300], s.discussSec);
      if ('nightSec' in b) s.nightSec = NUM(b.nightSec, [15, 20, 30, 45, 60], s.nightSec);
      if ('voteSec' in b) s.voteSec = NUM(b.voteSec, [15, 20, 30, 45, 60], s.voteSec);
      for (const k of ['nightMute', 'ghostVoice', 'revealOnDeath']) if (k in b) s[k] = !!b[k];
      if (b.roles && typeof b.roles === 'object') for (const k of SPECIALS) if (k in b.roles) s.roles[k] = b.roles[k] === null ? null : !!b.roles[k];
      markDirty(room); return {};
    }
    case 'start': {
      if (!isHost) return { error: 'Chỉ chủ phòng được bắt đầu.' };
      if (room.phase !== 'lobby') return { error: 'Trận đã bắt đầu.' };
      const err = startGame(room); return err ? { error: err } : {};
    }
    case 'restart': { if (!isHost) return { error: 'Chỉ chủ phòng.' }; if (room.phase !== 'end') return { error: 'Trận chưa kết thúc.' }; backToLobby(room); return {}; }
    case 'skipDiscuss': { if (!isHost || room.phase !== 'day') return { error: 'Chỉ chủ phòng, trong lúc thảo luận.' }; startVote(room); return {}; }
    case 'nightAct': return nightAct(room, me, body);
    case 'vote': {
      if (room.phase !== 'vote') return { error: 'Chưa đến giờ bỏ phiếu.' };
      if (!me.alive || me.spectator) return { error: 'Linh hồn không thể bỏ phiếu.' };
      if (!me.canVote) return { error: 'Bạn đã mất quyền bỏ phiếu.' };
      if (body.target === 'skip') room.votes[me.id] = 'skip';
      else if (body.target === null) delete room.votes[me.id];
      else if (target && target.alive && target.id !== me.id) room.votes[me.id] = target.id;
      else return { error: 'Lựa chọn không hợp lệ.' };
      markDirty(room); maybeEndVote(room); return {};
    }
    case 'shoot': {
      if (room.phase !== 'hunter' || room.hunterId !== me.id) return { error: 'Không phải lượt của bạn.' };
      if (body.target && (!target || !target.alive)) return { error: 'Mục tiêu không hợp lệ.' };
      hunterShoot(room, target ? target.id : null); return {};
    }
    case 'chat': {
      const text = String(body.text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
      if (!text) return {};
      if (now() - me.lastChat < 600) return { error: 'Nhắn chậm lại một chút nhé.' };
      const cc = chatChannel(room, me); if (!cc.ch) return { error: cc.why };
      me.lastChat = now(); addChat(room, cc.ch, me, text); return {};
    }
    case 'voiceJoin': {
      room.voice.add(me.id); room.mics[me.id] = body.mic !== false;
      markDirty(room);
      return { peers: [...room.voice].filter(id => id !== me.id && P(room, id)) };
    }
    case 'voiceLeave': room.voice.delete(me.id); markDirty(room); return {};
    case 'mic': room.mics[me.id] = !!body.on; markDirty(room); return {};
    case 'signal': {
      if (!target || !target.token || !room.voice.has(me.id)) return {};
      const s = sessions.get(target.token);
      if (s && s.res) sse(s.res, 'signal', { from: me.id, data: body.data });
      return {};
    }
  }
  return { error: 'Hành động không hợp lệ.' };
}

function nightAct(room, me, body) {
  if (room.phase !== 'night' || !room.night) return { error: 'Không phải ban đêm.' };
  if (!me.alive || me.spectator) return { error: 'Linh hồn không thể dùng kỹ năng.' };
  const n = room.night, kind = body.kind;
  const t = body.target ? P(room, body.target) : null;
  const okT = (cond) => body.target === null || (t && t.alive && cond);
  const step1 = room.step === 1;
  if (kind === 'wolf' && me.role === 'wolf' && step1 && okT(t && t.role !== 'wolf')) { if (t) n.wolfVotes[me.id] = t.id; else delete n.wolfVotes[me.id]; }
  else if (kind === 'guard' && me.role === 'guard' && step1 && okT(t && t.id !== room.lastGuard)) n.guard = t ? t.id : null;
  else if (kind === 'seer' && me.role === 'seer' && step1 && okT(t && t.id !== me.id)) n.seer = t ? t.id : null;
  else if (kind === 'silence' && me.role === 'silencer' && step1 && okT(t && t.id !== me.id && t.id !== room.lastSilence)) n.silence = t ? t.id : null;
  else if (kind === 'save' && me.role === 'witch' && room.step === 2 && me.witchSave && n.wolfTarget) n.save = !!body.value;
  else if (kind === 'poison' && me.role === 'witch' && room.step === 2 && me.witchPoison && okT(t && t.id !== me.id)) n.poison = t ? t.id : null;
  else return { error: 'Không thể thực hiện lúc này.' };
  markDirty(room);
  return {};
}

function pushState(sess) {
  if (!sess.res) return;
  const room = rooms.get(sess.roomCode);
  const p = room && P(room, sess.pid);
  if (room && p) sse(sess.res, 'state', view(room, p));
  else sse(sess.res, 'state', { room: null, now: now(), v: VERSION });
}

// ---------------------------------------------------------------- ICE / TURN
let iceCache = null, iceAt = 0;
async function iceServers() {
  const base = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' }];
  if (iceCache && now() - iceAt < 10 * 60 * 1000) return iceCache;
  let extra = [];
  try {
    if (process.env.METERED_DOMAIN && process.env.METERED_API_KEY) {
      const r = await fetch(`https://${process.env.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`);
      if (r.ok) extra = await r.json();
    } else if (process.env.TURN_URLS) {
      extra = [{ urls: process.env.TURN_URLS.split(',').map(s => s.trim()).filter(Boolean), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL }];
    }
  } catch (e) { console.warn('Không lấy được TURN:', e.message); }
  iceCache = base.concat(Array.isArray(extra) ? extra : []); iceAt = now();
  return iceCache;
}

// ---------------------------------------------------------------- HTTP
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg' };
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

function rateOk(sess) {
  const t = now();
  if (t - sess.bucketAt > 10000) { sess.bucket = 0; sess.bucketAt = t; }
  return ++sess.bucket <= 400;
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 100000) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/events' && req.method === 'GET') {
      const token = url.searchParams.get('token') || '';
      if (!TOKEN_RE.test(token)) return json(res, 400, { error: 'bad token' });
      const sess = getSession(token);
      if (sess.res && sess.res !== res) { try { sse(sess.res, 'replaced', {}); sess.res.end(); } catch (e) {} }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 2000\n\n');
      sess.res = res; sess.lastAlive = now();
      sse(res, 'hello', { serverNow: now(), v: VERSION });
      const room = rooms.get(sess.roomCode); const p = room && P(room, sess.pid);
      if (p) { p.connected = true; p.discAt = null; ensureHost(room); markDirty(room); }
      pushState(sess);
      req.on('close', () => {
        if (sess.res !== res) return;
        sess.res = null; sess.lastAlive = now();
        const r = rooms.get(sess.roomCode); const pl = r && P(r, sess.pid);
        if (pl) { pl.connected = false; pl.discAt = now(); markDirty(r); }
      });
      return;
    }
    if (url.pathname === '/api/action' && req.method === 'POST') {
      const body = await readBody(req);
      if (!TOKEN_RE.test(body.token || '')) return json(res, 400, { ok: false, error: 'Phiên không hợp lệ, hãy tải lại trang.' });
      const sess = getSession(body.token);
      if (!rateOk(sess)) return json(res, 429, { ok: false, error: 'Thao tác quá nhanh.' });
      const out = handle(sess, body) || {};
      return json(res, 200, out.error ? { ok: false, error: out.error } : { ok: true, ...out });
    }
    if (url.pathname === '/api/ice') return json(res, 200, { iceServers: await iceServers() });
    if (url.pathname === '/healthz') return json(res, 200, { ok: true, v: VERSION, rooms: rooms.size });

    // file tĩnh
    let file = decodeURIComponent(url.pathname);
    if (file === '/' || !path.extname(file)) file = '/index.html';
    const fp = path.normalize(path.join(PUB, file));
    if (!fp.startsWith(PUB)) { res.writeHead(403); return res.end(); }
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Không tìm thấy'); }
      const ext = path.extname(fp);
      const cache = ['.html', '.js', '.webmanifest', '.json'].includes(ext) ? 'no-cache' : 'public, max-age=604800';
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache });
      res.end(data);
    });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { ok: false, error: 'Lỗi máy chủ.' });
  }
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

// nhịp tim SSE + dọn dẹp
setInterval(() => {
  const t = now();
  for (const s of sessions.values()) {
    if (s.res) { try { s.res.write(': ping\n\n'); } catch (e) {} }
    else if (!s.roomCode && t - s.lastAlive > 30 * 60 * 1000) sessions.delete(s.token);
  }
  for (const room of rooms.values()) {
    let changed = false;
    for (const p of room.players.slice()) {
      if (p.bot || p.connected) continue;
      const away = t - (p.discAt || t);
      if (away > 30000 && room.voice.has(p.id)) { room.voice.delete(p.id); changed = true; }
      if ((room.phase === 'lobby' || p.spectator) && away > 90000) {
        room.players.splice(room.players.indexOf(p), 1); changed = true;
        const s = p.token && sessions.get(p.token); if (s && s.roomCode === room.code) { s.roomCode = null; s.pid = null; }
      }
    }
    const host = P(room, room.hostId);
    if (!host || (!host.bot && !host.connected && t - (host.discAt || t) > 20000)) { const old = room.hostId; ensureHost(room); if (old !== room.hostId) changed = true; }
    const humansOn = room.players.some(p => !p.bot && p.connected);
    if (humansOn) room.emptySince = null; else if (!room.emptySince) room.emptySince = t;
    if (room.emptySince && t - room.emptySince > 10 * 60 * 1000) { clearTimeout(room.timer); rooms.delete(room.code); continue; }
    if (changed) markDirty(room);
  }
}, 15000);

if (require.main === module) {
  server.listen(PORT, () => console.log(`Ma Sói Legends v${VERSION} đang chạy tại http://localhost:${PORT}`));
}
module.exports = { server, rooms, sessions, handle, getSession, ROLES, buildDeck, view };
