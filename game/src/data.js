// Sunbanner Vale — data: terrain, unit classes, heroes, and the three missions.
// Everything here is original: names, maps, numbers and flavour.

// Terrain: move = movement points to enter (99 = impassable), def = damage
// soaked while standing there, eva = hit-chance penalty for attackers,
// heal = HP restored at the start of the unit's turn.
export const TERRAIN = {
  '.': { name: 'Meadow', move: 1, def: 0, eva: 0, heal: 0, blurb: 'Open grass. No cover.' },
  R: { name: 'Road', move: 1, def: 0, eva: 0, heal: 0, blurb: 'A packed dirt road.' },
  F: { name: 'Pinewood', move: 2, def: 2, eva: 15, heal: 0, blurb: '+2 DEF, attackers −15% hit. Costs 2 to enter.' },
  H: { name: 'Hill', move: 2, def: 1, eva: 10, heal: 0, blurb: '+1 DEF, −10% to be hit, +1 range for bows & spells. Costs 2.' },
  '~': { name: 'River', move: 99, def: 0, eva: 0, heal: 0, blurb: 'Too deep to cross. Find a bridge.' },
  '=': { name: 'Bridge', move: 1, def: 0, eva: 0, heal: 0, blurb: 'Planks over the river. No cover — cross fast.' },
  T: { name: 'Fort', move: 1, def: 3, eva: 10, heal: 4, blurb: '+3 DEF, −10% to be hit, restores 4 HP each turn.' },
  V: { name: 'Village', move: 1, def: 2, eva: 0, heal: 4, blurb: '+2 DEF, restores 4 HP each turn.' },
  '#': { name: 'Castle wall', move: 99, def: 0, eva: 0, heal: 0, blurb: 'Solid stone. No way through.' },
};

// Unit classes. range is [min, max] in Manhattan tiles. spd decides the
// initiative order (higher acts earlier each round). ability is the class
// special, usable instead of a normal attack, on a 3-round cooldown.
export const CLASSES = {
  knight: {
    title: 'Knight', icon: '⚔', hp: 34, atk: 11, def: 6, move: 4, spd: 5, range: [1, 1],
    weapon: 'Sunsteel sword', ability: 'Cleave', abilityText: 'Hit every adjacent enemy for 70% damage.',
    blurb: 'A wall in bright armour. Holds bridges and doorways.',
  },
  archer: {
    title: 'Archer', icon: '➶', hp: 22, atk: 10, def: 3, move: 4, spd: 8, range: [2, 3],
    weapon: 'Yew longbow', ability: 'Volley', abilityText: 'Rain arrows on a 3×3 patch at range 2–3 (60% damage).',
    blurb: 'Deadly from a hill, fragile up close. Cannot shoot adjacent foes.',
  },
  mage: {
    title: 'Mage', icon: '✦', hp: 20, atk: 13, def: 2, move: 4, spd: 6, range: [1, 2],
    weapon: 'Ember staff', ability: 'Fireball', abilityText: 'Blast a tile at range 1–2; neighbours take 50% splash.',
    blurb: 'Spells ignore half of DEF. Melts armour, melts if cornered.',
  },
  cleric: {
    title: 'Cleric', icon: '✚', hp: 24, atk: 7, def: 4, move: 4, spd: 7, range: [1, 2],
    weapon: 'Dawn mace', ability: 'Radiance', abilityText: 'Heal every ally within 2 tiles for 10 HP.',
    blurb: 'Mends 12 HP at range 1–2, or bonks someone with the mace.',
  },
  rider: {
    title: 'Lancer', icon: '♞', hp: 28, atk: 10, def: 4, move: 6, spd: 9, range: [1, 1],
    weapon: 'Vale lance', ability: 'Charge', abilityText: 'Attack with +1 damage per tile moved this turn (max +6).',
    blurb: 'Fastest hooves in the vale. Charges flanks, rescues the fallen.',
  },
  brute: {
    title: 'Brute', icon: '⚒', hp: 34, atk: 11, def: 5, move: 3, spd: 4, range: [1, 1],
    weapon: 'Iron maul', ability: 'Cleave', abilityText: 'Hit every adjacent enemy for 70% damage.',
    blurb: 'Slow, huge, and very annoyed.',
  },
  skirmisher: {
    title: 'Skirmisher', icon: '➶', hp: 21, atk: 9, def: 3, move: 5, spd: 8, range: [2, 3],
    weapon: 'Short bow', ability: 'Volley', abilityText: 'Rain arrows on a 3×3 patch at range 2–3 (60% damage).',
    blurb: 'Raider archers who love pinewood cover.',
  },
  hexer: {
    title: 'Hexer', icon: '✦', hp: 19, atk: 12, def: 2, move: 4, spd: 6, range: [1, 2],
    weapon: 'Ash wand', ability: 'Fireball', abilityText: 'Blast a tile at range 1–2; neighbours take 50% splash.',
    blurb: 'Ash-magic that ignores half of DEF.',
  },
  shaman: {
    title: 'Shaman', icon: '✚', hp: 23, atk: 7, def: 3, move: 4, spd: 7, range: [1, 2],
    weapon: 'Bone rattle', ability: 'Radiance', abilityText: 'Heal every ally within 2 tiles for 10 HP.',
    blurb: 'Keeps the raiders standing. Drop them first.',
  },
  wolfrider: {
    title: 'Wolf-rider', icon: '♞', hp: 26, atk: 10, def: 3, move: 6, spd: 9, range: [1, 1],
    weapon: 'Jagged spear', ability: 'Charge', abilityText: 'Attack with +1 damage per tile moved this turn (max +6).',
    blurb: 'Very fast. Loves charging your back line.',
  },
  captain: {
    title: 'Raider Captain', icon: '♜', hp: 42, atk: 12, def: 7, move: 4, spd: 6, range: [1, 1],
    weapon: 'Black banner axe', ability: 'Cleave', abilityText: 'Hit every adjacent enemy for 70% damage.',
    blurb: 'Holds the fort gate. Bring the mage.',
  },
};

// The five heroes of the Sunbanner. Colours drive their canvas sprites.
export const HEROES = [
  { id: 'mira', name: 'Mira', cls: 'knight', color: '#e8b23a', trim: '#fff3cf', hair: '#7a3b12' },
  { id: 'tomas', name: 'Tomas', cls: 'archer', color: '#3f9e4d', trim: '#dff5d8', hair: '#2e1c0d' },
  { id: 'sella', name: 'Sella', cls: 'mage', color: '#7b4fd0', trim: '#eadfff', hair: '#f2e3ff' },
  { id: 'bram', name: 'Bram', cls: 'cleric', color: '#f4f1e6', trim: '#e8b23a', hair: '#8a8a8a' },
  { id: 'pio', name: 'Pio', cls: 'rider', color: '#2a7fd4', trim: '#d8efff', hair: '#1c1c22' },
];

const E = (name, cls, x, y, lv = 1, boss = false) => ({ name, cls, x, y, lv, boss });

// Three missions, 12×9 each. Heroes start on the left/west, raiders hold
// the east. par = rounds for a 3-star finish.
export const MISSIONS = [
  {
    id: 'crossing',
    name: 'Mission 1 · Meadow Crossing',
    short: 'Meadow Crossing',
    objective: 'Defeat every raider. The bridge is the only way over the river!',
    par: 9,
    map: [
      '....F..~.F..',
      '.V...F.~..H.',
      '...H...~....',
      '..F....~.F..',
      '.RRRRR==RRR.',
      '....F..~....',
      '.H.....~.F..',
      '....F..~..V.',
      '..F....~.H..',
    ],
    heroes: [[1, 4], [1, 2], [0, 6], [1, 6], [2, 4]],
    enemies: [
      E('Gruk', 'brute', 9, 4), E('Nix', 'skirmisher', 10, 2), E('Varga', 'hexer', 10, 6),
      E('Skarn', 'wolfrider', 9, 7), E('Udo', 'brute', 8, 3), E('Pell', 'skirmisher', 11, 4),
    ],
  },
  {
    id: 'pinewood',
    name: 'Mission 2 · Pinewood Ambush',
    short: 'Pinewood Ambush',
    objective: 'Raiders hide in the pines (+2 DEF, −15% to hit). Flush them out!',
    par: 11,
    map: [
      '.F.FF...FF..',
      '..FF..H.FF.V',
      'F...FF...F..',
      '.FF....FF.H.',
      '...RRRRRR...',
      '.H..FF....F.',
      '..FF...FF...',
      '.F...H..FF..',
      '....F....F..',
    ],
    heroes: [[0, 4], [1, 3], [0, 6], [1, 5], [2, 4]],
    enemies: [
      E('Morga', 'shaman', 10, 4, 1), E('Thokk', 'brute', 8, 3, 1), E('Yara', 'skirmisher', 9, 1, 1),
      E('Fen', 'wolfrider', 8, 6, 1), E('Ozma', 'hexer', 10, 7, 1), E('Rurik', 'brute', 9, 5, 1),
      E('Sable', 'skirmisher', 11, 3, 1),
    ],
  },
  {
    id: 'fort',
    name: 'Mission 3 · Fort Emberfall',
    short: 'Fort Emberfall',
    objective: 'Storm the fort and defeat Captain Vex under the black banner!',
    par: 12,
    map: [
      '....F.###T..',
      '.H....#T....',
      '...F..#..F..',
      '..V...=..H..',
      '.RRRRR=TTT..',
      '....F.#.....',
      '.F....#..F..',
      '...H..#T....',
      '......###...',
    ],
    heroes: [[1, 4], [1, 2], [0, 6], [1, 6], [2, 4]],
    enemies: [
      E('Captain Vex', 'captain', 9, 4, 2, true), E('Morga', 'shaman', 10, 3, 2),
      E('Thokk', 'brute', 8, 4, 2), E('Yara', 'skirmisher', 9, 1, 2), E('Ozma', 'hexer', 10, 6, 2),
      E('Fen', 'wolfrider', 8, 7, 2), E('Sable', 'skirmisher', 11, 5, 2), E('Rurik', 'brute', 9, 7, 2),
    ],
  },
];
