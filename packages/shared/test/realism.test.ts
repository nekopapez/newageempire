import { describe, expect, it } from 'vitest';
import {
  FP, Tile, UNITS, applyCommand, createGame, newEntity, statMaxHp, step, tileCenter,
  type Command, type Entity, type GameState,
} from '../src/index.ts';

function game(seed = 77): GameState {
  const s = createGame({ seed, mode: '1v1', players: [
    { name: 'A', team: 0, isBot: false, botLevel: 0, hat: 0 },
    { name: 'B', team: 1, isBot: false, botLevel: 0, hat: 0 },
  ] });
  for (const p of s.players) { p.wood = 5000; p.gold = 5000; p.level = 3; }
  return s;
}
const cmd = (s: GameState, p: number, c: Command) => applyCommand(s, { p, c });
const run = (s: GameState, n: number) => { for (let i = 0; i < n; i++) step(s); };

function spawn(s: GameState, kind: string, owner: number, tx: number, ty: number): Entity {
  const e = newEntity(s.nextId++, kind, owner, tileCenter(tx), tileCenter(ty));
  e.maxHp = statMaxHp(s, owner, kind);
  e.hp = e.maxHp;
  s.entities.push(e);
  s.byId.set(e.id, e);
  return e;
}

/** An open grass spot far from everything (so nothing gives cover by accident). */
function openSpot(s: GameState): [number, number] {
  const w = s.map.w;
  for (let y = 30; y < s.map.h - 30; y++) {
    for (let x = 30; x < w - 30; x++) {
      let ok = true;
      for (let dy = -2; dy <= 2 && ok; dy++) for (let dx = -10; dx <= 2 && ok; dx++) {
        const i = (y + dy) * w + (x + dx);
        if (s.map.tiles[i] === Tile.WATER || s.occ[i] !== 0) ok = false;
      }
      if (ok) return [x, y];
    }
  }
  throw new Error('no open spot');
}

describe('realistic battles', () => {
  it('people in cover (next to a tree or wall) take less damage from gunfire', () => {
    const hurt = (cover: boolean) => {
      const s = game();
      const [x, y] = openSpot(s);
      const target = spawn(s, 'rifleman', 1, x, y);
      target.maxHp = target.hp = 1000;
      target.scanAt = 1 << 30;
      if (cover) s.occ[y * s.map.w + x + 1] = target.id + 999; // something solid right next to it
      const shooter = spawn(s, 'sniper', 0, x - 6, y);
      cmd(s, 0, { t: 'attack', ids: [shooter.id], target: target.id });
      run(s, 20 * 10);
      return 1000 - target.hp;
    };
    const open = hurt(false);
    const covered = hurt(true);
    expect(open).toBeGreaterThan(0);
    expect(covered).toBeLessThan(open * 0.7);
  });

  it('units run out of ammo and then fire much slower; a supply truck refills them', () => {
    const s = game();
    const [x, y] = openSpot(s);
    const r = spawn(s, 'rifleman', 0, x - 2, y);
    expect(r.ammo).toBe(UNITS.rifleman.ammo);
    const dummy = spawn(s, 'tank', 1, x, y);
    dummy.maxHp = dummy.hp = 100_000;
    dummy.scanAt = 1 << 30;
    cmd(s, 0, { t: 'attack', ids: [r.id], target: dummy.id });
    run(s, 20 * 60);
    expect(r.ammo).toBe(0);
    // empty: shots come 3x slower
    const before = dummy.hp;
    run(s, 20 * 9);
    const slow = before - dummy.hp;
    spawn(s, 'supplytruck', 0, x - 3, y + 1);
    run(s, 20 * 3);
    expect(r.ammo).toBeGreaterThan(0);
    const before2 = dummy.hp;
    run(s, 20 * 9);
    expect(before2 - dummy.hp).toBeGreaterThan(slow * 2);
  });

  it('aircraft burn fuel and fly back to an airfield to refuel by themselves', () => {
    const s = game();
    const hq = s.byId.get(s.players[0].castleId) as Entity;
    const jet = spawn(s, 'jet', 0, 60, 60);
    jet.fuel = 40;
    cmd(s, 0, { t: 'move', ids: [jet.id], x: tileCenter(90), y: tileCenter(90) });
    run(s, 50);
    expect(jet.refuel).toBe(true);
    run(s, 20 * 60);
    // no airfield: it went home to the headquarters and filled up
    expect(Math.hypot(jet.x - hq.x, jet.y - hq.y)).toBeLessThan(5 * FP);
    expect(jet.fuel).toBe(UNITS.jet.fuel);
    expect(jet.refuel).toBe(false);
  });

  it('maps have roads, and units drive faster on them', () => {
    const s = game();
    let roads = 0;
    for (const t of s.map.tiles) if (t === Tile.ROAD) roads++;
    expect(roads).toBeGreaterThan(20);
    const speed = (onRoad: boolean) => {
      const g = game();
      const w = g.map.w;
      // a diagonal run of 8 tiles (roads run diagonally) that is all road, or all plain grass
      for (let y = 5; y < g.map.h - 12; y++) {
        for (let x = 5; x < w - 12; x++) {
          let ok = true;
          for (let i = 0; i < 8 && ok; i++) {
            const k = (y + i) * w + x + i;
            const t = g.map.tiles[k];
            if (g.occ[k] !== 0 || (onRoad ? t !== Tile.ROAD : t !== Tile.GRASS)) ok = false;
          }
          if (!ok) continue;
          const j = spawn(g, 'jeep', 0, x, y);
          cmd(g, 0, { t: 'move', ids: [j.id], x: tileCenter(x + 7), y: tileCenter(y + 7) });
          run(g, 20);
          return Math.hypot(j.x - tileCenter(x), j.y - tileCenter(y));
        }
      }
      throw new Error('no straight stretch found');
    };
    expect(speed(true)).toBeGreaterThan(speed(false) * 1.2);
  });
});
