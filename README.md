# NewAgeEmpire 🏢

A simple, kid-friendly (ages 10–15) modern-day real-time strategy game that runs in the browser.
Gather wood and oil, build a base, train riflemen, snipers and jeeps, roll out tanks, artillery
and rocket launchers, fly helicopters and fighter jets, sail destroyers and battleships, and knock
down the enemy headquarters, against bots or friends online.

It is a modern remake of [MiniEmpire](https://github.com/nekopapez/miniempire) and runs on the same engine.

- **3D** look (Three.js) with rolling hills and hill shading, a day that goes from morning to golden evening and blue dusk, rounded models (barrels, wheels, helmets, fuselages), one smooth painted ground with sandy beaches and shallows, a sky, distance haze, soft shadows, pine, leafy and birch-like trees, rocks and bushes, smoking and burning damaged buildings and vehicles; runs on Chromebooks and tablets (touch supported)
- **Big maps**: 128×128 tiles for 1 vs 1, 144×144 for 4 players, 168×168 for 6 players
- **Up to 6 players** online with 4-letter room codes: 1v1, 2v2, 3v3, or free-for-all with 3, 4 or 6 players; bots fill empty slots
- **Deterministic lockstep networking**: only commands travel over the network
- **Kid-safe**: no accounts, no personal info, no free-text chat (quick-chat buttons and emotes only), no ads or purchases
- **Upgrades** (armory, headquarters, war factory, naval yard, airfield), **vehicles** (demolition truck, anti-air truck, tank, mortar, artillery, rocket launcher), **ships** (landing craft, patrol boat, destroyer, torpedo boat, battleship), **aircraft** (scout helicopter, attack helicopter, fighter jet, bomber plane, stealth fighter) and **defenses** (guard tower, anti-air battery, machine-gun nest, missile battery, fortress wall)
- **Alliances** in free-for-all games: offer, accept, break at any time; allies share vision and can win together
- Tutorial, cosmetic hats unlocked with XP, replays, sound effects

## Units

| Where | Units |
|---|---|
| 🏢 Headquarters | 👷 Engineer |
| 🎖️ Barracks | 🪖 Rifleman (shoots 3 tiles, beats jeeps), 🎯 Sniper (shoots 8 tiles, beats riflemen), 🧨 Bazooka Soldier (beats tanks), 🩺 Medic (heals soldiers) |
| 🅿️ Motor Pool | 🚙 Jeep (beats snipers) |
| 🏭 War Factory | 🚚 Demolition Truck, 📡 Anti-Air Truck, 🛡️ Tank, 💥 Mortar Team, 🎇 Artillery, 🚀 Rocket Launcher |
| ⚓ Naval Yard | 🛥️ Landing Craft, 🚤 Patrol Boat, 🚢 Destroyer, 🌊 Torpedo Boat, 🐋 Submarine (only attacks ships), ⛴️ Battleship |
| 🛫 Airfield | 🛸 Recon Drone, 🚁 Scout Helicopter, 🚁 Attack Helicopter, ✈️ Fighter Jet, 🛩️ Bomber Plane, 🦇 Stealth Fighter |

### Real battles

- **Cover**: soldiers and engineers right next to a tree, a wall or a building take 40% less damage from gunfire (bombs from aircraft ignore cover).
- **Ammo**: riflemen, snipers, bazookas, jeeps, tanks, mortars, artillery, rocket launchers and anti-air trucks carry limited ammo. When it runs out they keep firing, but three times slower. The headquarters, supply depots and the new 🚛 Supply Truck (motor pool) refill units within 4 tiles.
- **Fuel**: aircraft burn fuel away from an airfield. When the tank is empty they fly back to the nearest airfield (or the headquarters) by themselves and refuel there.
- **Roads**: every map has dirt roads from each headquarters toward the middle; ground units move 35% faster on them.

### Secret weapon

Whoever sets up the game picks one player to get the secret Super Laser: on the Play vs Bots
screen, or with the ⚡ buttons the host sees in an online room (only the host sees them). That
player can make the ⚡ Super Laser Tank (from the headquarters) and the 🔴 Super Laser Tower (in the
build menu): up to 10 of each per game. They cost 100 wood + 100 oil, have 300 health, and never
run out of shots: they zap one enemy for 50 damage every 2 seconds.
Soldiers and engineers have 50 health, so one zap takes out one person.
Everyone else never sees them.

### Other buildings

| Building | What it does |
|---|---|
| 🏥 Field Hospital | Heals all your hurt soldiers and vehicles nearby |
| 🛰️ Radar Station | Sees 24 tiles around it |
| ⛽ Oil Refinery / 🪓 Lumber Mill | Makes 8 oil / 8 wood every 5 seconds on its own |
| 🛖 Bunker | Very tough (1600 health) and shoots |
| 💣 Landmine | Invisible to enemies, does not block anyone, explodes for 120 damage around it |

Internally the headquarters is still the `castle` entity kind and oil is the `gold` resource,
so the simulation, bots and network code stay identical to MiniEmpire's.

## Run it

Requires Node 22+.

```powershell
npm install
npm run dev
```

Open http://localhost:5173. `npm run dev` starts the relay server on port 8080 and Vite on 5173.
To play online with someone on your network, they open `http://<your-ip>:5173`.

Production (one port):

```powershell
npm run build
npm start
```

Then open http://localhost:8080. The relay serves the built client and the WebSocket at `/ws`.
Set the `PORT` environment variable to change the port.

## Deploy

No Docker needed. On any host with Node 22+ that allows WebSockets (a VPS, a Raspberry Pi, or Render or Railway set to Node):

```powershell
npm ci
npm run build
npm start
```

One process serves the game and the relay (WebSocket at `/ws`, health check at `/health`). Set `PORT` to change the port. Game rooms live in memory, so run exactly one instance.

## Checks

```powershell
npm test          # determinism lint + all tests (sim, bots, replays, live relay server)
npm run typecheck
npm run golden    # regenerate golden hashes after an intentional gameplay change
npx tsx scripts/balance.ts 6   # automated balance playtest (bot difficulty matrix)
npx tsx scripts/net-jitter.ts 15 60   # 4 clients on the running relay: smoothness under network jitter
```

Open `/determinism.html` in any browser to check that browser reproduces the golden games
exactly as Node does (cross-engine determinism).

## How it works

```
packages/
  shared/   the deterministic simulation (used by browser, tests and tools)
    fixed.ts      integer math: idiv, isqrt (the only file allowed to divide)
    rng.ts        seeded PRNG, stored in the game state
    map.ts        symmetric seeded map generation (fair starts)
    path.ts       A* with deterministic tie-breaking
    sim.ts        entities, orders, economy, combat, boats, victory
    bot.ts        bot players (run inside the sim, use only its RNG)
    lockstep.ts   turn runner shared by client, replays and tests
    hash.ts       state hash for desync detection
  server/   relay: rooms, room codes, turn clock, hash comparison, reconnect
  client/   Three.js renderer, input, HUD, menus, tutorial, audio
scripts/check-determinism.mjs   lint that bans floats, Math.random, Date, trig... in the sim
```

**Lockstep model.** Every browser runs the same simulation from the same seed. The server
batches all commands every 100 ms into a numbered turn and sends that turn to everyone. Each
turn runs 2 simulation ticks (20 ticks/s). The server sets the pace, so one player's slow wifi
only delays that player's own commands. Every 10 turns each client reports a state hash. If two
clients disagree, the server flags a desync and saves the full log to `desyncs/` so it can be
replayed (`npm test` replays any saved logs).

**Reconnecting.** The server keeps the turn log. A player who reloads or drops out
reconnects with their session token and fast-forwards through the history.

**Determinism rules for `packages/shared/src`** (enforced by `npm run lint`):

- integers only (`FP = 1024` units per tile), divide with `idiv()`
- no `Math.random`, `Date`, `performance`, `Math.sin`/`cos`/`atan2`/`pow`...
- iterate entities in id order, and give every sort a comparator
- the only input is commands applied at turn boundaries

The renderer is free to use floats; it only reads the state.
