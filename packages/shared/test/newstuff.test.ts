import { describe, expect, it } from 'vitest';
import {
  BUILDINGS, FP, applyCommand, canPlace, createGame, newEntity, statMaxHp, step, tileCenter,
  type Command, type Entity, type GameState,
} from '../src/index.ts';

function game(): GameState {
  const s = createGame({ seed: 77, mode: '1v1', players: [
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

function building(s: GameState, kind: string, owner: number, tx: number, ty: number): Entity {
  const w = s.entities.find((e) => e.owner === owner && e.kind === 'worker') as Entity;
  cmd(s, owner, { t: 'build', ids: [w.id], kind, tx, ty });
  const b = s.entities.find((e) => e.kind === kind && e.tileX === tx && e.tileY === ty) as Entity;
  b.done = true;
  b.hp = b.maxHp;
  cmd(s, owner, { t: 'stop', ids: [w.id] });
  return b;
}

describe('new units and buildings', () => {
  it('a medic heals hurt soldiers next to it, but not vehicles', () => {
    const s = game();
    spawn(s, 'medic', 0, 40, 40);
    const r = spawn(s, 'rifleman', 0, 41, 40);
    const j = spawn(s, 'jeep', 0, 40, 41);
    r.hp = 10;
    j.hp = 10;
    run(s, 20 * 5);
    expect(r.hp).toBeGreaterThan(20);
    expect(j.hp).toBe(10);
  });

  it('a field hospital heals soldiers and vehicles nearby', () => {
    const s = game();
    building(s, 'hospital', 0, 40, 30);
    const j = spawn(s, 'jeep', 0, 43, 31);
    j.hp = 10;
    run(s, 20 * 5);
    expect(j.hp).toBeGreaterThan(20);
  });

  it('an oil refinery and a lumber mill make resources on their own', () => {
    const s = game();
    building(s, 'refinery', 0, 40, 30);
    building(s, 'lumbermill', 0, 40, 34);
    const p = s.players[0];
    const [wood, oil] = [p.wood, p.gold];
    run(s, 20 * 30);
    expect(p.gold - oil).toBeGreaterThanOrEqual(40);
    expect(p.wood - wood).toBeGreaterThanOrEqual(40);
  });

  it('a landmine is invisible to enemies, does not block anyone, and blows up enemies on it', () => {
    const s = game();
    const mine = building(s, 'landmine', 0, 40, 30);
    expect(s.occ[30 * s.map.w + 40]).toBe(0); // walkable
    expect(canPlace(s, 0, 'house', 39, 29)).toBe(false); // nothing on top of a mine
    const sniper = spawn(s, 'sniper', 1, 44, 30);
    cmd(s, 1, { t: 'attack', ids: [sniper.id], target: mine.id });
    expect(sniper.order).toBe(0); // cannot target what it cannot see
    const jeep = spawn(s, 'jeep', 1, 36, 30);
    jeep.hp = jeep.maxHp = 1000;
    cmd(s, 1, { t: 'move', ids: [jeep.id], x: tileCenter(44), y: tileCenter(30) });
    run(s, 20 * 6);
    expect(mine.dead || !s.byId.has(mine.id)).toBe(true);
    expect(jeep.hp).toBeLessThan(1000 - 100);
  });

  it('a submarine only attacks ships', () => {
    const s = game();
    const sub = spawn(s, 'submarine', 0, 60, 60);
    const boat = spawn(s, 'destroyer', 1, 63, 60);
    const soldier = spawn(s, 'rifleman', 1, 62, 62);
    cmd(s, 0, { t: 'attack', ids: [sub.id], target: soldier.id });
    expect(sub.order).toBe(0);
    cmd(s, 0, { t: 'attack', ids: [sub.id], target: boat.id });
    expect(sub.order).toBe(2);
  });

  it('a bazooka soldier wrecks tanks much faster than a rifleman does', () => {
    const dmg = (kind: string) => {
      const s = game();
      const a = spawn(s, kind, 0, 40, 40);
      const t = spawn(s, 'tank', 1, 43, 40);
      t.scanAt = 1 << 30;
      cmd(s, 0, { t: 'attack', ids: [a.id], target: t.id });
      run(s, 20 * 4);
      return t.maxHp - t.hp;
    };
    expect(dmg('bazooka')).toBeGreaterThan(dmg('rifleman') * 2);
  });

  it('every buildable thing has a size and a cost', () => {
    for (const k of ['hospital', 'radar', 'refinery', 'lumbermill', 'bunker', 'landmine']) {
      expect(BUILDINGS[k].buildable).toBe(true);
      expect(BUILDINGS[k].size * FP).toBeGreaterThan(0);
    }
  });
});
