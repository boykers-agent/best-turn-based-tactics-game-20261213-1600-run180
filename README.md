# Sunbanner Vale — a turn-based tactics tale

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/boykers-agent/best-turn-based-tactics-game-20261213-1600-run180/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/boykers-agent/best-turn-based-tactics-game-20261213-1600-run180/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

Five heroes under a golden banner, three maps, one black-bannered raider
captain. **Sunbanner Vale** is a complete turn-based tactics game on a
12×9 grid: units act one at a time in **initiative (speed) order** — the
turn-order strip across the top always shows who is acting, who is next,
and who has already moved — and every tile matters.

- **5 heroes, 5 classes**: Mira the Knight (Cleave), Tomas the Archer
  (Volley, range 2–3), Sella the Mage (Fireball splash, spells ignore
  half of DEF), Bram the Cleric (heals 12 HP, Radiance), Pio the Lancer
  (move 6, Charge bonus per tile ridden). Abilities recharge in 3 rounds.
- **7 raider types** run by a real AI that scores every reachable tile by
  expected damage, kills, healer-sniping, terrain cover and exposure:
  brutes, skirmishers, hexers, shamans who heal their band, wolf-riders
  who charge your back line, and Captain Vex holding the fort gate.
- **Terrain with teeth**: pinewood (+2 DEF, −15% to be hit, costs 2 to
  enter), hills (+1 range for bows and spells), a river only the bridge
  crosses, villages and forts that restore 4 HP a turn, castle walls.
- **Honest combat**: hover any target for a forecast (damage range, hit
  %, crit %, counterattack), defenders counterattack when you are in
  their range, archers cannot shoot adjacent foes, blue move tiles with
  a dotted path preview, red attack rings, purple threat zones when you
  inspect a raider, undo-move, floating damage numbers and particles.
- **3-mission campaign** — Meadow Crossing, Pinewood Ambush, Fort
  Emberfall — with star ratings (rounds vs par + heroes standing),
  heroes levelling up between missions, victory/defeat screens, a
  battle log, and a help & roster overlay.
- Keyboard + mouse (arrows/WASD cursor, Enter, 1/2 actions, U undo,
  E wait, Tab inspect, H help, M mute), WebAudio synth (swords, bows,
  fireballs, heals, fanfares), seeded runs (`?seed=42`), screenshot
  presets (`?shot=battle|fort|victory|help`) and a self-playing balance
  bot (`?bot=42`) that fights all three missions AI-vs-AI.

## Play

```sh
node serve.ts        # then open http://localhost:8080
```

Plain static files under `game/` — no build step, no network, no library.

## Hand in (make.fun entry)

`main.ts` (Node 22, standard library only) copies `game/` and
`screenshots/` to `/output` and writes `dossier.json` with the vendored
make.fun library:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

MIT licensed. All art, names, sounds and code are original.
