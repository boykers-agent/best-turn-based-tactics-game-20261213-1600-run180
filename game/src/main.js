// Sunbanner Vale — a turn-based tactics game on a 12×9 grid.
// Five heroes (knight, archer, mage, cleric, lancer) fight raider bands
// across three missions: a river crossing, a pinewood ambush, and a fort
// assault. Units act one at a time in initiative (speed) order, shown in
// the turn-order strip; on your turn you move over terrain that matters
// (pinewood cover, hills that extend bow range, forts that heal), then
// attack, heal, use a class ability on cooldown, or wait. Raiders are run
// by an AI that picks moves by expected damage, kills, cover and exposure;
// the same AI drives the ?bot=N balance tester. Mouse + keyboard, WebAudio
// synth, seeded RNG (?seed=), screenshot presets (?shot=battle|fort|
// victory|help). No network, no library: canvas + DOM only.

import { TERRAIN, CLASSES, HEROES, MISSIONS } from './data.js';
import { sfx, setMuted, isMuted } from './audio.js';

const COLS = 12, ROWS = 9, TILE = 66;
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------- seeded RNG ----------
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry(Number(params.get('seed')) || 7);
const ri = (n) => Math.floor(rng() * n);

// ---------- state ----------
const S = {
  missionIdx: 0, round: 1, units: [], queue: [], qIndex: 0,
  phase: 'hero',            // hero | anim | over
  mode: 'move',             // move | act | target-attack | target-ability
  selectedId: null, hover: null, cursor: { x: 1, y: 4 },
  log: [], stars: [0, 0, 0], heroLevels: [1, 1, 1, 1, 1],
  movedFrom: null, movedTiles: 0, over: null, helpOpen: false,
  floaters: [], particles: [], projectiles: [], shake: 0,
  instant: false, token: 0, kills: 0, taunted: false, startedAt: 0,
};

const mission = () => MISSIONS[S.missionIdx];
const tileAt = (x, y) => (x < 0 || y < 0 || x >= COLS || y >= ROWS) ? '#' : mission().map[y][x];
const terrainAt = (x, y) => TERRAIN[tileAt(x, y)];
const unitAt = (x, y) => S.units.find((u) => u.alive && u.x === x && u.y === y);
const byId = (id) => S.units.find((u) => u.id === id);
const active = () => byId(S.queue[S.qIndex]);
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (x, y) => x + ',' + y;
const opponents = (u) => S.units.filter((v) => v.alive && v.team !== u.team);
const allies = (u) => S.units.filter((v) => v.alive && v.team === u.team);

function makeUnit(spec, team, x, y, lv) {
  const c = CLASSES[spec.cls];
  const bonus = lv - 1;
  const maxHp = c.hp + bonus * 4;
  return {
    id: spec.id || spec.name.toLowerCase().replace(/[^a-z]+/g, '-'),
    name: spec.name, cls: spec.cls, team, x, y, lv,
    px: x * TILE + TILE / 2, py: y * TILE + TILE / 2,
    hp: maxHp, maxHp, atk: c.atk + bonus, def: c.def + Math.floor(bonus / 2),
    move: c.move, spd: c.spd, range: c.range, boss: !!spec.boss,
    color: spec.color || null, trim: spec.trim || null, hair: spec.hair || null,
    acted: false, cd: 0, alive: true, flash: 0, facing: team === 'hero' ? 1 : -1,
  };
}

const ENEMY_LOOK = {
  brute: ['#8a4a2b', '#5d2f18', '#2b1a10'], skirmisher: ['#6b7a3a', '#43501f', '#1c1c22'],
  hexer: ['#4a3a5e', '#2e2340', '#c9c9d4'], shaman: ['#7a5a2b', '#4d3714', '#e8e0cc'],
  wolfrider: ['#5e4a3a', '#382a1e', '#14100c'], captain: ['#3a3a44', '#17171f', '#0d0d12'],
};

function loadMission(idx, { heroLv = null } = {}) {
  S.token++;
  S.missionIdx = idx;
  const m = mission();
  if (heroLv) S.heroLevels = HEROES.map(() => heroLv);
  S.units = [];
  HEROES.forEach((h, i) => S.units.push(makeUnit(h, 'hero', m.heroes[i][0], m.heroes[i][1], S.heroLevels[i])));
  m.enemies.forEach((e) => {
    const u = makeUnit(e, 'enemy', e.x, e.y, e.lv);
    const look = ENEMY_LOOK[e.cls];
    u.color = look[0]; u.trim = look[1]; u.hair = look[2];
    S.units.push(u);
  });
  S.round = 1; S.over = null; S.kills = 0; S.taunted = false; S.startedAt = Date.now();
  S.floaters = []; S.particles = []; S.projectiles = []; S.helpOpen = false;
  S.log = [];
  log(`⚑ <b>${m.name}</b> — ${m.objective}`, 'sys');
  log('Units act in initiative order (fastest first). Blue tiles = move, red rings = attack.');
  buildQueue();
  $('overlay').classList.add('hidden');
  startTurn();
}

function buildQueue() {
  S.queue = S.units.filter((u) => u.alive)
    .sort((a, b) => b.spd - a.spd || (a.team === b.team ? a.name.localeCompare(b.name) : a.team === 'hero' ? -1 : 1))
    .map((u) => u.id);
  S.qIndex = 0;
  S.units.forEach((u) => { u.acted = false; });
}

function log(html, cls = '') {
  S.log.push({ html, cls });
  if (S.log.length > 40) S.log.shift();
}

// ---------- movement & targeting ----------
function reachable(u) {
  // Dijkstra over terrain costs; enemies block, allies can be passed.
  const best = new Map([[key(u.x, u.y), { x: u.x, y: u.y, cost: 0, prev: null }]]);
  const frontier = [{ x: u.x, y: u.y, cost: 0 }];
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost);
    const cur = frontier.shift();
    if (cur.cost > best.get(key(cur.x, cur.y)).cost) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = cur.x + dx, y = cur.y + dy;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
      const t = terrainAt(x, y);
      if (t.move >= 99) continue;
      const occ = unitAt(x, y);
      if (occ && occ.team !== u.team) continue;
      const cost = cur.cost + t.move;
      if (cost > u.move) continue;
      const k = key(x, y);
      if (!best.has(k) || cost < best.get(k).cost) {
        best.set(k, { x, y, cost, prev: key(cur.x, cur.y) });
        frontier.push({ x, y, cost });
      }
    }
  }
  // Cannot stop on an occupied tile (except own start).
  for (const [k, v] of [...best]) {
    const occ = unitAt(v.x, v.y);
    if (occ && occ !== u) best.delete(k);
  }
  return best;
}

function pathTo(reach, x, y) {
  const path = [];
  let k = key(x, y);
  while (k) { const n = reach.get(k); if (!n) return path; path.unshift({ x: n.x, y: n.y }); k = n.prev; }
  return path;
}

function rangeOf(u, x = u.x, y = u.y) {
  const [mn, mx] = u.range;
  const hillBonus = mx > 1 && tileAt(x, y) === 'H' ? 1 : 0;
  return [mn, mx + hillBonus];
}
const inRange = (u, tx, ty, x = u.x, y = u.y) => {
  const [mn, mx] = rangeOf(u, x, y);
  const d = Math.abs(x - tx) + Math.abs(y - ty);
  return d >= mn && d <= mx;
};
const attackTargets = (u, x = u.x, y = u.y) => opponents(u).filter((v) => inRange(u, v.x, v.y, x, y));
const healTargets = (u, x = u.x, y = u.y) =>
  allies(u).filter((v) => v.hp < v.maxHp && dist({ x, y }, v) <= 2);
const isHealer = (u) => u.cls === 'cleric' || u.cls === 'shaman';
const isCaster = (u) => u.cls === 'mage' || u.cls === 'hexer';

// ---------- combat maths ----------
function forecast(att, def, bonus = 0) {
  const effDef = isCaster(att) ? Math.ceil(def.def / 2) : def.def;
  const base = Math.max(1, att.atk + bonus - effDef - terrainAt(def.x, def.y).def);
  const hit = Math.max(55, Math.min(98, 92 - terrainAt(def.x, def.y).eva));
  return { lo: Math.max(1, base - 1), hi: base + 1, base, hit, crit: 10, kills: base - 1 >= def.hp };
}

function floatText(x, y, text, color, big = false) {
  if (S.instant) return;
  S.floaters.push({ x: x * TILE + TILE / 2, y: y * TILE + 8, text, color, big, t: 0 });
}
function burst(x, y, color, n = 14) {
  if (S.instant) return;
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, sp = 30 + rng() * 90;
    S.particles.push({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, t: 0, life: 0.45 + rng() * 0.4, color, r: 2 + rng() * 3 });
  }
}

function dealDamage(att, def, { mult = 1, bonus = 0, label = '' } = {}) {
  const f = forecast(att, def, bonus);
  if (rng() * 100 >= f.hit) {
    floatText(def.x, def.y, 'MISS', '#ffffff');
    log(`${att.name} ${label || 'attacks'} ${def.name} — <b>miss!</b> (${f.hit}% to hit)`);
    sfx.miss();
    return { hit: false, dmg: 0, killed: false };
  }
  const crit = rng() * 100 < f.crit;
  let dmg = Math.max(1, Math.round((f.base + ri(3) - 1) * mult * (crit ? 1.5 : 1)));
  def.hp -= dmg;
  def.flash = 1;
  floatText(def.x, def.y, (crit ? 'CRIT ' : '') + '−' + dmg, crit ? '#ffd23e' : '#ff5a3c', crit);
  burst(def.x, def.y, crit ? '#ffd23e' : '#ff8a5c', crit ? 22 : 12);
  if (crit) { sfx.crit(); S.shake = Math.max(S.shake, 5); }
  const killed = def.hp <= 0;
  if (killed) {
    def.hp = 0; def.alive = false;
    if (def.team === 'enemy') S.kills++;
    floatText(def.x, def.y, '✝ DOWN', '#fff');
    burst(def.x, def.y, def.color, 26);
    log(`💥 <b>${att.name}</b> ${label || 'hits'} <b>${def.name}</b> for ${dmg}${crit ? ' (CRIT!)' : ''} — <b>${def.name} is down!</b>`, att.team === 'hero' ? 'good' : 'bad');
    sfx.death();
  } else {
    log(`${att.name} ${label || 'hits'} ${def.name} for <b>${dmg}</b>${crit ? ' (CRIT!)' : ''} — ${def.name} at ${def.hp}/${def.maxHp} HP.`,
      att.team === 'hero' ? 'good' : 'bad');
    sfx.hurt();
  }
  return { hit: true, dmg, killed };
}

function healUnit(healer, target, amount, label = 'mends') {
  const healed = Math.min(amount, target.maxHp - target.hp);
  target.hp += healed;
  floatText(target.x, target.y, '+' + healed + ' HP', '#57e389', true);
  burst(target.x, target.y, '#a8f0b8', 16);
  log(`✚ <b>${healer.name}</b> ${label} <b>${target.name}</b> for ${healed} HP (${target.hp}/${target.maxHp}).`,
    healer.team === 'hero' ? 'good' : 'bad');
  sfx.heal();
  return healed;
}

function maybeCounter(att, def) {
  if (!def.alive || !att.alive) return;
  if (!inRange(def, att.x, att.y)) return;
  if (isHealer(def) && rng() < 0.5) return;
  log(`↩ ${def.name} counterattacks!`);
  dealDamage(def, att, { mult: 0.7, label: 'counters' });
}

// ---------- turn flow ----------
function checkEnd() {
  if (S.over) return true;
  const heroes = S.units.filter((u) => u.team === 'hero' && u.alive).length;
  const enemies = S.units.filter((u) => u.team === 'enemy' && u.alive).length;
  if (enemies === 0) { endMission(true); return true; }
  if (heroes === 0) { endMission(false); return true; }
  return false;
}

function endMission(won) {
  S.over = won ? 'victory' : 'defeat';
  S.phase = 'over';
  const m = mission();
  const standing = S.units.filter((u) => u.team === 'hero' && u.alive).length;
  let stars = 0;
  if (won) {
    stars = (S.round <= m.par && standing === 5) ? 3 : (S.round <= m.par + 3 || standing >= 4) ? 2 : 1;
    S.stars[S.missionIdx] = Math.max(S.stars[S.missionIdx], stars);
    sfx.victory();
    log(`🏆 <b>Victory in ${S.round} rounds!</b> ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`, 'good');
  } else {
    sfx.defeat();
    log('☠ The Sunbanner falls… but the vale remembers. Try again!', 'bad');
  }
  if (!S.instant) showEndOverlay(won, stars, standing);
  update();
}

function startTurn() {
  if (checkEnd()) return;
  // Skip the dead in the queue.
  while (S.qIndex < S.queue.length && !byId(S.queue[S.qIndex]).alive) S.qIndex++;
  if (S.qIndex >= S.queue.length) {
    S.round++;
    buildQueue();
    log(`— <b>Round ${S.round}</b> — initiative reshuffled by speed.`, 'sys');
    sfx.turn();
    return startTurn();
  }
  const u = active();
  S.selectedId = u.id;
  S.movedFrom = null; S.movedTiles = 0; S.mode = 'move';
  if (u.cd > 0) u.cd--;
  const heal = terrainAt(u.x, u.y).heal;
  if (heal && u.hp < u.maxHp) healUnit(u, u, heal, 'rests in the ' + terrainAt(u.x, u.y).name.toLowerCase() + ' and recovers');
  if (checkEnd()) return;
  if (u.team === 'hero') {
    S.phase = 'hero';
    log(`⚑ <b>${u.name}</b> (${CLASSES[u.cls].title}) to move — ${u.move} tiles, range ${rangeOf(u).join('–')}.`);
    update();
  } else {
    S.phase = 'anim';
    update();
    const token = S.token;
    if (!S.instant) setTimeout(() => { if (token === S.token && !S.over) aiAct(u); }, 520);
    // Instant (bot) mode: runBot's loop dispatches aiAct itself, so the
    // call stack stays flat however long the battle runs.
  }
}

function endTurn() {
  const u = active();
  if (u) u.acted = true;
  S.qIndex++;
  if (checkEnd()) { update(); return; }
  startTurn();
}

// Animated slide along a path; instant in bot mode.
function animateMove(u, path, done) {
  const tiles = Math.max(0, path.length - 1);
  u.x = path[path.length - 1].x; u.y = path[path.length - 1].y;
  if (S.instant || tiles === 0) {
    u.px = u.x * TILE + TILE / 2; u.py = u.y * TILE + TILE / 2;
    done(); return;
  }
  S.phase = 'anim';
  const token = S.token;
  let i = 1;
  const step = () => {
    if (token !== S.token) return;
    if (i >= path.length) { u.px = u.x * TILE + TILE / 2; u.py = u.y * TILE + TILE / 2; done(); return; }
    const from = { x: u.px, y: u.py };
    const to = { x: path[i].x * TILE + TILE / 2, y: path[i].y * TILE + TILE / 2 };
    u.facing = to.x >= from.x ? 1 : -1;
    const t0 = performance.now();
    const tick = (now) => {
      if (token !== S.token) return;
      const t = Math.min(1, (now - t0) / 150);
      u.px = from.x + (to.x - from.x) * t;
      u.py = from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * 7;
      if (t < 1) requestAnimationFrame(tick);
      else { sfx.step(); i++; step(); }
    };
    requestAnimationFrame(tick);
  };
  step();
}

function projectile(u, tx, ty, kind, done) {
  if (S.instant) { done(); return; }
  S.phase = 'anim';
  const token = S.token;
  S.projectiles.push({
    x0: u.px, y0: u.py - 18, x1: tx * TILE + TILE / 2, y1: ty * TILE + TILE / 2 - 10,
    t: 0, kind, done: () => { if (token === S.token) done(); },
  });
}

// ---------- player actions ----------
function heroMoveTo(x, y) {
  const u = active();
  const reach = reachable(u);
  if (!reach.has(key(x, y))) return false;
  const path = pathTo(reach, x, y);
  S.movedFrom = { x: u.x, y: u.y };
  S.movedTiles = path.length - 1;
  sfx.move();
  animateMove(u, path, () => {
    S.phase = 'hero'; S.mode = 'act';
    const t = terrainAt(u.x, u.y);
    log(`${u.name} moves to ${t.name}${t.def ? ` (+${t.def} DEF)` : ''}. Now attack, use an ability, or wait.`);
    update();
  });
  update();
  return true;
}

function heroAttack(target) {
  const u = active();
  const kind = u.range[1] > 1 ? (isCaster(u) ? 'fire' : 'arrow') : 'slash';
  if (kind === 'slash') sfx.sword(); else if (kind === 'arrow') sfx.bow(); else sfx.fire();
  projectile(u, target.x, target.y, kind, () => {
    dealDamage(u, target);
    maybeCounter(u, target);
    finishAction();
  });
  update();
}

function heroHeal(target) {
  const u = active();
  projectile(u, target.x, target.y, 'sparkle', () => {
    healUnit(u, target, 12);
    finishAction();
  });
  update();
}

function heroAbility(tx, ty) {
  const u = active();
  const cls = u.cls;
  u.cd = 3;
  if (cls === 'knight' || cls === 'brute' || cls === 'captain') {
    sfx.sword(); S.shake = Math.max(S.shake, 4);
    const foes = opponents(u).filter((v) => dist(u, v) === 1);
    log(`⚔ <b>${u.name}</b> uses <b>Cleave</b> on ${foes.map((f) => f.name).join(', ')}!`);
    foes.forEach((f) => dealDamage(u, f, { mult: 0.7, label: 'cleaves' }));
    finishAction();
  } else if (cls === 'cleric' || cls === 'shaman') {
    const healed = allies(u).filter((v) => dist(u, v) <= 2 && v.hp < v.maxHp);
    log(`✚ <b>${u.name}</b> calls <b>Radiance</b>!`);
    healed.forEach((a) => healUnit(u, a, 10, 'radiance-mends'));
    finishAction();
  } else if (cls === 'rider' || cls === 'wolfrider') {
    const target = unitAt(tx, ty);
    const bonus = Math.min(6, S.movedTiles);
    sfx.sword(); S.shake = Math.max(S.shake, 4);
    log(`♞ <b>${u.name}</b> <b>Charges</b> ${target.name} (+${bonus} from ${S.movedTiles} tiles ridden)!`);
    dealDamage(u, target, { bonus, label: 'charges' });
    maybeCounter(u, target);
    finishAction();
  } else if (cls === 'archer' || cls === 'skirmisher') {
    sfx.bow();
    projectile(u, tx, ty, 'volley', () => {
      log(`➶ <b>${u.name}</b> looses a <b>Volley</b> over the ${terrainAt(tx, ty).name.toLowerCase()}!`);
      opponents(u).filter((v) => Math.abs(v.x - tx) <= 1 && Math.abs(v.y - ty) <= 1)
        .forEach((f) => dealDamage(u, f, { mult: 0.6, label: 'volleys' }));
      burst(tx, ty, '#ffe9a8', 20);
      finishAction();
    });
  } else { // mage / hexer fireball
    sfx.fire();
    projectile(u, tx, ty, 'fire', () => {
      S.shake = Math.max(S.shake, 6);
      log(`✦ <b>${u.name}</b> hurls a <b>Fireball</b>!`);
      const centre = unitAt(tx, ty);
      if (centre && centre.team !== u.team) dealDamage(u, centre, { label: 'fireballs' });
      opponents(u).filter((v) => v !== centre && Math.abs(v.x - tx) + Math.abs(v.y - ty) === 1)
        .forEach((f) => dealDamage(u, f, { mult: 0.5, label: 'splashes' }));
      burst(tx, ty, '#ff8a3c', 34); burst(tx, ty, '#ffd23e', 20);
      finishAction();
    });
  }
  update();
}

function finishAction() {
  if (checkEnd()) { update(); return; }
  const token = S.token;
  if (S.instant) { S.needAdvance = true; return; }
  S.phase = 'anim';
  update();
  setTimeout(() => { if (token === S.token && !S.over) endTurn(); }, 620);
}

// ---------- AI (raiders, and heroes in bot mode) ----------
function aiAct(u) {
  if (!u.alive || S.over) { endTurn(); return; }
  // Captain Vex holds the fort until heroes close in.
  if (u.boss && S.round <= 2 && opponents(u).every((v) => dist(u, v) > 5)) {
    if (!S.taunted) { S.taunted = true; log('♜ <b>Captain Vex</b> plants the black banner: “Come and take it, little sun.”', 'bad'); }
    finishAction(); return;
  }
  const reach = reachable(u);
  const tiles = [...reach.values()];
  let best = null;
  const consider = (score, tile, kind, target) => {
    if (!best || score > best.score) best = { score, tile, kind, target };
  };
  for (const tile of tiles) {
    const cover = terrainAt(tile.x, tile.y).def * 2.2 + terrainAt(tile.x, tile.y).eva * 0.08;
    const moved = pathTo(reach, tile.x, tile.y).length - 1;
    // Exposure: opponents who could reach-and-hit this tile next.
    let exposure = 0;
    for (const foe of opponents(u)) {
      if (Math.abs(foe.x - tile.x) + Math.abs(foe.y - tile.y) <= foe.move + foe.range[1]) exposure += foe.atk * 0.16;
    }
    const base = cover - exposure - moved * 0.15;
    // Normal attacks from this tile.
    for (const foe of attackTargets(u, tile.x, tile.y)) {
      const f = forecast(u, foe);
      let score = base + (f.base * f.hit) / 100 * 2.4 + (f.base >= foe.hp ? 55 : 0) + (foe.maxHp - foe.hp) * 0.25;
      if (isHealer(foe)) score += 9; // drop their healer first
      if (foe.boss) score += 6;
      consider(score, tile, 'attack', foe);
    }
    // Heals.
    if (isHealer(u)) {
      for (const ally of healTargets(u, tile.x, tile.y)) {
        const amount = Math.min(12, ally.maxHp - ally.hp);
        if (amount >= 4) consider(base + amount * 2.6 + (ally.hp <= ally.maxHp * 0.35 ? 18 : 0), tile, 'heal', ally);
      }
    }
    // Abilities.
    if (u.cd === 0) {
      if (u.cls === 'knight' || u.cls === 'brute' || u.cls === 'captain') {
        const foes = opponents(u).filter((v) => Math.abs(v.x - tile.x) + Math.abs(v.y - tile.y) === 1);
        if (foes.length >= 2) consider(base + foes.reduce((s, f) => s + forecast(u, f).base * 0.7, 0) * 2.2 + 8, tile, 'ability', null);
      } else if (u.cls === 'cleric' || u.cls === 'shaman') {
        const hurt = allies(u).filter((v) => Math.abs(v.x - tile.x) + Math.abs(v.y - tile.y) <= 2 && v.hp < v.maxHp);
        const total = hurt.reduce((s, a) => s + Math.min(10, a.maxHp - a.hp), 0);
        if (hurt.length >= 2 && total >= 12) consider(base + total * 2.2, tile, 'ability', null);
      } else if (u.cls === 'rider' || u.cls === 'wolfrider') {
        for (const foe of attackTargets(u, tile.x, tile.y)) {
          const bonus = Math.min(6, moved);
          if (bonus >= 3) consider(base + (forecast(u, foe, bonus).base) * 2.4 + 10 + (forecast(u, foe, bonus).base >= foe.hp ? 55 : 0), tile, 'ability', foe);
        }
      } else if (u.cls === 'archer' || u.cls === 'skirmisher' || isCaster(u)) {
        // Best AoE centre tile in ability range.
        const [mn, mx] = u.cls === 'archer' || u.cls === 'skirmisher' ? [2, rangeOf(u, tile.x, tile.y)[1]] : [1, 2];
        for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
          const d = Math.abs(tx - tile.x) + Math.abs(ty - tile.y);
          if (d < mn || d > mx) continue;
          const splash = u.cls === 'archer' || u.cls === 'skirmisher'
            ? opponents(u).filter((v) => Math.abs(v.x - tx) <= 1 && Math.abs(v.y - ty) <= 1)
            : opponents(u).filter((v) => Math.abs(v.x - tx) + Math.abs(v.y - ty) <= 1);
          if (splash.length < 2) continue;
          const dmg = splash.reduce((s, f) => s + forecast(u, f).base * 0.6, 0);
          consider(base + dmg * 2.3 + 6, tile, 'ability', { x: tx, y: ty });
        }
      }
    }
  }
  // No profitable action: advance toward the nearest opponent (or hold cover).
  if (!best || best.score < 4) {
    let advance = null;
    for (const tile of tiles) {
      const nearest = Math.min(...opponents(u).map((v) => Math.abs(v.x - tile.x) + Math.abs(v.y - tile.y)));
      const score = -nearest * 3 + terrainAt(tile.x, tile.y).def * 2 - (tile.x === u.x && tile.y === u.y ? 0.5 : 0);
      if (!advance || score > advance.score) advance = { score, tile };
    }
    best = { score: 0, tile: advance.tile, kind: 'wait', target: null };
  }
  const path = pathTo(reach, best.tile.x, best.tile.y);
  S.movedFrom = { x: u.x, y: u.y };
  S.movedTiles = path.length - 1;
  animateMove(u, path, () => {
    if (S.over) return;
    if (best.kind === 'attack') {
      const kind = u.range[1] > 1 ? (isCaster(u) ? 'fire' : 'arrow') : 'slash';
      if (kind === 'slash') sfx.sword(); else if (kind === 'arrow') sfx.bow(); else sfx.fire();
      projectile(u, best.target.x, best.target.y, kind, () => {
        dealDamage(u, best.target);
        maybeCounter(u, best.target);
        finishAction();
      });
    } else if (best.kind === 'heal') {
      projectile(u, best.target.x, best.target.y, 'sparkle', () => { healUnit(u, best.target, 12); finishAction(); });
    } else if (best.kind === 'ability') {
      heroAbility(best.target ? best.target.x : u.x, best.target ? best.target.y : u.y);
    } else {
      if (S.movedTiles > 0) log(`${u.name} advances to the ${terrainAt(u.x, u.y).name.toLowerCase()} and waits.`);
      else log(`${u.name} holds position.`);
      finishAction();
    }
    update();
  });
  update();
}

// ---------- bot balance tester (?bot=N) ----------
function runBot(seed) {
  S.instant = true;
  rng = mulberry(seed);
  const results = [];
  for (let m = 0; m < MISSIONS.length; m++) {
    S.heroLevels = HEROES.map(() => 1 + m);
    loadMission(m);
    let guard = 0;
    while (!S.over && guard++ < 600) {
      const u = active();
      if (!u || !u.alive) { S.qIndex++; if (S.qIndex >= S.queue.length) { S.round++; buildQueue(); } continue; }
      if (S.round > 40) { S.over = 'timeout'; break; }
      if (S.needAdvance) { S.needAdvance = false; endTurn(); }
      else aiAct(u);
    }
    const standing = S.units.filter((x) => x.team === 'hero' && x.alive).length;
    results.push(`${MISSIONS[m].short}: ${S.over} in ${S.round} rounds, heroes standing ${standing}/5, kills ${S.kills}`);
  }
  S.instant = false;
  const text = `BOT seed=${seed} — ` + results.join(' · ');
  document.title = text;
  const div = document.createElement('div');
  div.id = 'bot-result';
  div.textContent = text;
  div.style.cssText = 'position:fixed;left:8px;bottom:8px;background:#fff8e2;border:2px solid #c9a44a;border-radius:10px;padding:10px 14px;font:700 15px Trebuchet MS;z-index:99;max-width:900px';
  document.body.appendChild(div);
  console.log(text);
  return text;
}

// ---------- rendering ----------
function hash(x, y, n = 0) {
  let h = (x * 374761393 + y * 668265263 + n * 974634211) >>> 0;
  h = (h ^ (h >> 13)) >>> 0;
  return ((h * 1274126177) >>> 0) / 4294967296;
}

function drawTerrain(now) {
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const t = tileAt(x, y);
    const px = x * TILE, py = y * TILE;
    // Meadow base with a soft checker.
    ctx.fillStyle = (x + y) % 2 ? '#a5d97e' : '#9bd171';
    ctx.fillRect(px, py, TILE, TILE);
    if (t === 'R' || t === '=') { /* drawn below */ }
    // Grass tufts & flowers.
    for (let i = 0; i < 3; i++) {
      const gx = px + 8 + hash(x, y, i) * (TILE - 16);
      const gy = py + 10 + hash(y, x, i + 9) * (TILE - 18);
      ctx.strokeStyle = 'rgba(70,140,60,.55)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(gx, gy); ctx.lineTo(gx - 3, gy - 6);
      ctx.moveTo(gx + 3, gy); ctx.lineTo(gx + 4, gy - 7);
      ctx.stroke();
    }
    if (hash(x, y, 31) > 0.78 && (t === '.' || t === 'R')) {
      const fx = px + 12 + hash(x, y, 32) * 42, fy = py + 12 + hash(x, y, 33) * 42;
      ctx.fillStyle = ['#ffd23e', '#ff9ec4', '#ffffff'][Math.floor(hash(x, y, 34) * 3)];
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2;
        ctx.beginPath(); ctx.arc(fx + Math.cos(a) * 3.4, fy + Math.sin(a) * 3.4, 2.6, 0, 7); ctx.fill();
      }
      ctx.fillStyle = '#f08c1d';
      ctx.beginPath(); ctx.arc(fx, fy, 2.2, 0, 7); ctx.fill();
    }
    if (t === 'R') {
      ctx.fillStyle = '#e3c88f';
      const horiz = ['R', '='].includes(tileAt(x - 1, y)) || ['R', '='].includes(tileAt(x + 1, y));
      if (horiz) ctx.fillRect(px, py + 16, TILE, TILE - 32);
      else ctx.fillRect(px + 16, py, TILE - 32, TILE);
      ctx.fillStyle = 'rgba(160,120,60,.5)';
      for (let i = 0; i < 4; i++) ctx.fillRect(px + 8 + hash(x, y, 40 + i) * 48, py + 22 + hash(y, x, 40 + i) * 22, 5, 3);
    }
    if (t === '~' || t === '=') {
      const grad = ctx.createLinearGradient(px, py, px, py + TILE);
      grad.addColorStop(0, '#5ec8e8'); grad.addColorStop(1, '#2a9fd4');
      ctx.fillStyle = grad;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.strokeStyle = 'rgba(255,255,255,.65)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        const wy = py + 14 + i * 20 + Math.sin(now / 700 + x + i * 2) * 2.5;
        ctx.beginPath();
        ctx.moveTo(px + 6, wy);
        ctx.quadraticCurveTo(px + 20, wy - 5, px + 34, wy);
        ctx.quadraticCurveTo(px + 48, wy + 5, px + TILE - 6, wy);
        ctx.stroke();
      }
      if (t === '=') {
        // Bridge planks + rails.
        ctx.fillStyle = '#b07a3f';
        ctx.fillRect(px, py + 13, TILE, TILE - 26);
        ctx.fillStyle = '#96652f';
        for (let i = 0; i < 5; i++) ctx.fillRect(px + 4 + i * 13, py + 13, 3, TILE - 26);
        ctx.fillStyle = '#7a5226';
        ctx.fillRect(px, py + 10, TILE, 5); ctx.fillRect(px, py + TILE - 15, TILE, 5);
        ctx.fillStyle = '#5d3d1a';
        ctx.fillRect(px + 3, py + 6, 6, 12); ctx.fillRect(px + TILE - 9, py + 6, 6, 12);
        ctx.fillRect(px + 3, py + TILE - 18, 6, 12); ctx.fillRect(px + TILE - 9, py + TILE - 18, 6, 12);
      }
    }
    if (t === 'H') {
      ctx.fillStyle = '#c9b06a';
      ctx.beginPath(); ctx.ellipse(px + 33, py + 46, 30, 17, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#b89a4e';
      ctx.beginPath(); ctx.ellipse(px + 33, py + 46, 21, 12, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#8a7434';
      ctx.beginPath(); ctx.moveTo(px + 22, py + 40); ctx.lineTo(px + 33, py + 26); ctx.lineTo(px + 44, py + 40); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.75)';
      ctx.beginPath(); ctx.moveTo(px + 28, py + 33); ctx.lineTo(px + 33, py + 26); ctx.lineTo(px + 38, py + 33); ctx.lineTo(px + 34, py + 31); ctx.lineTo(px + 31, py + 34); ctx.closePath(); ctx.fill();
    }
    if (t === 'F') {
      const trees = [[20, 44, 1], [45, 40, 1.15], [33, 52, 0.85]];
      for (const [ox, oy, s] of trees) {
        ctx.fillStyle = '#6b4420';
        ctx.fillRect(px + ox - 2.5 * s, py + oy - 8 * s, 5 * s, 10 * s);
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = ['#2e7d46', '#359653', '#43b364'][i];
          const w = (17 - i * 4) * s, top = py + oy - (16 + i * 11) * s;
          ctx.beginPath();
          ctx.moveTo(px + ox - w, top + 15 * s);
          ctx.lineTo(px + ox, top);
          ctx.lineTo(px + ox + w, top + 15 * s);
          ctx.closePath(); ctx.fill();
        }
      }
    }
    if (t === 'V') {
      ctx.fillStyle = '#f7ecd2';
      ctx.fillRect(px + 13, py + 30, 40, 28);
      ctx.fillStyle = '#c0392b';
      ctx.beginPath(); ctx.moveTo(px + 8, py + 32); ctx.lineTo(px + 33, py + 12); ctx.lineTo(px + 58, py + 32); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#6b4420';
      ctx.fillRect(px + 28, py + 42, 10, 16);
      ctx.fillStyle = '#ffd23e';
      ctx.fillRect(px + 17, py + 38, 8, 8); ctx.fillRect(px + 42, py + 38, 8, 8);
    }
    if (t === 'T') {
      ctx.fillStyle = '#dde2e8';
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = '#cfd4da';
      ctx.fillRect(px + 6, py + 18, TILE - 12, TILE - 22);
      ctx.fillStyle = '#aeb6c0';
      for (let i = 0; i < 4; i++) ctx.fillRect(px + 6 + i * 15, py + 8, 9, 14);
      ctx.fillRect(px + 6, py + 18, TILE - 12, 5);
      ctx.strokeStyle = 'rgba(90,100,115,.5)'; ctx.lineWidth = 1.4;
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(px + 8, py + 34 + i * 10); ctx.lineTo(px + TILE - 8, py + 34 + i * 10); ctx.stroke(); }
      ctx.fillStyle = '#3a3a44';
      ctx.beginPath(); ctx.moveTo(px + 33, py + 4); ctx.lineTo(px + 46, py + 9); ctx.lineTo(px + 33, py + 14); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#5d3d1a'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(px + 33, py + 22); ctx.lineTo(px + 33, py + 3); ctx.stroke();
    }
    if (t === '#') {
      ctx.fillStyle = '#9aa2ac';
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = '#7e8791';
      for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {
        ctx.fillRect(px + 3 + c * 32 + (r % 2) * 14 - 7, py + 4 + r * 21, 28, 17);
      }
      ctx.fillStyle = '#b6bec7';
      ctx.fillRect(px, py, TILE, 6);
    }
    // Grid line.
    ctx.strokeStyle = 'rgba(60,90,40,.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
  }
}

function drawHighlights(now) {
  const u = active();
  const pulse = 0.5 + Math.sin(now / 260) * 0.22;
  // Threat zone of an inspected enemy.
  const sel = byId(S.selectedId);
  if (sel && sel.team === 'enemy' && sel.alive && S.phase === 'hero') {
    const reach = reachable(sel);
    ctx.fillStyle = 'rgba(155,89,182,.20)';
    for (const tile of reach.values()) {
      for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
        if (inRange(sel, tx, ty, tile.x, tile.y)) ctx.fillRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
      }
    }
  }
  if (!u || u.team !== 'hero' || S.phase !== 'hero') return;
  if (S.mode === 'move') {
    const reach = reachable(u);
    for (const tile of reach.values()) {
      if (tile.x === u.x && tile.y === u.y) continue;
      ctx.fillStyle = `rgba(46,134,255,${0.30 + pulse * 0.12})`;
      ctx.fillRect(tile.x * TILE + 2, tile.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = 'rgba(20,90,200,.75)'; ctx.lineWidth = 1.6;
      ctx.strokeRect(tile.x * TILE + 2.5, tile.y * TILE + 2.5, TILE - 5, TILE - 5);
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath(); ctx.arc(tile.x * TILE + TILE / 2, tile.y * TILE + TILE / 2, 3.4, 0, 7); ctx.fill();
    }
    // Path preview to hovered tile.
    if (S.hover && reach.has(key(S.hover.x, S.hover.y))) {
      const path = pathTo(reach, S.hover.x, S.hover.y);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.setLineDash([2, 9]); ctx.lineCap = 'round';
      ctx.beginPath();
      path.forEach((p, i) => { const cx = p.x * TILE + 33, cy = p.y * TILE + 33; i ? ctx.lineTo(cx, cy) : ctx.moveTo(cx, cy); });
      ctx.stroke(); ctx.setLineDash([]);
    }
  }
  const showTargets = S.mode === 'act' || S.mode === 'target-attack' || S.mode === 'move';
  if (showTargets) {
    // Attack-range wash.
    ctx.fillStyle = 'rgba(255,80,60,.13)';
    for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
      if (inRange(u, tx, ty)) ctx.fillRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
    }
    for (const foe of attackTargets(u)) {
      ctx.strokeStyle = `rgba(220,40,30,${0.65 + pulse * 0.35})`; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.arc(foe.px, foe.py, 27 + pulse * 3, 0, 7); ctx.stroke();
      ctx.fillStyle = '#d92b1f';
      ctx.font = '900 17px Trebuchet MS'; ctx.textAlign = 'center';
      ctx.fillText('⚔', foe.px + 24, foe.py - 20);
    }
    if (isHealer(u)) for (const ally of healTargets(u)) {
      ctx.strokeStyle = `rgba(46,180,90,${0.65 + pulse * 0.35})`; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.arc(ally.px, ally.py, 27 + pulse * 3, 0, 7); ctx.stroke();
      ctx.fillStyle = '#1e9e4a'; ctx.font = '900 17px Trebuchet MS'; ctx.textAlign = 'center';
      ctx.fillText('✚', ally.px + 24, ally.py - 20);
    }
  }
  if (S.mode === 'target-ability') {
    const cls = u.cls;
    const [mn, mx] = cls === 'archer' ? [2, rangeOf(u)[1]] : cls === 'mage' ? [1, 2] : [1, 1];
    ctx.fillStyle = 'rgba(255,150,40,.18)';
    for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
      const d = Math.abs(tx - u.x) + Math.abs(ty - u.y);
      if (d >= mn && d <= mx) ctx.fillRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
    }
    if (S.hover) {
      const h = S.hover;
      const cells = cls === 'archer'
        ? [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
        : [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
      ctx.fillStyle = 'rgba(255,110,30,.45)';
      ctx.strokeStyle = '#e05a10'; ctx.lineWidth = 2.4;
      for (const [dx, dy] of cells) {
        const tx = h.x + dx, ty = h.y + dy;
        if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) continue;
        ctx.fillRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeRect(tx * TILE + 2.5, ty * TILE + 2.5, TILE - 5, TILE - 5);
      }
    }
  }
  // Hover + keyboard cursor.
  if (S.hover) {
    ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2.6;
    ctx.strokeRect(S.hover.x * TILE + 1.5, S.hover.y * TILE + 1.5, TILE - 3, TILE - 3);
  }
  ctx.strokeStyle = '#6b4a08'; ctx.lineWidth = 2.2; ctx.setLineDash([6, 5]);
  ctx.strokeRect(S.cursor.x * TILE + 4.5, S.cursor.y * TILE + 4.5, TILE - 9, TILE - 9);
  ctx.setLineDash([]);
}

// One chibi sprite, drawn for the board and (scaled up) the portrait card.
function drawUnit(c, u, cx, cy, s = 1, now = 0) {
  const bob = Math.sin(now / 420 + u.x * 1.7 + u.y) * 1.6 * s;
  c.save();
  c.translate(cx, cy + bob);
  c.scale(u.facing * s, s);
  if (u.acted && u.alive) c.globalAlpha = 0.55;
  // Shadow.
  c.fillStyle = 'rgba(40,60,30,.30)';
  c.beginPath(); c.ellipse(0, 24, 17, 5.5, 0, 0, 7); c.fill();
  const mounted = u.cls === 'rider' || u.cls === 'wolfrider';
  if (mounted) {
    const beast = u.cls === 'rider' ? '#c98d54' : '#6e6e7a';
    const dark = u.cls === 'rider' ? '#8a5a2b' : '#44444e';
    c.fillStyle = beast;
    c.beginPath(); c.ellipse(0, 12, 21, 10, 0, 0, 7); c.fill();           // body
    c.beginPath(); c.ellipse(19, 2, 8, 6.5, -0.5, 0, 7); c.fill();        // head
    c.fillStyle = dark;
    c.fillRect(-19, 16, 4.5, 11); c.fillRect(-9, 18, 4.5, 10);           // legs
    c.fillRect(9, 18, 4.5, 10); c.fillRect(16, 15, 4.5, 11);
    c.beginPath(); c.moveTo(-20, 6); c.quadraticCurveTo(-28, 14, -24, 24); c.lineTo(-18, 22); c.closePath(); c.fill(); // tail
    c.beginPath(); c.moveTo(13, -4); c.lineTo(17, -11); c.lineTo(20, -3); c.closePath(); c.fill(); // ear
    c.fillStyle = '#1c1c22';
    c.beginPath(); c.arc(21, 0, 1.8, 0, 7); c.fill();                     // eye
    c.fillStyle = u.color;
    c.fillRect(-9, 3, 17, 9);                                             // saddle blanket
  }
  const baseY = mounted ? -2 : 0;
  // Legs & boots.
  if (!mounted) {
    c.fillStyle = '#4a3a28';
    c.fillRect(-8, 12, 6, 11); c.fillRect(2, 12, 6, 11);
    c.fillStyle = '#2e2114';
    c.fillRect(-9, 21, 8, 4); c.fillRect(1, 21, 8, 4);
  }
  // Tunic body.
  c.fillStyle = u.color;
  c.beginPath();
  c.moveTo(-11, baseY + 14); c.lineTo(-9, baseY - 8); c.quadraticCurveTo(0, baseY - 13, 9, baseY - 8);
  c.lineTo(11, baseY + 14); c.closePath(); c.fill();
  c.fillStyle = u.trim;
  c.fillRect(-10, baseY + 6, 20, 4);                                      // belt / sash
  c.beginPath(); c.moveTo(-9, baseY - 8); c.lineTo(0, baseY - 1); c.lineTo(9, baseY - 8); c.lineTo(6, baseY - 11); c.lineTo(-6, baseY - 11); c.closePath(); c.fill();
  // Arms.
  c.strokeStyle = u.color; c.lineWidth = 6; c.lineCap = 'round';
  c.beginPath(); c.moveTo(-9, baseY - 5); c.lineTo(-15, baseY + 5); c.stroke();
  c.beginPath(); c.moveTo(9, baseY - 5); c.lineTo(15, baseY + 2); c.stroke();
  // Weapon by class (in the front hand).
  c.save(); c.translate(15, baseY + 2);
  if (u.cls === 'knight' || u.cls === 'captain') {
    c.strokeStyle = '#dfe6ee'; c.lineWidth = 4;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(11, -17); c.stroke();
    c.strokeStyle = '#8a6a20'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(-4, -3); c.lineTo(4, 3); c.stroke();
  } else if (u.cls === 'brute') {
    c.strokeStyle = '#6b4420'; c.lineWidth = 4;
    c.beginPath(); c.moveTo(0, 4); c.lineTo(8, -12); c.stroke();
    c.fillStyle = '#8a929c'; c.fillRect(3, -19, 13, 10);
  } else if (u.cls === 'archer' || u.cls === 'skirmisher') {
    c.strokeStyle = '#7a5226'; c.lineWidth = 3.4;
    c.beginPath(); c.arc(3, -6, 14, -1.25, 1.25); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 1.4;
    const ex = 3 + Math.cos(1.25) * 14, ey = -6 + Math.sin(1.25) * 14;
    c.beginPath(); c.moveTo(ex, -6 - Math.sin(1.25) * 14); c.lineTo(ex, ey); c.stroke();
  } else if (u.cls === 'mage' || u.cls === 'hexer') {
    c.strokeStyle = '#6b4420'; c.lineWidth = 3.6;
    c.beginPath(); c.moveTo(0, 8); c.lineTo(5, -18); c.stroke();
    c.fillStyle = u.cls === 'mage' ? '#ff9a3c' : '#b48ae0';
    c.beginPath(); c.arc(5.5, -21, 5.5, 0, 7); c.fill();
    c.fillStyle = 'rgba(255,255,255,.8)';
    c.beginPath(); c.arc(3.8, -23, 2, 0, 7); c.fill();
  } else if (u.cls === 'cleric' || u.cls === 'shaman') {
    c.strokeStyle = '#8a6a20'; c.lineWidth = 3.6;
    c.beginPath(); c.moveTo(0, 6); c.lineTo(7, -13); c.stroke();
    c.fillStyle = '#ffd23e';
    c.fillRect(4.5, -20, 5, 13); c.fillRect(0.5, -16, 13, 5);
  } else { // lancer / wolf-rider spear
    c.strokeStyle = '#7a5226'; c.lineWidth = 3.6;
    c.beginPath(); c.moveTo(-4, 8); c.lineTo(14, -18); c.stroke();
    c.fillStyle = '#dfe6ee';
    c.beginPath(); c.moveTo(14, -18); c.lineTo(20, -25); c.lineTo(17, -14); c.closePath(); c.fill();
    c.fillStyle = u.team === 'hero' ? '#2a7fd4' : '#b03a28';
    c.beginPath(); c.moveTo(12, -16); c.lineTo(2, -13); c.lineTo(11, -9); c.closePath(); c.fill();
  }
  c.restore();
  // Shield for the knight.
  if (u.cls === 'knight') {
    c.fillStyle = '#e8b23a';
    c.beginPath(); c.moveTo(-19, baseY - 6); c.lineTo(-8, baseY - 6); c.lineTo(-8, baseY + 6);
    c.quadraticCurveTo(-13.5, baseY + 13, -19, baseY + 6); c.closePath(); c.fill();
    c.fillStyle = '#fff3cf';
    c.beginPath(); c.arc(-13.5, baseY, 3.6, 0, 7); c.fill();
  }
  // Head.
  c.fillStyle = u.team === 'hero' ? '#ffd9b3' : '#d9b48a';
  c.beginPath(); c.arc(0, baseY - 19, 9.5, 0, 7); c.fill();
  // Hair / helmet / hood.
  if (u.cls === 'knight' || u.cls === 'captain' || u.cls === 'brute') {
    c.fillStyle = u.cls === 'knight' ? '#dfe6ee' : '#4a4a54';
    c.beginPath(); c.arc(0, baseY - 20, 10, Math.PI, 0); c.fill();
    c.fillRect(-10, baseY - 21, 20, 3.4);
    c.fillStyle = u.cls === 'knight' ? '#e8b23a' : '#b03a28';
    c.beginPath(); c.moveTo(-2, baseY - 30); c.quadraticCurveTo(4, baseY - 38, 11, baseY - 33);
    c.quadraticCurveTo(4, baseY - 31, 2, baseY - 29); c.closePath(); c.fill(); // plume
  } else if (u.cls === 'mage' || u.cls === 'hexer') {
    c.fillStyle = u.color;
    c.beginPath(); c.moveTo(-11, baseY - 16); c.lineTo(0, baseY - 38); c.lineTo(11, baseY - 16); c.closePath(); c.fill();
    c.fillRect(-13, baseY - 18, 26, 4);
    c.fillStyle = '#ffd23e';
    c.beginPath(); c.arc(0, baseY - 26, 2.4, 0, 7); c.fill();
  } else if (u.cls === 'cleric' || u.cls === 'shaman') {
    c.fillStyle = u.hair;
    c.beginPath(); c.arc(0, baseY - 21, 9.5, Math.PI * 1.05, Math.PI * 1.95); c.fill();
    c.fillStyle = '#ffd23e';
    c.beginPath(); c.arc(0, baseY - 30, 6.5, 0, 7); c.strokeStyle = '#ffd23e'; c.lineWidth = 2.4; c.stroke();
  } else {
    c.fillStyle = u.hair;
    c.beginPath(); c.arc(0, baseY - 21, 9.5, Math.PI * 0.95, Math.PI * 2.05); c.fill();
    c.fillRect(-9.5, baseY - 22, 4, 9); // side hair
    if (u.cls === 'archer' || u.cls === 'skirmisher') {
      c.strokeStyle = '#3f9e4d'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(-9, baseY - 24); c.quadraticCurveTo(0, baseY - 29, 9, baseY - 24); c.stroke();
    }
  }
  // Eyes.
  c.fillStyle = '#2c2416';
  c.beginPath(); c.arc(3.4, baseY - 18.5, 1.5, 0, 7); c.fill();
  c.beginPath(); c.arc(-3.4, baseY - 18.5, 1.5, 0, 7); c.fill();
  if (u.flash > 0) {
    c.globalAlpha = u.flash * 0.55;
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(0, baseY - 6, 21, 0, 7); c.fill();
    c.globalAlpha = 1;
  }
  c.restore();
}

function drawUnits(now) {
  // Fallen markers.
  for (const u of S.units) {
    if (u.alive) continue;
    const cx = u.x * TILE + 33, cy = u.y * TILE + 40;
    ctx.fillStyle = 'rgba(90,80,60,.55)';
    ctx.beginPath(); ctx.ellipse(cx, cy, 16, 6, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = u.team === 'hero' ? '#c9a44a' : '#7c241a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 22); ctx.stroke();
    ctx.fillStyle = u.team === 'hero' ? '#f2b63c' : '#3a3a44';
    ctx.beginPath(); ctx.moveTo(cx, cy - 22); ctx.lineTo(cx + 13, cy - 18); ctx.lineTo(cx, cy - 14); ctx.closePath(); ctx.fill();
  }
  const sorted = S.units.filter((u) => u.alive).sort((a, b) => a.py - b.py);
  const act = active();
  for (const u of sorted) {
    // Team ring under the unit.
    ctx.strokeStyle = u.team === 'hero' ? 'rgba(42,127,212,.9)' : 'rgba(192,57,43,.9)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, 19, 7, 0, 0, 7); ctx.stroke();
    if (act && u.id === act.id && !S.over) {
      ctx.strokeStyle = `rgba(242,182,60,${0.75 + Math.sin(now / 240) * 0.25})`;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, 25, 9.5, 0, 0, 7); ctx.stroke();
      const bounce = Math.abs(Math.sin(now / 300)) * 5;
      ctx.fillStyle = '#f2b63c';
      ctx.strokeStyle = '#a96f10'; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(u.px - 8, u.py - 52 - bounce); ctx.lineTo(u.px + 8, u.py - 52 - bounce); ctx.lineTo(u.px, u.py - 41 - bounce);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    if (u.id === S.selectedId && (!act || u.id !== act.id)) {
      ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, 23, 8.5, 0, 0, 7); ctx.stroke();
    }
    drawUnit(ctx, u, u.px, u.py, 1, now);
    // HP bar + name plate.
    const w = 46, frac = Math.max(0, u.hp / u.maxHp);
    ctx.fillStyle = 'rgba(30,25,15,.72)';
    ctx.beginPath(); ctx.roundRect(u.px - w / 2 - 1.5, u.py - 40, w + 3, 9, 4); ctx.fill();
    ctx.fillStyle = frac > 0.5 ? '#57e389' : frac > 0.25 ? '#ffd23e' : '#ff5a3c';
    if (frac > 0) { ctx.beginPath(); ctx.roundRect(u.px - w / 2, u.py - 38.5, w * frac, 6, 3); ctx.fill(); }
    ctx.font = '900 9.5px Trebuchet MS'; ctx.textAlign = 'center';
    ctx.fillStyle = '#1c2b14';
    ctx.fillText(`${u.hp}`, u.px, u.py - 31.5);
    ctx.font = '800 10.5px Trebuchet MS';
    const label = (u.boss ? '♜ ' : '') + u.name;
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = u.team === 'hero' ? 'rgba(24,80,140,.82)' : 'rgba(124,36,26,.85)';
    ctx.beginPath(); ctx.roundRect(u.px - tw / 2, u.py + 27, tw, 14, 7); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, u.px, u.py + 37.5);
    if (u.cd > 0) {
      ctx.font = '900 10px Trebuchet MS'; ctx.fillStyle = '#6b4a08';
      ctx.fillText('✦' + u.cd, u.px + 24, u.py + 14);
    }
  }
}

function drawFx(now, dt) {
  // Projectiles.
  for (const p of [...S.projectiles]) {
    p.t += dt / 0.34;
    const t = Math.min(1, p.t);
    const x = p.x0 + (p.x1 - p.x0) * t;
    const y = p.y0 + (p.y1 - p.y0) * t - Math.sin(t * Math.PI) * (p.kind === 'volley' ? 90 : 34);
    if (p.kind === 'arrow' || p.kind === 'volley') {
      const n = p.kind === 'volley' ? 5 : 1;
      for (let i = 0; i < n; i++) {
        const ox = (i - (n - 1) / 2) * 13, oy = Math.abs(i - (n - 1) / 2) * 4;
        ctx.strokeStyle = '#5d3d1a'; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(x + ox - 7, y + oy - 9); ctx.lineTo(x + ox + 5, y + oy + 6); ctx.stroke();
        ctx.fillStyle = '#dfe6ee';
        ctx.beginPath(); ctx.arc(x + ox + 6, y + oy + 7, 2.6, 0, 7); ctx.fill();
      }
    } else if (p.kind === 'fire') {
      const grad = ctx.createRadialGradient(x, y, 1, x, y, 15);
      grad.addColorStop(0, '#fff3b0'); grad.addColorStop(0.5, '#ff9a3c'); grad.addColorStop(1, 'rgba(224,90,16,0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(x, y, 15, 0, 7); ctx.fill();
      burst(Math.floor(x / TILE), Math.floor(y / TILE), '#ff9a3c', 1);
    } else { // sparkle heal
      ctx.fillStyle = '#a8f0b8';
      for (let i = 0; i < 4; i++) {
        const a = now / 160 + i * 1.57;
        ctx.beginPath(); ctx.arc(x + Math.cos(a) * 9, y + Math.sin(a) * 9, 3.2, 0, 7); ctx.fill();
      }
      ctx.fillStyle = '#1e9e4a'; ctx.font = '900 16px Trebuchet MS'; ctx.textAlign = 'center';
      ctx.fillText('✚', x, y + 5);
    }
    if (p.t >= 1) {
      S.projectiles.splice(S.projectiles.indexOf(p), 1);
      p.done();
    }
  }
  // Particles.
  for (const pt of [...S.particles]) {
    pt.t += dt;
    if (pt.t > pt.life) { S.particles.splice(S.particles.indexOf(pt), 1); continue; }
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 260 * dt;
    ctx.globalAlpha = 1 - pt.t / pt.life;
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
  }
  // Floating combat text.
  for (const f of [...S.floaters]) {
    f.t += dt;
    if (f.t > 1.25) { S.floaters.splice(S.floaters.indexOf(f), 1); continue; }
    const y = f.y - f.t * 34;
    ctx.globalAlpha = Math.min(1, (1.25 - f.t) * 2.4);
    ctx.font = `900 ${f.big ? 24 : 19}px Trebuchet MS`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(40,30,10,.85)';
    ctx.strokeText(f.text, f.x, y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, y);
    ctx.globalAlpha = 1;
  }
}

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  ctx.save();
  if (S.shake > 0.2) {
    ctx.translate((rng() - 0.5) * S.shake, (rng() - 0.5) * S.shake);
    S.shake *= Math.pow(0.001, dt); // fast decay
  } else S.shake = 0;
  drawTerrain(now);
  drawHighlights(now);
  drawUnits(now);
  drawFx(now, dt);
  ctx.restore();
  for (const u of S.units) if (u.flash > 0) u.flash = Math.max(0, u.flash - dt * 3.2);
  requestAnimationFrame(frame);
}

// ---------- DOM / HUD ----------
function update() {
  const m = mission();
  $('mission-name').textContent = m.name;
  $('st-round').textContent = S.round;
  const heroes = S.units.filter((u) => u.team === 'hero' && u.alive).length;
  const enemies = S.units.filter((u) => u.team === 'enemy' && u.alive).length;
  $('st-heroes').textContent = `${heroes} standing`;
  $('st-enemies').textContent = `${enemies} left`;
  $('st-objective').textContent = m.objective;
  $('st-stars').textContent = S.stars.reduce((a, b) => a + b, 0) + '/9 ★';
  document.querySelectorAll('.mission-btn[data-mission]').forEach((b) => {
    b.classList.toggle('current', Number(b.dataset.mission) === S.missionIdx);
  });

  // Initiative strip.
  const act = active();
  let nextSeen = false;
  $('init-track').innerHTML = S.queue.map((id, i) => {
    const u = byId(id);
    const c = CLASSES[u.cls];
    let cls = 'init-chip' + (u.team === 'enemy' ? ' enemy' : '');
    if (!u.alive) cls += ' dead';
    else if (act && u.id === act.id && !S.over) cls += ' active';
    else if (u.acted || i < S.qIndex) cls += ' done';
    let tag = '';
    if (u.alive && act && u.id !== act.id && i > S.qIndex && !nextSeen && !S.over) { tag = '<span class="next-tag">NEXT</span>'; nextSeen = true; }
    const arrow = i < S.queue.length - 1 ? '<span class="init-arrow">›</span>' : '';
    return `<span class="${cls}">${tag}<span class="dot" style="background:${u.color}">${c.icon}</span>${u.name} <small>${u.hp}♥</small></span>${arrow}`;
  }).join('');

  const banner = $('phase-banner');
  if (S.over === 'victory') { banner.textContent = '🏆 Victory!'; banner.className = ''; }
  else if (S.over === 'defeat') { banner.textContent = '☠ Defeat'; banner.className = 'enemy'; }
  else if (act && act.team === 'hero') {
    banner.textContent = `⚑ ${act.name}'s turn — ${S.mode === 'move' ? 'move, then act' : S.mode === 'act' ? 'attack / ability / wait' : 'pick a target'}`;
    banner.className = '';
  } else if (act) { banner.textContent = `⚔ ${act.name} (raider) acts…`; banner.className = 'enemy'; }
  banner.id = 'phase-banner';

  // Unit card (inspected unit, else active).
  const u = byId(S.selectedId) || act;
  if (u) {
    const c = CLASSES[u.cls];
    const t = terrainAt(u.x, u.y);
    const frac = Math.max(0, u.hp / u.maxHp);
    $('unit-card').innerHTML = `
      <div class="unit-head">
        <canvas id="portrait" width="124" height="124"></canvas>
        <div><h2>${u.boss ? '♜ ' : ''}${u.name}</h2><div class="cls">${c.icon} ${c.title} · Lv ${u.lv} · ${c.weapon}</div>
        <div class="cls">on ${t.name}${t.def ? ` (+${t.def} DEF)` : ''}${t.heal ? ` · +${t.heal} HP/turn` : ''}</div></div>
        <span class="team-tag${u.team === 'enemy' ? ' enemy' : ''}">${u.team === 'hero' ? 'SUNBANNER' : 'RAIDER'}</span>
      </div>
      <div class="hpbar${frac <= 0.3 ? ' low' : ''}"><i style="width:${frac * 100}%"></i><span>HP ${u.hp} / ${u.maxHp}</span></div>
      <div class="stat-grid">
        <div><label>ATK</label><b>${u.atk}</b></div>
        <div><label>DEF</label><b>${u.def}</b></div>
        <div><label>MOVE</label><b>${u.move}</b></div>
        <div><label>RANGE</label><b>${rangeOf(u).join('–')}</b></div>
        <div><label>SPEED</label><b>${u.spd}</b></div>
        <div><label>ABILITY</label><b>${u.cd ? '✦' + u.cd : 'ready'}</b></div>
      </div>
      <p class="unit-blurb"><b>${c.ability}:</b> ${c.abilityText} ${c.blurb}</p>`;
    const pc = $('portrait').getContext('2d');
    const grad = pc.createLinearGradient(0, 0, 0, 124);
    grad.addColorStop(0, '#cdeffd'); grad.addColorStop(0.65, '#b9e39a'); grad.addColorStop(1, '#8fce6a');
    pc.fillStyle = grad; pc.fillRect(0, 0, 124, 124);
    pc.fillStyle = 'rgba(255,255,255,.85)';
    pc.beginPath(); pc.arc(100, 22, 11, 0, 7); pc.fill();
    const wasActed = u.acted; u.acted = false;
    drawUnit(pc, u, 62, 78, 1.55, 0);
    u.acted = wasActed;
  }

  // Forecast for hovered target.
  const fc = $('forecast');
  let fcHtml = '';
  if (act && act.team === 'hero' && S.phase === 'hero' && S.hover && !S.over) {
    const hov = unitAt(S.hover.x, S.hover.y);
    if (S.mode === 'target-ability' && (act.cls === 'mage' || act.cls === 'archer')) {
      const cells = act.cls === 'archer'
        ? opponents(act).filter((v) => Math.abs(v.x - S.hover.x) <= 1 && Math.abs(v.y - S.hover.y) <= 1)
        : opponents(act).filter((v) => Math.abs(v.x - S.hover.x) + Math.abs(v.y - S.hover.y) <= 1);
      fcHtml = `<b>${CLASSES[act.cls].ability}</b> on the ${terrainAt(S.hover.x, S.hover.y).name.toLowerCase()}: ` +
        (cells.length ? `hits <b>${cells.map((v) => v.name).join(', ')}</b>. Click to unleash!` : 'no raiders in the blast — pick a redder spot.');
    } else if (hov && hov.team === 'enemy' && inRange(act, hov.x, hov.y)) {
      const f = forecast(act, hov, act.cls === 'rider' && S.mode === 'target-ability' ? Math.min(6, S.movedTiles) : 0);
      const counter = hov.alive && inRange(hov, act.x, act.y) && !f.kills
        ? ` Counter: ~${Math.max(1, Math.round(forecast(hov, act).base * 0.7))} dmg back.` : ' No counterattack.';
      fcHtml = `<b>${act.name} → ${hov.name}</b>: ${f.lo}–${f.hi} dmg · ${f.hit}% hit · ${f.crit}% crit${f.kills ? ' · <b>LETHAL!</b>' : ''}.${counter}`;
    } else if (hov && hov.team === 'hero' && isHealer(act) && hov.hp < hov.maxHp && dist(act, hov) <= 2) {
      fc.classList.add('heal');
      fcHtml = `<b>${act.name} ✚ ${hov.name}</b>: mend <b>${Math.min(12, hov.maxHp - hov.hp)} HP</b> (${hov.hp} → ${Math.min(hov.maxHp, hov.hp + 12)}). Click to heal.`;
    } else if (hov && hov.team === 'enemy') {
      const t = terrainAt(hov.x, hov.y);
      fcHtml = `<b>${hov.name}</b> (${CLASSES[hov.cls].title}) on ${t.name} — move ${hov.move}, range ${rangeOf(hov).join('–')}. Purple wash = where they can strike.`;
    } else {
      const t = terrainAt(S.hover.x, S.hover.y);
      fcHtml = `<b>${t.name}</b> — ${t.blurb}`;
    }
  }
  if (fcHtml) { fc.innerHTML = fcHtml; fc.classList.remove('hidden'); if (!fcHtml.includes('✚')) fc.classList.remove('heal'); }
  else fc.classList.add('hidden');

  // Action buttons.
  const mine = act && act.team === 'hero' && S.phase === 'hero' && !S.over;
  const btnA = $('btn-attack'), btnAb = $('btn-ability');
  if (act) {
    btnA.innerHTML = isHealer(act) ? '✚ Heal / Attack <kbd>1</kbd>' : '⚔ Attack <kbd>1</kbd>';
    btnAb.innerHTML = `✦ ${CLASSES[act.cls].ability}${act.cd ? ` (cd ${act.cd})` : ''} <kbd>2</kbd>`;
  }
  btnA.disabled = !mine || (attackTargets(act || { team: 'hero', range: [1, 1], x: -9, y: -9 }).length === 0 && !(act && isHealer(act) && healTargets(act).length));
  btnAb.disabled = !mine || !act || act.cd > 0;
  btnA.classList.toggle('armed', S.mode === 'target-attack');
  btnAb.classList.toggle('armed', S.mode === 'target-ability');
  $('btn-undo').disabled = !mine || !S.movedFrom || S.mode === 'move';
  $('btn-wait').disabled = !mine;
  $('btn-wait').innerHTML = S.movedFrom ? '⏭ Wait — end turn <kbd>E</kbd>' : '⏭ Wait (skip move) <kbd>E</kbd>';

  // Log (latest at bottom, keep it short enough for the panel).
  $('log').innerHTML = S.log.slice(-5).map((l) => `<div class="${l.cls}">${l.html}</div>`).join('');
  $('status').textContent = banner.textContent;
}

// ---------- overlays ----------
function showOverlay(html) {
  const ov = $('overlay');
  ov.innerHTML = `<div class="overlay-card">${html}</div>`;
  ov.classList.remove('hidden');
}
function hideOverlay() { $('overlay').classList.add('hidden'); S.helpOpen = false; }

function showEndOverlay(won, stars, standing) {
  const m = mission();
  const last = S.missionIdx === MISSIONS.length - 1;
  if (won) {
    showOverlay(`
      <h2>🏆 ${last ? 'The Vale is Free!' : 'Victory!'}</h2>
      <div class="stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>
      <p><b>${m.short}</b> cleared in <b>${S.round} rounds</b> (par ${m.par}) with <b>${standing}/5 heroes</b> standing
      and ${S.kills} raiders down.</p>
      <p>${last ? 'Captain Vex\'s black banner comes down, and the Sunbanner rises over Fort Emberfall. Campaign complete — replay any mission for three stars!'
        : 'The heroes level up (+4 HP, +1 ATK) and march on…'}</p>
      <button class="big-btn" id="ov-next">${last ? '↻ Play the campaign again' : `▶ ${MISSIONS[S.missionIdx + 1].name}`}</button>`);
    $('ov-next').onclick = () => {
      if (last) loadMission(0, { heroLv: 1 });
      else {
        S.heroLevels = S.heroLevels.map((l) => l + 1);
        loadMission(S.missionIdx + 1);
        sfx.levelup();
        log(`⬆ The Sunbanner heroes reach <b>level ${S.heroLevels[0]}</b>!`, 'good');
        update();
      }
    };
  } else {
    showOverlay(`
      <h2>☠ The Banner Falls</h2>
      <p>The raiders hold <b>${m.short}</b> after ${S.round} rounds. Tips: hold pinewood and
      forts for DEF, put Tomas on a hill for +1 range, drop their healer first,
      and never end a turn inside a wolf-rider's charge.</p>
      <button class="big-btn" id="ov-retry">↻ Retry ${m.short}</button>`);
    $('ov-retry').onclick = () => loadMission(S.missionIdx, { heroLv: 1 + S.missionIdx });
  }
}

function showHelp() {
  S.helpOpen = true;
  const roster = HEROES.map((h) => {
    const c = CLASSES[h.cls];
    return `<div class="roster-row"><span class="dot" style="background:${h.color}">${c.icon}</span>
      <div><b>${h.name} — ${c.title}</b> <span>HP ${c.hp} · ATK ${c.atk} · DEF ${c.def} · MOVE ${c.move} · RNG ${c.range.join('–')} · SPD ${c.spd}</span>
      <span><b>${c.ability}:</b> ${c.abilityText}</span></div></div>`;
  }).join('');
  showOverlay(`
    <h2>⚑ How to play</h2>
    <div class="help-grid">
      <div><h3>The battle</h3><ul>
        <li>Units act <b>one at a time in initiative order</b> (speed, top strip). Gold ring = acting now.</li>
        <li>Click a <b>blue tile</b> to move, then click a <b>red-ringed raider</b> to attack — or attack first and skip the move.</li>
        <li>Hover anything for a <b>forecast</b>: damage, hit %, crit, counterattack, terrain.</li>
        <li>Defenders <b>counterattack</b> if you are in their range. Archers can't shoot adjacent foes.</li>
        <li><b>Pinewood</b> +2 DEF &amp; −15% to be hit · <b>hill</b> +1 bow/spell range · <b>fort &amp; village</b> heal 4 HP/turn · river needs the bridge.</li>
        <li>Abilities recharge in <b>3 rounds</b>. Click a raider to see their <b>threat zone</b> (purple).</li>
        <li>Win by defeating every raider. Fewer rounds + all heroes standing = <b>3 stars</b>.</li>
        <li>Keys: arrows/WASD cursor, Enter confirm, 1 attack, 2 ability, U undo move, E wait, Tab inspect hero, M mute.</li>
      </ul></div>
      <div><h3>The Sunbanner roster</h3>${roster}</div>
    </div>
    <button class="big-btn" id="ov-close">▶ Back to battle</button>`);
  $('ov-close').onclick = hideOverlay;
}

// ---------- input ----------
function tileFromEvent(e) {
  const r = canvas.getBoundingClientRect();
  const x = Math.floor((e.clientX - r.left) / (r.width / COLS));
  const y = Math.floor((e.clientY - r.top) / (r.height / ROWS));
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
  return { x, y };
}

function clickTile(x, y) {
  if (S.helpOpen || S.over) return;
  const u = active();
  const clicked = unitAt(x, y);
  if (!u || u.team !== 'hero' || S.phase !== 'hero') {
    if (clicked) { S.selectedId = clicked.id; sfx.select(); update(); }
    return;
  }
  // Ability targeting first.
  if (S.mode === 'target-ability') {
    const cls = u.cls;
    if (cls === 'rider') {
      if (clicked && clicked.team === 'enemy' && dist(u, clicked) === 1) { heroAbility(x, y); return; }
    } else if (cls === 'archer') {
      const d = dist(u, { x, y });
      if (d >= 2 && d <= rangeOf(u)[1]) { heroAbility(x, y); return; }
    } else if (cls === 'mage') {
      const d = dist(u, { x, y });
      if (d >= 1 && d <= 2) { heroAbility(x, y); return; }
    }
    sfx.denied();
    log('✦ That tile is out of ability range — Esc to cancel.');
    update();
    return;
  }
  // Attack / heal a clicked unit.
  if (clicked && clicked.team === 'enemy' && inRange(u, x, y)) {
    heroAttack(clicked);
    return;
  }
  if (clicked && clicked.team === 'hero' && isHealer(u) && clicked.hp < clicked.maxHp && dist(u, clicked) <= 2 && (clicked !== u || S.mode === 'act')) {
    heroHeal(clicked);
    return;
  }
  // Move.
  if (S.mode === 'move') {
    if (x === u.x && y === u.y) { S.mode = 'act'; S.movedFrom = { x: u.x, y: u.y }; S.movedTiles = 0; log(`${u.name} holds position. Attack, ability, or wait.`); update(); return; }
    if (heroMoveTo(x, y)) return;
  }
  // Otherwise inspect.
  if (clicked) { S.selectedId = clicked.id; sfx.select(); update(); return; }
  if (S.mode === 'act' || S.mode === 'target-attack') {
    log('Pick a red-ringed raider to attack, an ability, or Wait (E).');
    update();
  }
}

canvas.addEventListener('mousemove', (e) => {
  const t = tileFromEvent(e);
  if (!t) return;
  if (!S.hover || S.hover.x !== t.x || S.hover.y !== t.y) {
    S.hover = t; S.cursor = t;
    update();
  }
});
canvas.addEventListener('mouseleave', () => { S.hover = null; update(); });
canvas.addEventListener('click', (e) => {
  const t = tileFromEvent(e);
  if (t) { S.cursor = t; clickTile(t.x, t.y); }
});
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (S.mode === 'target-attack' || S.mode === 'target-ability') { S.mode = S.movedFrom ? 'act' : 'move'; update(); }
});

$('btn-attack').onclick = () => {
  const u = active();
  if (!u || u.team !== 'hero' || S.phase !== 'hero') return;
  if (attackTargets(u).length || (isHealer(u) && healTargets(u).length)) {
    S.mode = 'target-attack'; sfx.select();
    log(isHealer(u) ? '✚ Click a red-ringed raider to attack, or a green-ringed ally to heal.' : '⚔ Click a red-ringed raider to attack.');
  } else { sfx.denied(); log('⚔ No raider in range — move closer first.'); }
  update();
};
$('btn-ability').onclick = () => {
  const u = active();
  if (!u || u.team !== 'hero' || S.phase !== 'hero' || u.cd > 0) return;
  const c = CLASSES[u.cls];
  if (u.cls === 'knight') {
    if (opponents(u).some((v) => dist(u, v) === 1)) heroAbility(u.x, u.y);
    else { sfx.denied(); log('⚔ Cleave needs an adjacent raider.'); update(); }
  } else if (u.cls === 'cleric') {
    if (allies(u).some((v) => dist(u, v) <= 2 && v.hp < v.maxHp)) heroAbility(u.x, u.y);
    else { sfx.denied(); log('✚ Radiance: nobody nearby is hurt.'); update(); }
  } else {
    S.mode = 'target-ability'; sfx.select();
    log(`✦ <b>${c.ability}</b>: ${c.abilityText} Click a highlighted tile.`);
    update();
  }
};
$('btn-undo').onclick = () => {
  const u = active();
  if (!u || !S.movedFrom || S.phase !== 'hero') return;
  u.x = S.movedFrom.x; u.y = S.movedFrom.y;
  u.px = u.x * TILE + 33; u.py = u.y * TILE + 33;
  S.movedFrom = null; S.movedTiles = 0; S.mode = 'move';
  sfx.select();
  log(`↩ ${u.name} steps back. Choose another move.`);
  update();
};
$('btn-wait').onclick = () => {
  const u = active();
  if (!u || u.team !== 'hero' || S.phase !== 'hero') return;
  log(`⏭ ${u.name} waits${terrainAt(u.x, u.y).def ? ` in the ${terrainAt(u.x, u.y).name.toLowerCase()} (+${terrainAt(u.x, u.y).def} DEF)` : ''}.`);
  finishAction();
};
document.querySelectorAll('.mission-btn[data-mission]').forEach((b) => {
  b.onclick = () => { sfx.select(); loadMission(Number(b.dataset.mission), { heroLv: 1 + Number(b.dataset.mission) }); };
});
$('btn-restart').onclick = () => { sfx.select(); loadMission(S.missionIdx, { heroLv: 1 + S.missionIdx }); };
$('help-btn').onclick = () => { sfx.select(); showHelp(); };
$('mute-btn').onclick = () => {
  setMuted(!isMuted());
  $('mute-btn').textContent = isMuted() ? '♪ Muted' : '♪ Sound';
};

document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'h') { S.helpOpen ? hideOverlay() : showHelp(); return; }
  if (k === 'm') { $('mute-btn').click(); return; }
  if (k === 'escape') {
    if (S.helpOpen) hideOverlay();
    else if (S.mode === 'target-attack' || S.mode === 'target-ability') { S.mode = S.movedFrom ? 'act' : 'move'; update(); }
    return;
  }
  if (S.helpOpen || S.over) return;
  const moves = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
  if (moves[k]) {
    e.preventDefault();
    S.cursor = {
      x: Math.max(0, Math.min(COLS - 1, S.cursor.x + moves[k][0])),
      y: Math.max(0, Math.min(ROWS - 1, S.cursor.y + moves[k][1])),
    };
    S.hover = S.cursor;
    update();
  } else if (k === 'enter' || k === ' ') {
    e.preventDefault();
    clickTile(S.cursor.x, S.cursor.y);
  } else if (k === '1') $('btn-attack').click();
  else if (k === '2') $('btn-ability').click();
  else if (k === 'u') $('btn-undo').click();
  else if (k === 'e') $('btn-wait').click();
  else if (k === 'tab') {
    e.preventDefault();
    const heroes = S.units.filter((u) => u.team === 'hero' && u.alive);
    const i = heroes.findIndex((u) => u.id === S.selectedId);
    const next = heroes[(i + 1) % heroes.length];
    S.selectedId = next.id; S.cursor = { x: next.x, y: next.y }; S.hover = S.cursor;
    sfx.select(); update();
  }
});

// ---------- screenshot presets (?shot=…) ----------
// Each preset stages a real mid-game state through the same state the
// player sees, so the screenshots are honest renders of the game.
function place(id, x, y, hp) {
  const u = byId(id);
  u.x = x; u.y = y; u.px = x * TILE + 33; u.py = y * TILE + 33;
  if (hp !== undefined) u.hp = hp;
  return u;
}
function setActive(id, round, logLines) {
  S.round = round;
  buildQueue();
  const i = S.queue.indexOf(id);
  S.qIndex = i;
  S.queue.slice(0, i).forEach((qid) => { byId(qid).acted = true; });
  const u = active();
  S.selectedId = u.id; S.phase = 'hero'; S.mode = 'move';
  S.movedFrom = null; S.movedTiles = 0;
  S.log = logLines.map(([html, cls]) => ({ html, cls: cls || '' }));
  log(`⚑ <b>${u.name}</b> (${CLASSES[u.cls].title}) to move — ${u.move} tiles, range ${rangeOf(u).join('–')}.`);
}

function stageShot(name) {
  if (name === 'battle') {
    loadMission(0);
    place('mira', 6, 4, 26);          // holding the bridge
    place('tomas', 5, 3, 22);         // archer, about to shoot
    place('sella', 4, 6, 14);
    place('bram', 4, 4, 24);
    place('pio', 5, 5, 21);
    place('gruk', 8, 4, 20);
    place('udo', 8, 3, 27);
    place('nix', 10, 2, 21);
    place('varga', 10, 6, 19);
    place('skarn', 9, 7, 26);
    place('pell', 11, 4, 21);
    setActive('tomas', 3, [
      ['⚑ <b>Mission 1 · Meadow Crossing</b> — defeat every raider!', 'sys'],
      ['♞ <b>Pio</b> charges Skarn (+4 from 4 tiles ridden) for 9 — Skarn at 17/26 HP.', 'good'],
      ['♞ Skarn hits Pio for 7 — Pio at 21/28 HP.', 'bad'],
      ['⚔ <b>Mira</b> holds the bridge and cleaves Gruk for 6 — Gruk at 20/34 HP.', 'good'],
      ['✦ Varga fireballs Sella for 6 — Sella at 14/20 HP. Bram, mend her!', 'bad'],
    ]);
    byId('skarn').hp = 17;
    byId('mira').cd = 2;
    S.hover = { x: 8, y: 3 }; S.cursor = { x: 8, y: 3 }; // forecast on Udo
    update();
  } else if (name === 'fort') {
    S.heroLevels = HEROES.map(() => 3);
    loadMission(2);
    place('mira', 7, 4, 30);
    place('tomas', 4, 3, 24);
    place('sella', 8, 3, 22);
    place('bram', 5, 5, 28);
    place('pio', 6, 6, 26);
    place('captain-vex', 9, 4, 31);
    place('thokk', 8, 4, 28);
    place('morga', 10, 3, 27);
    place('yara', 9, 1, 25);
    place('ozma', 10, 6, 23);
    place('fen', 8, 7, 30);
    place('sable', 11, 5, 25);
    place('rurik', 9, 7, 34);
    setActive('sella', 5, [
      ['⚑ <b>Mission 3 · Fort Emberfall</b> — defeat Captain Vex!', 'sys'],
      ['♜ <b>Captain Vex</b> plants the black banner: “Come and take it, little sun.”', 'bad'],
      ['➶ <b>Tomas</b> volleys the gate — Thokk and Vex take 5 each.', 'good'],
      ['⚒ Thokk mauls Mira for 8 — Mira at 30/42 HP, holding the gate.', 'bad'],
      ['✚ Morga mends Captain Vex for 10 HP. Drop the shaman first!', 'bad'],
    ]);
    S.mode = 'target-ability';
    S.hover = { x: 9, y: 4 }; S.cursor = { x: 9, y: 4 }; // fireball on the captain
    log('✦ <b>Fireball</b>: blast a tile at range 1–2; neighbours take 50% splash. Click a highlighted tile.');
    update();
  } else if (name === 'victory') {
    S.heroLevels = HEROES.map(() => 2);
    loadMission(1);
    place('mira', 8, 4, 31); place('tomas', 7, 2, 22); place('sella', 6, 5, 19);
    place('bram', 7, 5, 26); place('pio', 9, 4, 24);
    // Raiders down where they fell.
    const fallen = [['thokk', 9, 3], ['morga', 10, 4], ['yara', 9, 1], ['fen', 8, 6], ['ozma', 10, 7], ['rurik', 9, 5], ['sable', 11, 3]];
    for (const [id, x, y] of fallen) { const u = place(id, x, y, 0); u.alive = false; }
    S.round = 7; S.kills = 7;
    S.log = [
      { html: '⚑ <b>Mission 2 · Pinewood Ambush</b> — flush them out!', cls: 'sys' },
      { html: '✦ <b>Sella</b> fireballs Morga for 11 — <b>Morga is down!</b>', cls: 'good' },
      { html: '♞ <b>Pio</b> charges Rurik (+5) for 12 — <b>Rurik is down!</b>', cls: 'good' },
      { html: '🏆 <b>Victory in 7 rounds!</b> ★★★', cls: 'good' },
    ];
    S.stars = [3, 3, 0];
    S.over = 'victory'; S.phase = 'over';
    buildQueue();
    showEndOverlay(true, 3, 5);
    update();
  } else if (name === 'help') {
    S.heroLevels = HEROES.map(() => 2);
    loadMission(1);
    place('mira', 4, 4, 34); place('tomas', 3, 3, 26); place('sella', 2, 6, 21);
    place('bram', 3, 5, 28); place('pio', 5, 4, 30);
    setActive('pio', 2, [
      ['⚑ <b>Mission 2 · Pinewood Ambush</b> — raiders hide in the pines!', 'sys'],
      ['➶ Yara shoots from pinewood — Mira takes 4 (cover soaked the rest).', 'bad'],
      ['✚ <b>Bram</b> mends Mira for 12 HP (34/38).', 'good'],
    ]);
    showHelp();
    update();
  }
}

// ---------- boot ----------
const shot = params.get('shot');
if (params.get('bot')) {
  loadMission(0);
  runBot(Number(params.get('bot')) || 1);
  // Show the final board state behind the bot result.
  update();
} else if (shot) {
  stageShot(shot);
} else {
  loadMission(0);
}
requestAnimationFrame(frame);
