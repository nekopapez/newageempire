// Game data. Balancing = editing numbers here.
// Speeds are fixed-point units per tick (1 tile = 1024, 20 ticks per second).
// Ranges are fixed-point, measured from attacker center to target edge.
// Times are in ticks.

export const TICKS_PER_SECOND = 20;
export const TICKS_PER_TURN = 2; // one lockstep turn = 100 ms
export const TURN_MS = 100;
export const HASH_EVERY_TURNS = 10;
export const MAX_POP = 100;
export const START_WOOD = 200;
export const START_GOLD = 150;
export const START_WORKERS = 4;
/** The secret Super Laser player can make this many of each per game. */
export const MAX_LASER_TANKS = 10;
export const MAX_LASER_TOWERS = 10;

/** How many more of a secret kind this player may make this game (a huge number for normal kinds). */
export function secretLeft(p: { secret: boolean; laserTanks: number; laserTowers: number }, kind: string): number {
  if (kind === 'lasertank') return p.secret ? MAX_LASER_TANKS - p.laserTanks : 0;
  if (kind === 'lasertower') return p.secret ? MAX_LASER_TOWERS - p.laserTowers : 0;
  return 1 << 30; // no limit
}

export type ArmorClass = 'worker' | 'infantry' | 'sniper' | 'cavalry' | 'armored' | 'siege' | 'ship' | 'air' | 'building';

export interface Cost {
  wood: number;
  gold: number;
}

export interface UnitDef {
  kind: string;
  name: string;
  icon: string;
  desc: string;
  hp: number;
  speed: number;
  sight: number; // tiles
  atk: number;
  range: number;
  minRange: number;
  cooldown: number;
  splash: number; // fixed-point radius, 0 = none
  armor: ArmorClass;
  bonus: Partial<Record<ArmorClass, number>>; // percent damage multipliers
  buildingsOnly: boolean;
  naval: boolean;
  air: boolean; // flies over water, walls and trees; only ranged attacks and flyers can hit it
  noAir: boolean; // cannot shoot at flyers (catapults, cannons)
  armorPts: number; // flat damage reduction per hit
  cost: Cost;
  trainTime: number;
  pop: number;
  level: number; // castle level required
  carry: number; // workers
  gatherTicks: number; // ticks per resource unit
  cargo: number; // transport capacity
  radius: number; // fixed-point body radius
  splashFull: boolean; // splash hits nearby enemies for full damage instead of half
  secret: boolean; // only the player picked for the secret weapon can make it
  heal: number; // health given to each hurt friendly unit nearby, every second
  healRange: number; // fixed-point
  healPeopleOnly: boolean; // medics heal people, not vehicles
  shipsOnly: boolean; // can only attack ships (submarine torpedoes)
  ammo: number; // shots before needing resupply (0 = never runs out)
  fuel: number; // aircraft: ticks of flying before going back to refuel (0 = no fuel)
  supply: boolean; // refills ammo of friendly units near it (supply truck)
}

export interface BuildingDef {
  kind: string;
  name: string;
  icon: string;
  desc: string;
  size: number;
  hp: number;
  cost: Cost;
  buildTime: number;
  trains: string[];
  popCap: number;
  dropoff: boolean;
  atk: number;
  range: number;
  cooldown: number;
  sight: number;
  level: number;
  needsWater: boolean;
  gate: boolean;
  buildable: boolean; // can workers place it
  bonus: Partial<Record<ArmorClass, number>>;
  splash: number;
  antiAir: boolean; // can shoot flyers
  tower: boolean; // affected by tower upgrades
  splashFull: boolean;
  secret: boolean;
  heal: number; // health given to each hurt friendly ground unit nearby, every second
  healRange: number;
  healPeopleOnly: boolean;
  income: Cost; // produced every 5 seconds once built (refinery, lumber mill)
  explodes: boolean; // blows up (destroying itself) the first time it attacks: landmines
  hidden: boolean; // enemies never see it and cannot attack it
  walkable: boolean; // does not block movement: units walk over it
}

function unit(u: Partial<UnitDef> & Pick<UnitDef, 'kind' | 'name' | 'icon' | 'desc' | 'hp' | 'speed' | 'armor' | 'cost' | 'trainTime'>): UnitDef {
  return {
    sight: 7,
    atk: 0,
    range: 900,
    minRange: 0,
    cooldown: 20,
    splash: 0,
    bonus: {},
    buildingsOnly: false,
    naval: false,
    air: false,
    noAir: false,
    armorPts: 0,
    pop: 1,
    level: 1,
    carry: 0,
    gatherTicks: 0,
    cargo: 0,
    radius: 300,
    splashFull: false,
    secret: false,
    heal: 0,
    healRange: 0,
    healPeopleOnly: false,
    shipsOnly: false,
    ammo: 0,
    fuel: 0,
    supply: false,
    ...u,
  };
}

function building(b: Partial<BuildingDef> & Pick<BuildingDef, 'kind' | 'name' | 'icon' | 'desc' | 'size' | 'hp' | 'cost' | 'buildTime'>): BuildingDef {
  return {
    trains: [],
    popCap: 0,
    dropoff: false,
    atk: 0,
    range: 0,
    cooldown: 25,
    sight: 6,
    level: 1,
    needsWater: false,
    gate: false,
    buildable: true,
    bonus: {},
    splash: 0,
    antiAir: true,
    tower: false,
    splashFull: false,
    secret: false,
    heal: 0,
    healRange: 0,
    healPeopleOnly: false,
    income: { wood: 0, gold: 0 },
    explodes: false,
    hidden: false,
    walkable: false,
    ...b,
  };
}

export const UNITS: Record<string, UnitDef> = {
  worker: unit({
    kind: 'worker', name: 'Engineer', icon: '👷', desc: 'Cuts wood, pumps oil and builds.',
    hp: 50, speed: 82, armor: 'worker', atk: 3, cooldown: 25,
    cost: { wood: 0, gold: 30 }, trainTime: 160, carry: 10, gatherTicks: 8,
  }),
  rifleman: unit({
    kind: 'rifleman', ammo: 40, name: 'Rifleman', icon: '🪖', desc: 'Soldier with a rifle. Shoots from 3 tiles away. Beats jeeps.',
    hp: 50, speed: 77, armor: 'infantry', atk: 10, range: 3 * 1024, cooldown: 20,
    bonus: { cavalry: 175 }, cost: { wood: 20, gold: 40 }, trainTime: 240,
  }),
  sniper: unit({
    kind: 'sniper', ammo: 20, name: 'Sniper', icon: '🎯', desc: 'Shoots from very far away (8 tiles). Beats riflemen.',
    hp: 50, speed: 82, armor: 'sniper', atk: 7, range: 8 * 1024, cooldown: 26, sight: 10,
    bonus: { infantry: 175 }, cost: { wood: 35, gold: 25 }, trainTime: 240,
  }),
  jeep: unit({
    kind: 'jeep', ammo: 40, name: 'Jeep', icon: '🚙', desc: 'Fast and strong. Beats snipers.',
    hp: 140, speed: 133, armor: 'cavalry', atk: 13, range: 3 * 1024, cooldown: 22, sight: 8,
    bonus: { sniper: 200 }, cost: { wood: 40, gold: 70 }, trainTime: 320, level: 2, radius: 380,
  }),
  demotruck: unit({
    kind: 'demotruck', name: 'Demolition Truck', icon: '🚚', desc: 'Smashes walls, gates and headquarters.',
    hp: 180, speed: 51, armor: 'siege', atk: 45, cooldown: 40, buildingsOnly: true,
    cost: { wood: 120, gold: 40 }, trainTime: 400, level: 2, pop: 2, radius: 420,
  }),
  mortar: unit({
    kind: 'mortar', ammo: 10, name: 'Mortar Team', icon: '💥', desc: 'Lobs shells very far. Great vs buildings.',
    hp: 90, speed: 46, armor: 'siege', atk: 30, range: 7 * 1024, minRange: 2 * 1024, cooldown: 70, noAir: true,
    splash: 1024, sight: 9, bonus: { building: 250 }, cost: { wood: 140, gold: 100 }, trainTime: 480,
    level: 3, pop: 2, radius: 420,
  }),
  transport: unit({
    kind: 'transport', name: 'Landing Craft', icon: '🛥️', desc: 'Carries 8 units across water.',
    hp: 120, speed: 123, armor: 'ship', naval: true, cargo: 8, sight: 7,
    cost: { wood: 100, gold: 0 }, trainTime: 300, radius: 500,
  }),
  destroyer: unit({
    kind: 'destroyer', name: 'Destroyer', icon: '🚢', desc: 'Fights boats and units near the shore.',
    hp: 130, speed: 113, armor: 'ship', naval: true, atk: 9, range: 5 * 1024, cooldown: 25, sight: 8,
    bonus: { ship: 150 }, cost: { wood: 120, gold: 40 }, trainTime: 400, level: 2, radius: 500,
  }),

  // ---- more vehicles (factory)
  aatruck: unit({
    kind: 'aatruck', ammo: 30, name: 'Anti-Air Truck', icon: '📡', desc: 'Truck with anti-air guns. Shoots down helicopters and jets!',
    hp: 90, speed: 56, armor: 'siege', atk: 16, range: 7 * 1024, cooldown: 45, sight: 9,
    bonus: { air: 250, cavalry: 150 }, cost: { wood: 120, gold: 60 }, trainTime: 380, level: 2, pop: 2, radius: 400,
  }),
  tank: unit({
    kind: 'tank', ammo: 15, name: 'Tank', icon: '🛡️', desc: 'Heavy armor and a big cannon. Great vs vehicles and buildings. Cannot hit aircraft.',
    hp: 260, speed: 72, armor: 'armored', atk: 30, range: 6 * 1024, cooldown: 50, armorPts: 3, splash: 600, noAir: true,
    bonus: { cavalry: 150, armored: 150, building: 150 }, cost: { wood: 140, gold: 80 }, trainTime: 420, level: 2, pop: 3, radius: 450,
  }),
  artillery: unit({
    kind: 'artillery', ammo: 8, name: 'Artillery', icon: '🎇', desc: 'Huge long-range gun. Hits headquarters from very far.',
    hp: 120, speed: 36, armor: 'siege', atk: 70, range: 14 * 1024, minRange: 4 * 1024, cooldown: 110, sight: 11,
    splash: 1024, noAir: true, bonus: { building: 300 }, cost: { wood: 220, gold: 160 }, trainTime: 600,
    level: 3, pop: 3, radius: 480,
  }),
  rocketlauncher: unit({
    kind: 'rocketlauncher', ammo: 6, name: 'Rocket Launcher', icon: '🚀', desc: 'Fires a volley of rockets. Great vs soldiers and walls.',
    hp: 100, speed: 46, armor: 'siege', atk: 36, range: 8 * 1024, minRange: 2 * 1024, cooldown: 80, sight: 9,
    splash: 1400, noAir: true, bonus: { building: 200, infantry: 150 }, cost: { wood: 160, gold: 160 }, trainTime: 520,
    level: 3, pop: 2, radius: 420,
  }),

  // ---- more ships (dock)
  patrolboat: unit({
    kind: 'patrolboat', name: 'Patrol Boat', icon: '🚤', desc: 'Fast, cheap boat with a machine gun.',
    hp: 80, speed: 140, armor: 'ship', naval: true, atk: 6, range: 4 * 1024, cooldown: 25, sight: 8,
    cost: { wood: 70, gold: 20 }, trainTime: 260, radius: 450,
  }),
  torpedoboat: unit({
    kind: 'torpedoboat', name: 'Torpedo Boat', icon: '🌊', desc: 'Fires torpedoes at close range. Sinks other ships.',
    hp: 110, speed: 125, armor: 'ship', naval: true, atk: 12, range: 1500, cooldown: 15, splash: 900, noAir: true,
    bonus: { ship: 200 }, cost: { wood: 90, gold: 50 }, trainTime: 320, level: 2, radius: 500,
  }),
  battleship: unit({
    kind: 'battleship', name: 'Battleship', icon: '⛴️', desc: 'Huge ship with big guns. Smashes buildings on the shore.',
    hp: 260, speed: 90, armor: 'ship', naval: true, atk: 30, range: 8 * 1024, minRange: 2 * 1024, cooldown: 70,
    splash: 1024, noAir: true, armorPts: 2, bonus: { building: 200 }, sight: 9,
    cost: { wood: 200, gold: 150 }, trainTime: 560, level: 3, pop: 3, radius: 560,
  }),

  // ---- flyers (jet airfield)
  scoutheli: unit({
    kind: 'scoutheli', fuel: 1600, name: 'Scout Helicopter', icon: '🚁', desc: 'Flies fast over everything. Great vs snipers.',
    hp: 120, speed: 150, armor: 'air', air: true, atk: 12, range: 1100, cooldown: 20, sight: 9,
    bonus: { sniper: 150 }, cost: { wood: 60, gold: 90 }, trainTime: 360, level: 2, pop: 2, radius: 420,
  }),
  helicopter: unit({
    kind: 'helicopter', fuel: 1400, name: 'Attack Helicopter', icon: '🚁', desc: 'Armed helicopter that fires rockets at the ground.',
    hp: 170, speed: 110, armor: 'air', air: true, atk: 13, range: 2 * 1024, cooldown: 30, splash: 700, sight: 9,
    bonus: { infantry: 125 }, cost: { wood: 90, gold: 120 }, trainTime: 420, level: 2, pop: 3, radius: 480,
  }),
  jet: unit({
    kind: 'jet', fuel: 1200, name: 'Fighter Jet', icon: '✈️', desc: 'Super fast jet that drops bombs! Watch out for anti-air.',
    hp: 420, speed: 90, armor: 'air', air: true, atk: 28, range: 2560, cooldown: 40, splash: 1100, sight: 10,
    armorPts: 2, bonus: { building: 150, infantry: 125 }, cost: { wood: 250, gold: 250 }, trainTime: 700,
    level: 3, pop: 5, radius: 650,
  }),
  bomber: unit({
    kind: 'bomber', fuel: 1400, name: 'Bomber Plane', icon: '🛩️', desc: 'Big plane that drops bombs. Flattens buildings! Cannot hit aircraft.',
    hp: 380, speed: 100, armor: 'air', air: true, atk: 45, range: 1536, cooldown: 60, splash: 1400, sight: 9, noAir: true,
    armorPts: 2, bonus: { building: 200 }, cost: { wood: 200, gold: 220 }, trainTime: 640,
    level: 3, pop: 4, radius: 650,
  }),
  stealthjet: unit({
    kind: 'stealthjet', fuel: 1200, name: 'Stealth Fighter', icon: '🦇', desc: 'The fastest plane of all. Hunts helicopters and other planes.',
    hp: 200, speed: 175, armor: 'air', air: true, atk: 18, range: 3 * 1024, cooldown: 22, sight: 11,
    bonus: { air: 200 }, cost: { wood: 120, gold: 160 }, trainTime: 450, level: 3, pop: 3, radius: 500,
  }),

  // ---- more units
  bazooka: unit({
    kind: 'bazooka', ammo: 8, name: 'Bazooka Soldier', icon: '🧨', desc: 'Fires rockets that wreck tanks, trucks and boats. Cannot hit aircraft.',
    hp: 50, speed: 75, armor: 'infantry', atk: 22, range: 4 * 1024, cooldown: 45, sight: 8, noAir: true,
    bonus: { armored: 300, cavalry: 200, siege: 200, ship: 150 }, cost: { wood: 40, gold: 60 }, trainTime: 300, level: 2,
  }),
  medic: unit({
    kind: 'medic', name: 'Medic', icon: '🩺', desc: 'Heals hurt soldiers and engineers near them. Does not fight.',
    hp: 50, speed: 85, armor: 'infantry', cost: { wood: 30, gold: 50 }, trainTime: 260,
    heal: 4, healRange: 3 * 1024, healPeopleOnly: true,
  }),
  drone: unit({
    kind: 'drone', fuel: 1800, name: 'Recon Drone', icon: '🛸', desc: 'Tiny, super fast flying scout that sees very far. Weak gun.',
    hp: 60, speed: 190, armor: 'air', air: true, atk: 4, range: 3 * 1024, cooldown: 20, sight: 14,
    cost: { wood: 30, gold: 40 }, trainTime: 160, level: 2, radius: 250,
  }),
  submarine: unit({
    kind: 'submarine', name: 'Submarine', icon: '🐋', desc: 'Sneaks underwater and fires torpedoes. Only attacks ships, but hits them hard.',
    hp: 220, speed: 100, armor: 'ship', naval: true, atk: 40, range: 5 * 1024, cooldown: 60, sight: 8, shipsOnly: true, noAir: true,
    bonus: { ship: 150 }, cost: { wood: 150, gold: 120 }, trainTime: 480, level: 2, pop: 2, radius: 450,
  }),

  supplytruck: unit({
    kind: 'supplytruck', name: 'Supply Truck', icon: '🚛', desc: 'Refills the ammo of your units near it. Does not fight.',
    hp: 160, speed: 95, armor: 'cavalry', cost: { wood: 60, gold: 40 }, trainTime: 240, level: 2, radius: 400, supply: true,
  }),

  // ---- secret: only for players who know the secret code
  lasertank: unit({
    kind: 'lasertank', name: 'Super Laser Tank', icon: '⚡', desc: 'SECRET! Never runs out: zaps one enemy for 50 damage every 2 seconds. Up to 10 per game.',
    hp: 300, speed: 160, armor: 'armored', atk: 50, range: 9 * 1024, cooldown: 40, sight: 11,
    armorPts: 4, cost: { wood: 100, gold: 100 }, trainTime: 200, radius: 420, secret: true,
  }),
};

export const BUILDINGS: Record<string, BuildingDef> = {
  castle: building({
    kind: 'castle', name: 'Headquarters', icon: '🏢', desc: 'Your base. Protect it! Trains engineers.',
    size: 3, hp: 2400, cost: { wood: 0, gold: 0 }, buildTime: 1, trains: ['worker', 'lasertank'], popCap: 10,
    dropoff: true, atk: 7, range: 6 * 1024, cooldown: 25, sight: 9, buildable: false,
  }),
  house: building({
    kind: 'house', name: 'Housing', icon: '🏘️', desc: 'Lets you have 6 more units.',
    size: 2, hp: 500, cost: { wood: 40, gold: 0 }, buildTime: 260, popCap: 6,
  }),
  storehouse: building({
    kind: 'storehouse', name: 'Supply Depot', icon: '📦', desc: 'Engineers drop wood and oil here.',
    size: 2, hp: 600, cost: { wood: 60, gold: 0 }, buildTime: 280, dropoff: true,
  }),
  barracks: building({
    kind: 'barracks', name: 'Barracks', icon: '🎖️', desc: 'Trains riflemen, snipers, bazooka soldiers and medics.',
    size: 3, hp: 1200, cost: { wood: 120, gold: 0 }, buildTime: 500, trains: ['rifleman', 'sniper', 'bazooka', 'medic'],
  }),
  motorpool: building({
    kind: 'motorpool', name: 'Motor Pool', icon: '🅿️', desc: 'Builds jeeps and supply trucks.',
    size: 3, hp: 1200, cost: { wood: 150, gold: 50 }, buildTime: 550, trains: ['jeep', 'supplytruck'], level: 2,
  }),
  factory: building({
    kind: 'factory', name: 'War Factory', icon: '🏭', desc: 'Builds demolition trucks, anti-air trucks, tanks, mortars, artillery and rocket launchers.',
    size: 3, hp: 1200, cost: { wood: 150, gold: 100 }, buildTime: 600,
    trains: ['demotruck', 'aatruck', 'tank', 'mortar', 'artillery', 'rocketlauncher'], level: 2,
  }),
  dock: building({
    kind: 'dock', name: 'Naval Yard', icon: '⚓', desc: 'Builds boats. Must touch water.',
    size: 3, hp: 1000, cost: { wood: 120, gold: 0 }, buildTime: 450, trains: ['transport', 'patrolboat', 'destroyer', 'torpedoboat', 'submarine', 'battleship'],
    needsWater: true,
  }),
  armory: building({
    kind: 'armory', name: 'Armory', icon: '🔧', desc: 'Upgrade weapons and armor for your soldiers.',
    size: 2, hp: 800, cost: { wood: 100, gold: 0 }, buildTime: 360,
  }),
  airfield: building({
    kind: 'airfield', name: 'Airfield', icon: '🛫', desc: 'Builds helicopters, fighter jets, bombers and stealth fighters!',
    size: 3, hp: 1300, cost: { wood: 200, gold: 150 }, buildTime: 650, trains: ['drone', 'scoutheli', 'helicopter', 'jet', 'bomber', 'stealthjet'], level: 2,
  }),
  tower: building({
    kind: 'tower', name: 'Guard Tower', icon: '🗼', desc: 'Shoots at enemies, even aircraft.',
    size: 1, hp: 600, cost: { wood: 60, gold: 60 }, buildTime: 360, atk: 8, range: 6 * 1024,
    cooldown: 25, sight: 8, level: 2, tower: true,
  }),
  aatower: building({
    kind: 'aatower', name: 'Anti-Air Battery', icon: '📡', desc: 'Missiles that shoot down jets and helicopters.',
    size: 1, hp: 700, cost: { wood: 100, gold: 80 }, buildTime: 420, atk: 18, range: 8 * 1024,
    cooldown: 45, sight: 9, level: 2, tower: true, bonus: { air: 250 },
  }),
  mgnest: building({
    kind: 'mgnest', name: 'Machine-Gun Nest', icon: '🔫', desc: 'Rapid fire at everything close by.',
    size: 1, hp: 650, cost: { wood: 80, gold: 70 }, buildTime: 400, atk: 11, range: 3584,
    cooldown: 12, sight: 6, level: 2, tower: true, splash: 700,
  }),
  missiletower: building({
    kind: 'missiletower', name: 'Missile Battery', icon: '🎆', desc: 'Big splash damage. Cannot hit aircraft.',
    size: 1, hp: 900, cost: { wood: 150, gold: 150 }, buildTime: 520, atk: 34, range: 7 * 1024,
    cooldown: 70, sight: 8, level: 3, tower: true, splash: 1024, antiAir: false,
  }),
  wall: building({
    kind: 'wall', name: 'Concrete Wall', icon: '🧱', desc: 'Blocks enemies.',
    size: 1, hp: 450, cost: { wood: 6, gold: 0 }, buildTime: 50, sight: 2,
  }),
  hospital: building({
    kind: 'hospital', name: 'Field Hospital', icon: '🏥', desc: 'Heals all your hurt soldiers and vehicles nearby.',
    size: 2, hp: 900, cost: { wood: 120, gold: 60 }, buildTime: 400, heal: 4, healRange: 5 * 1024,
  }),
  radar: building({
    kind: 'radar', name: 'Radar Station', icon: '🛰️', desc: 'Sees a huge area of the map around it.',
    size: 2, hp: 600, cost: { wood: 100, gold: 100 }, buildTime: 400, sight: 24, level: 2,
  }),
  refinery: building({
    kind: 'refinery', name: 'Oil Refinery', icon: '⛽', desc: 'Makes 8 oil every 5 seconds all by itself.',
    size: 2, hp: 900, cost: { wood: 200, gold: 0 }, buildTime: 500, income: { wood: 0, gold: 8 }, level: 2,
  }),
  lumbermill: building({
    kind: 'lumbermill', name: 'Lumber Mill', icon: '🪓', desc: 'Makes 8 wood every 5 seconds all by itself.',
    size: 2, hp: 900, cost: { wood: 50, gold: 120 }, buildTime: 500, income: { wood: 8, gold: 0 }, level: 2,
  }),
  bunker: building({
    kind: 'bunker', name: 'Bunker', icon: '🛖', desc: 'Super tough concrete bunker with soldiers inside who shoot.',
    size: 1, hp: 1600, cost: { wood: 120, gold: 60 }, buildTime: 420, atk: 12, range: 5 * 1024,
    cooldown: 18, sight: 7, level: 2, tower: true,
  }),
  landmine: building({
    kind: 'landmine', name: 'Landmine', icon: '💣', desc: 'Hidden from enemies. BOOM when an enemy drives or walks over it!',
    size: 1, hp: 50, cost: { wood: 20, gold: 30 }, buildTime: 60, atk: 120, range: 700, cooldown: 1, sight: 2,
    splash: 1300, splashFull: true, explodes: true, hidden: true, walkable: true, antiAir: false,
  }),
  bigwall: building({
    kind: 'bigwall', name: 'Fortress Wall', icon: '🏯', desc: 'Super tall, super strong wall. Hide behind it!',
    size: 1, hp: 3500, cost: { wood: 20, gold: 10 }, buildTime: 140, sight: 3,
  }),
  gate: building({
    kind: 'gate', name: 'Gate', icon: '🚧', desc: 'A wall your team can drive through.',
    size: 1, hp: 550, cost: { wood: 25, gold: 0 }, buildTime: 90, sight: 2, gate: true,
  }),
  lasertower: building({
    kind: 'lasertower', name: 'Super Laser Tower', icon: '🔴', desc: 'SECRET! Never runs out: zaps one enemy (even aircraft) for 50 damage every 2 seconds. Up to 10 per game.',
    size: 1, hp: 300, cost: { wood: 100, gold: 100 }, buildTime: 200, atk: 50, range: 10 * 1024,
    cooldown: 40, sight: 11, tower: true, secret: true,
  }),
};

export interface ResourceDef {
  kind: string;
  res: 'wood' | 'gold';
  size: number;
  amount: number;
}

export const RESOURCES: Record<string, ResourceDef> = {
  tree: { kind: 'tree', res: 'wood', size: 1, amount: 100 },
  goldmine: { kind: 'goldmine', res: 'gold', size: 2, amount: 2500 },
};

/** Castle upgrades: index = current level. */
export const CASTLE_UPGRADES: Record<number, { cost: Cost; time: number }> = {
  1: { cost: { wood: 200, gold: 150 }, time: 600 },
  2: { cost: { wood: 300, gold: 300 }, time: 900 },
};

export const UPGRADE_ITEM = '@upgrade';

export const BUILD_MENU = [
  'house', 'storehouse', 'barracks', 'armory', 'dock', 'motorpool', 'factory', 'airfield',
  'hospital', 'radar', 'refinery', 'lumbermill', 'tower', 'bunker', 'aatower', 'mgnest', 'missiletower', 'landmine',
  'wall', 'bigwall', 'gate', 'lasertower',
];

// ---------------------------------------------------------------- research

export type TechStat = 'atk' | 'atkPct' | 'armor' | 'hp' | 'hpPct' | 'range' | 'carry' | 'gather';

export interface TechDef {
  id: string;
  name: string;
  icon: string;
  desc: string;
  at: string; // building that researches it
  levels: number;
  cost: Cost; // per level: cost * level number
  time: number;
  castleLevel: number;
  effects: Array<{ stat: TechStat; amount: number; who: (kind: string) => boolean }>;
}

const isSoldier = (k: string): boolean => !!UNITS[k] && !UNITS[k].naval && !UNITS[k].air && UNITS[k].armor !== 'siege' && k !== 'worker';
const isRifle = (k: string): boolean => k === 'rifleman' || k === 'jeep';
const isLongGun = (k: string): boolean => k === 'sniper' || k === 'tank';
const isSiege = (k: string): boolean => !!UNITS[k] && UNITS[k].armor === 'siege';
const isShip = (k: string): boolean => !!UNITS[k] && UNITS[k].naval;
const isFlyer = (k: string): boolean => !!UNITS[k] && UNITS[k].air;
const isTower = (k: string): boolean => !!BUILDINGS[k] && BUILDINGS[k].tower;
const isDefense = (k: string): boolean => isTower(k) || k === 'castle';

/** Order matters: a player's tech levels are stored by index. Add new techs at the end. */
export const TECHS: TechDef[] = [
  { id: 'tools', name: 'Power Tools', icon: '🪚', desc: 'Engineers gather faster.', at: 'castle', levels: 2,
    cost: { wood: 75, gold: 50 }, time: 400, castleLevel: 1, effects: [{ stat: 'gather', amount: 2, who: (k) => k === 'worker' }] },
  { id: 'baskets', name: 'Bigger Trucks', icon: '🛻', desc: 'Engineers carry 5 more each trip.', at: 'castle', levels: 1,
    cost: { wood: 80, gold: 40 }, time: 360, castleLevel: 1, effects: [{ stat: 'carry', amount: 5, who: (k) => k === 'worker' }] },
  { id: 'tough', name: 'Hard Hats', icon: '⛑️', desc: 'Engineers get more health and hit harder.', at: 'castle', levels: 1,
    cost: { wood: 60, gold: 60 }, time: 360, castleLevel: 1,
    effects: [{ stat: 'hp', amount: 30, who: (k) => k === 'worker' }, { stat: 'atk', amount: 3, who: (k) => k === 'worker' }] },
  { id: 'weapons', name: 'Better Rifles', icon: '🔫', desc: 'Riflemen and jeeps hit harder.', at: 'armory', levels: 3,
    cost: { wood: 60, gold: 80 }, time: 500, castleLevel: 1, effects: [{ stat: 'atk', amount: 2, who: isRifle }] },
  { id: 'archery', name: 'Scopes', icon: '🔭', desc: 'Snipers and tanks hit harder and shoot farther.', at: 'armory', levels: 3,
    cost: { wood: 80, gold: 60 }, time: 500, castleLevel: 1,
    effects: [{ stat: 'atk', amount: 1, who: isLongGun }, { stat: 'range', amount: 512, who: isLongGun }] },
  { id: 'armor', name: 'Body Armor', icon: '🦺', desc: 'Soldiers take less damage from every hit.', at: 'armory', levels: 3,
    cost: { wood: 50, gold: 90 }, time: 550, castleLevel: 1, effects: [{ stat: 'armor', amount: 1, who: isSoldier }] },
  { id: 'barding', name: 'Reinforced Plating', icon: '🔩', desc: 'Jeeps and tanks get more health.', at: 'armory', levels: 2,
    cost: { wood: 60, gold: 100 }, time: 500, castleLevel: 2, effects: [{ stat: 'hpPct', amount: 20, who: (k) => UNITS[k]?.armor === 'cavalry' || UNITS[k]?.armor === 'armored' }] },
  { id: 'siegecraft', name: 'Heavy Engineering', icon: '⚙️', desc: 'Trucks, mortars and artillery hit harder and are sturdier.', at: 'factory', levels: 2,
    cost: { wood: 120, gold: 100 }, time: 600, castleLevel: 2,
    effects: [{ stat: 'atkPct', amount: 15, who: isSiege }, { stat: 'hpPct', amount: 15, who: isSiege }] },
  { id: 'shipwright', name: 'Naval Tech', icon: '🛠️', desc: 'Ships are tougher and hit harder.', at: 'dock', levels: 2,
    cost: { wood: 120, gold: 60 }, time: 550, castleLevel: 1,
    effects: [{ stat: 'hpPct', amount: 20, who: isShip }, { stat: 'atk', amount: 2, who: isShip }] },
  { id: 'dragonfire', name: 'Guided Missiles', icon: '🎯', desc: 'Helicopters and jets hit harder.', at: 'airfield', levels: 2,
    cost: { wood: 100, gold: 150 }, time: 600, castleLevel: 2, effects: [{ stat: 'atkPct', amount: 20, who: isFlyer }] },
  { id: 'scales', name: 'Aircraft Armor', icon: '🛩️', desc: 'Helicopters and jets take less damage.', at: 'airfield', levels: 2,
    cost: { wood: 100, gold: 150 }, time: 600, castleLevel: 2, effects: [{ stat: 'armor', amount: 2, who: isFlyer }] },
  { id: 'masonry', name: 'Reinforced Concrete', icon: '🏗️', desc: 'All buildings get 25% more health.', at: 'castle', levels: 1,
    cost: { wood: 150, gold: 100 }, time: 600, castleLevel: 2, effects: [{ stat: 'hpPct', amount: 25, who: (k) => !!BUILDINGS[k] }] },
  { id: 'towerguards', name: 'Radar', icon: '📡', desc: 'Towers and headquarters hit harder and shoot farther.', at: 'castle', levels: 2,
    cost: { wood: 100, gold: 100 }, time: 550, castleLevel: 2,
    effects: [{ stat: 'atk', amount: 2, who: isDefense }, { stat: 'range', amount: 512, who: isDefense }] },
];

export const TECH_INDEX: Record<string, number> = Object.fromEntries(TECHS.map((t, i) => [t.id, i]));
export const TECH_PREFIX = '@tech:';

/** Techs a building can research. */
export function researchesAt(kind: string): TechDef[] {
  return TECHS.filter((t) => t.at === kind);
}

export function techCost(t: TechDef, nextLevel: number): Cost {
  return { wood: t.cost.wood * nextLevel, gold: t.cost.gold * nextLevel };
}

export function isUnitKind(k: string): boolean {
  return k in UNITS;
}
export function isBuildingKind(k: string): boolean {
  return k in BUILDINGS;
}
export function isResourceKind(k: string): boolean {
  return k in RESOURCES;
}

export const PLAYER_COLORS = [0x3b82f6, 0xef4444, 0x22c55e, 0xf59e0b, 0xa855f7, 0x06b6d4];
export const PLAYER_COLOR_NAMES = ['Blue', 'Red', 'Green', 'Gold', 'Purple', 'Teal'];

export const QUICK_CHAT = [
  'Attack!', 'Help me!', 'Defend the base!', 'Nice one!', 'Good game!',
  'Need wood', 'Need oil', 'On my way!', 'Wow!', 'Oops!',
];
export const EMOTES = ['😀', '😂', '😮', '😎', '👍', '🔥', '🪖', '🚁'];
