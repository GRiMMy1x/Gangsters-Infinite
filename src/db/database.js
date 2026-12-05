const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');

const rawDbPath = process.env.DB_PATH || path.join(__dirname, '../../data/gangsters.db');
let dbPath = rawDbPath;
try {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
} catch (_) {
  dbPath = path.join(__dirname, '../../data/gangsters.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

let rawDb = null;
let inTx = false;

function persist() {
  if (!rawDb) return;
  const data = rawDb.export();
  const tmpPath = dbPath + '.tmp';
  fs.writeFileSync(tmpPath, Buffer.from(data));
  fs.renameSync(tmpPath, dbPath);
}

function normalizeParams(params) {
  return params.map((p) => (p === undefined ? null : p));
}

const db = {
  pragma(str) {
    rawDb.run(`PRAGMA ${str};`);
  },
  exec(sql) {
    rawDb.run(sql);
    if (!inTx) persist();
  },
  prepare(sql) {
    return {
      get(...params) {
        const stmt = rawDb.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(normalizeParams(params));
          if (!stmt.step()) return undefined;
          return stmt.getAsObject();
        } finally {
          stmt.free();
        }
      },
      all(...params) {
        const stmt = rawDb.prepare(sql);
        const rows = [];
        try {
          if (params.length > 0) stmt.bind(normalizeParams(params));
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
      run(...params) {
        const stmt = rawDb.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(normalizeParams(params));
          stmt.step();
        } finally {
          stmt.free();
        }
        const idRes = rawDb.exec('SELECT last_insert_rowid() AS id, changes() AS changes');
        const lastInsertRowid = idRes[0]?.values?.[0]?.[0] ?? 0;
        const changes = idRes[0]?.values?.[0]?.[1] ?? 0;
        if (!inTx) persist();
        return { lastInsertRowid, changes };
      },
    };
  },
  transaction(fn) {
    return (...args) => {
      rawDb.run('BEGIN TRANSACTION;');
      inTx = true;
      try {
        const result = fn(...args);
        rawDb.run('COMMIT;');
        inTx = false;
        persist();
        return result;
      } catch (err) {
        inTx = false;
        try {
          rawDb.run('ROLLBACK;');
        } catch (_) {}
        throw err;
      }
    };
  },
};

async function initDatabase() {
  const SQL = await initSqlJs();
  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    rawDb = new SQL.Database(fileBuffer);
  } else {
    rawDb = new SQL.Database();
  }

  db.pragma('foreign_keys = ON');

  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(schema);

  const cityCount = db.prepare('SELECT COUNT(*) AS c FROM cities').get().c;
  if (cityCount === 0) {
    seedInitialData();
  }
}

function seedInitialData() {
  const now = Math.floor(Date.now() / 1000);

  const seed = db.transaction(() => {
    const insertCity = db.prepare(`
      INSERT INTO cities (code, name, description, min_level, travel_cost, gym_multiplier, req_vehicle, req_gear_class, mastery_perk_label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertCity.run('NY', 'New York, NY', 'Five Boroughs starter turf (~5.0 homicides/100k). Where every gangster makes their first bones.', 1, 0, 1.0, null, null, '+1.5% All Attributes');
    insertCity.run('CHI', 'Chicago, IL', 'Windy City south-side rackets and syndicate turf (~19.5 homicides/100k).', 5, 2500, 1.2, 'car', null, '+1.5% All Attributes');
    insertCity.run('PHI', 'Philadelphia, PA', 'Kensington & North Philly street corners (~24.0 homicides/100k).', 10, 5000, 1.4, 'car', null, '+1.5% All Attributes');
    insertCity.run('CLE', 'Cleveland, OH', 'Lake Erie industrial underworld and chop shops (~32.0 homicides/100k).', 15, 9000, 1.6, 'car', null, '+1.5% All Attributes');
    insertCity.run('NOLA', 'New Orleans, LA', 'Bayou smuggling routes and Bourbon Street syndicates (~40.5 homicides/100k).', 22, 15000, 1.85, 'car', null, '+1.5% All Attributes');
    insertCity.run('DT', 'Detroit, MI', 'Motor City underground street racing and heavy iron (~43.5 homicides/100k).', 30, 24000, 2.1, 'car', null, '+1.5% All Attributes');
    insertCity.run('BAL', 'Baltimore, MD', 'Charm City harbor docks and ruthless corner crews (~48.0 homicides/100k).', 40, 35000, 2.35, 'plane', null, '+1.5% All Attributes');
    insertCity.run('STL', 'St. Louis, MO', 'Gateway riverfront warzone and high-stakes hit contracts (~59.5 homicides/100k).', 50, 50000, 2.6, 'plane', null, '+1.5% All Attributes');
    insertCity.run('MEM', 'Memphis, TN', '#1 Most Dangerous U.S. City (~65.5 homicides & 2,500+ violent crimes/100k). Elite kingpin turf.', 65, 75000, 3.0, 'plane', null, '+1.5% All Attributes');

    insertCity.run('RIK', 'Rikers Island, NY', 'Notorious East River prison complex — accessible only in Inmate Gear.', 15, 10000, 1.8, null, 'Inmate Gear', '+1.5% All Attributes');
    insertCity.run('ADX', 'ADX Florence, CO', 'Supermax federal prison in the Rockies — infiltration requires Tactical Gear.', 30, 35000, 2.4, null, 'Tactical Gear', '+1.5% All Attributes');
    insertCity.run('BL', 'The Badlands', 'Lawless wasteland — no Jail, Cage Matches, and Pitbull Racing/Fighting.', 25, 25000, 2.2, null, 'Badlands', '+1.5% All Attributes');
    insertCity.run('LV', 'Las Vegas, NV', 'Neon casino empire, high-roller tables, and Lucky\'s Hideout.', 35, 40000, 2.5, 'car', null, '+1.5% All Attributes');
    insertCity.run('PAST', '1920s Prohibition', 'Black-and-white roaring twenties underworld via OG Time Travel.', 40, 0, 2.8, null, 'OG Gear', '+1.5% All Attributes');

    const insertHouse = db.prepare('INSERT INTO houses (name, max_awake, price, description) VALUES (?, ?, ?, ?)');
    insertHouse.run('Cardboard Shack', 100, 0, 'Drafty alley shelter.');
    insertHouse.run('Basement Apartment', 150, 5000, 'Cramped studio near the docks.');
    insertHouse.run('Brick Rowhouse', 225, 25000, 'Solid Brooklyn brownstone.');
    insertHouse.run('Suburban Colonial', 325, 100000, 'Quiet hideout with a two-car garage.');
    insertHouse.run('Penthouse Suite', 425, 450000, 'Skyline views and private security.');
    insertHouse.run('Godfather Compound', 500, 1500000, 'Fortified estate built for a Boss.');
    insertHouse.run('Kingpin Private Island', 750, 5000000, 'Ultimate luxury estate for elite gangsters.');

    const insertJob = db.prepare('INSERT INTO jobs (title, company, min_level, min_stats, daily_pay, str_gain, def_gain, spd_gain) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    insertJob.run('Dock Runner', 'Hudson Waterfront Co.', 1, 0, 1500, 1, 0.5, 1);
    insertJob.run('Numbers Collector', 'Local Bookie', 3, 40, 4500, 1.5, 1, 2);
    insertJob.run('Club Bouncer', 'Velvet Lounge', 7, 120, 12000, 4, 3, 1);
    insertJob.run('Chop Shop Mechanic', 'Motor City Customs', 12, 300, 28000, 3, 2, 6);
    insertJob.run('Syndicate Enforcer', 'Five Families', 20, 750, 65000, 8, 8, 5);
    insertJob.run('Memphis Cartel Boss', 'Bluff City Syndicate', 50, 2500, 200000, 15, 15, 16);

    const insRacket = db.prepare('INSERT INTO racket_types (name, description, min_level, base_cost, hourly_income) VALUES (?, ?, ?, ?, ?)');
    insRacket.run('Corner Bodega Front', 'Launders small bills through late-night neighborhood sales.', 1, 8000, 600);
    insRacket.run('Underground Fight Club', 'Takes a cut from back-alley bare-knuckle wagers.', 5, 25000, 2000);
    insRacket.run('Interstate Chop Shop', 'Strips stolen luxury rides and ships parts overseas.', 12, 75000, 6500);
    insRacket.run('Riverboat High-Stakes Casino', 'Floating poker & dice parlor out of state jurisdiction.', 22, 220000, 20000);
    insRacket.run('Armored Freight Logistics', 'Controls port containers and untaxed contraband routes.', 35, 650000, 62000);
    insRacket.run('Memphis Offshore Reserve', 'Private syndicate clearinghouse for top-tier bosses.', 50, 1800000, 185000);

    const insItem = db.prepare(`
      INSERT INTO items (name, category, shop_type, description, buy_price, sell_price, point_price, city_id, str_mod, def_mod, spd_mod, effect_type, effect_value, gear_class)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insItem.run('Crowbar', 'weapon', 'gun_store', 'Heavy steel prying bar.', 450, 225, 0, null, 12, 0, 0, null, 0, null);
    insItem.run('.38 Revolver', 'weapon', 'gun_store', 'Reliable six-shooter.', 1800, 900, 0, null, 28, 0, 0, null, 0, null);
    insItem.run('Sawed-Off Shotgun', 'weapon', 'gun_store', 'Close-range street sweeper.', 7500, 3750, 0, null, 60, 0, 0, null, 0, null);
    insItem.run('AK-47 Assault Rifle', 'weapon', 'gun_store', 'Syndicate automatic firepower.', 28000, 14000, 0, null, 130, 0, 0, null, 0, null);
    insItem.run('Heavy Barret .50', 'weapon', 'gun_store', 'Armor-piercing long rifle.', 95000, 47500, 0, null, 260, 0, 0, null, 0, null);

    insItem.run('Padded Jacket', 'armor', 'gun_store', 'Basic street protection.', 600, 300, 0, null, 0, 14, 0, null, 0, null);
    insItem.run('Kevlar Vest', 'armor', 'gun_store', 'Stops handgun rounds.', 4500, 2250, 0, null, 0, 42, 0, null, 0, null);
    insItem.run('Ballistic Trenchcoat', 'armor', 'gun_store', 'Tailored Kevlar lining.', 22000, 11000, 0, null, 0, 105, 0, null, 0, null);
    insItem.run('Riot Plate Armor', 'armor', 'gun_store', 'Heavy tactical plating.', 85000, 42500, 0, null, 0, 220, 0, null, 0, null);

    insItem.run('Beat-Up Sedan', 'vehicle', 'car_lot', 'Four-door sedan that unlocks cross-city highway travel.', 1200, 600, 0, null, 0, 0, 18, 'car', 0, null);
    insItem.run('Muscle Coupe', 'vehicle', 'car_lot', 'V8 street racer built for Detroit.', 9500, 4750, 0, null, 0, 0, 55, 'car', 0, null);
    insItem.run('Armored Limo', 'vehicle', 'car_lot', 'Bulletproof executive transport.', 45000, 22500, 0, null, 0, 40, 110, 'car', 0, null);
    insItem.run('Cessna Private Plane', 'vehicle', 'car_lot', 'Unlocks flights to Baltimore, St. Louis & Memphis.', 120000, 60000, 0, null, 0, 0, 210, 'plane', 0, null);
    insItem.run('Race Chip', 'gadget', 'car_lot', 'Detroit Speed Shop ECU tune (+35 Speed).', 15000, 7500, 0, null, 0, 0, 35, 'speed_mod', 35, null);
    insItem.run('Turbo Engine', 'gadget', 'car_lot', 'Twin-scroll boost (+75 Speed).', 42000, 21000, 0, null, 0, 0, 75, 'speed_mod', 75, null);
    insItem.run('Twin-Turbo Kit', 'gadget', 'car_lot', 'Explosive quarter-mile boost (+120 Speed).', 88000, 44000, 0, null, 0, 0, 120, 'speed_mod', 120, null);

    insItem.run('Discounted Piece', 'weapon', 'pawn_shop', 'Pawned street pistol at half price.', 900, 450, 0, null, 22, 0, 0, null, 0, null);
    insItem.run('Secondhand Vest', 'armor', 'pawn_shop', 'Slightly used Kevlar vest.', 2200, 1100, 0, null, 0, 32, 0, null, 0, null);
    insItem.run('Tear Gas', 'special', 'pawn_shop', 'Throw at a rival\'s guard dog to knock them both out!', 15000, 7500, 0, null, 0, 0, 0, 'tear_gas', 1, null);
    insItem.run('Frag Grenade', 'special', 'pawn_shop', 'Toss into The Infinite Times to rattle the press!', 25000, 12500, 0, null, 0, 0, 0, 'frag_grenade', 1, null);
    insItem.run('Dirty Bomb Kit', 'special', 'pawn_shop', 'Plant an active Dirty Bomb in your current city!', 60000, 30000, 0, null, 0, 0, 0, 'dirty_bomb_kit', 1, null);

    insItem.run('Pain Killers', 'drug', 'pharmacy', 'Increase your Health by +250.', 800, 400, 0, null, 0, 0, 0, 'pain_killers', 250, null);
    insItem.run('No-Doze', 'drug', 'pharmacy', 'Increases your Awake by +25 for Gym training.', 1200, 600, 0, null, 0, 0, 0, 'no_doze', 25, null);
    insItem.run('Steroids', 'drug', 'pharmacy', 'Increase your Strength by +25% for 15 minutes.', 4500, 2250, 0, null, 0, 0, 0, 'steroids', 25, null);
    insItem.run('Cocaine', 'drug', 'pharmacy', 'Increase your Speed by +30% for 15 minutes.', 5500, 2750, 0, null, 0, 0, 0, 'cocaine', 30, null);
    insItem.run('PCP', 'drug', 'pharmacy', 'Increase your Defense by +25% for 15 minutes.', 5000, 2500, 0, null, 0, 0, 0, 'pcp', 25, null);
    insItem.run('Birth Control', 'medical', 'pharmacy', 'Prevents pregnancy for 7 days.', 3000, 1500, 0, null, 0, 0, 0, 'birth_control', 7, null);

    insItem.run('Weed Seeds', 'seed', 'shady_stranger', 'Plant on Infinite Realty land to harvest crops (RM required).', 2500, 1250, 0, null, 0, 0, 0, 'weed_seed', 1, null);
    insItem.run('Plutonium', 'special', 'shady_stranger', 'Powers OG Gear Time Travel back to the 1920s for 15 mins.', 500000, 250000, 0, null, 0, 0, 0, 'plutonium', 1, null);

    // 12 Special Gear Classes
    insItem.run('Sniper Rifle', 'weapon', 'gun_store', 'Long-range precision rifle. [Sniper Set]', 35000, 17500, 15, null, 145, 0, 20, null, 0, 'Sniper Gear');
    insItem.run('Silenced Pistol', 'weapon', 'gun_store', 'Suppressed backup sidearm. [Sniper Set]', 18000, 9000, 8, null, 85, 0, 15, null, 0, 'Sniper Gear');
    insItem.run('Ghillie Suit', 'armor', 'gun_store', 'Camouflaged sniper concealment. [Sniper Set]', 24000, 12000, 10, null, 0, 110, 25, null, 0, 'Sniper Gear');
    insItem.run('GPS', 'gadget', 'gun_store', 'Satellite target tracker. [Sniper Set]', 12000, 6000, 5, null, 0, 0, 40, null, 0, 'Sniper Gear');
    insItem.run('Black-Hawk', 'vehicle', 'car_lot', 'Stealth tactical helicopter. [Sniper Set]', 150000, 75000, 35, null, 0, 50, 240, 'plane', 0, 'Sniper Gear');

    insItem.run('Katana', 'weapon', 'gun_store', 'Razor-sharp folded steel blade. [Ninja Set]', 32000, 16000, 15, null, 140, 0, 45, null, 0, 'Ninja Gear');
    insItem.run('Throwing Stars', 'weapon', 'gun_store', 'Silent shuriken volley. [Ninja Set]', 14000, 7000, 8, null, 75, 0, 35, null, 0, 'Ninja Gear');
    insItem.run('Ninja Gi', 'armor', 'gun_store', 'Shadow-woven martial uniform. [Ninja Set]', 20000, 10000, 10, null, 0, 95, 50, null, 0, 'Ninja Gear');
    insItem.run('Grappling Hook', 'gadget', 'gun_store', 'Scale prison walls silently. [Ninja Set]', 9000, 4500, 5, null, 0, 0, 45, null, 0, 'Ninja Gear');
    insItem.run('Ninja', 'vehicle', 'car_lot', 'Sportbike built for silent escapes. [Ninja Set]', 65000, 32500, 20, null, 0, 0, 220, 'car', 0, 'Ninja Gear');

    insItem.run('Dynamite', 'weapon', 'gun_store', 'Blasts vault doors wide open. [Thief Set]', 26000, 13000, 12, null, 125, 0, 10, null, 0, 'Thief Gear');
    insItem.run('Crow Bar', 'weapon', 'gun_store', 'Hardened jimmy bar. [Thief Set]', 8000, 4000, 5, null, 60, 0, 15, null, 0, 'Thief Gear');
    insItem.run('Flash Light', 'gadget', 'gun_store', 'Tactical night-vision beam. [Thief Set]', 4000, 2000, 3, null, 0, 10, 25, null, 0, 'Thief Gear');
    insItem.run('Thief Mask', 'armor', 'gun_store', 'Black balaclava mask. [Thief Set]', 12000, 6000, 6, null, 0, 75, 30, null, 0, 'Thief Gear');
    insItem.run('Van', 'vehicle', 'car_lot', 'Unmarked getaway cargo van. [Thief Set]', 28000, 14000, 12, null, 0, 35, 130, 'car', 0, 'Thief Gear');

    insItem.run('Enforcer Badge', 'gadget', 'gun_store', 'Official badge to arrest Most Wanted gangsters. [Enforcer Set]', 15000, 7500, 10, null, 20, 40, 20, null, 0, 'Enforcer Gear');
    insItem.run('Interceptor Cruiser', 'vehicle', 'car_lot', 'High-speed pursuit cruiser with sirens. [Enforcer Set]', 35000, 17500, 15, null, 0, 45, 165, 'car', 0, 'Enforcer Gear');

    insItem.run('Switch Blade', 'weapon', 'gun_store', 'Spring-loaded pocket blade. [Outlaw Set]', 4500, 2250, 4, null, 45, 0, 15, null, 0, 'Outlaw Gear');
    insItem.run('Brass Knuckles', 'weapon', 'gun_store', 'Heavy iron knuckles. [Outlaw Set]', 3500, 1750, 4, null, 40, 0, 10, null, 0, 'Outlaw Gear');
    insItem.run('Leather Jacket', 'armor', 'gun_store', 'Road-worn biker leather. [Outlaw Set]', 6000, 3000, 5, null, 0, 50, 10, null, 0, 'Outlaw Gear');
    insItem.run('Biker Helmet', 'gadget', 'gun_store', 'Matte black Badlands helmet. [Outlaw Set]', 4000, 2000, 4, null, 0, 35, 15, null, 0, 'Outlaw Gear');
    insItem.run('Chopper', 'vehicle', 'car_lot', 'Custom V-twin Badlands chopper. [Outlaw/Archangel Set]', 45000, 22500, 18, null, 0, 15, 185, 'car', 0, 'Outlaw Gear');

    insItem.run('Flame Thrower', 'weapon', 'gun_store', 'Incendiary Badlands terror. [Archangel Set]', 85000, 42500, 25, null, 195, 0, 10, null, 0, 'Archangel Gear');
    insItem.run('Death Saw', 'weapon', 'gun_store', 'Motorized rotary blade. [Archangel Set]', 55000, 27500, 18, null, 140, 0, 15, null, 0, 'Archangel Gear');
    insItem.run('Death Helmet', 'armor', 'gun_store', 'Skull-plated Badlands helm. [Archangel Set]', 48000, 24000, 16, null, 0, 145, 15, null, 0, 'Archangel Gear');
    insItem.run('Gas Mask', 'gadget', 'gun_store', 'Filters smoke and tear gas. [Archangel Set]', 22000, 11000, 10, null, 0, 65, 20, null, 0, 'Archangel Gear');

    insItem.run('Gold-Head Cane', 'weapon', 'gun_store', 'Weighted mahogany boss cane. [Kingpin Set]', 25000, 12500, 12, null, 65, 0, 10, null, 0, 'Kingpin Gear');
    insItem.run('Venom Stiletto', 'weapon', 'gun_store', 'Concealed engraved stiletto. [Kingpin Set]', 12000, 6000, 6, null, 55, 0, 25, null, 0, 'Kingpin Gear');
    insItem.run('Silk Fedora', 'armor', 'gun_store', 'Tailored syndicate boss hat. [Kingpin Set]', 18000, 9000, 8, null, 0, 55, 15, null, 0, 'Kingpin Gear');
    insItem.run('Platinum Signet', 'gadget', 'gun_store', 'Heavy syndicate ring. [Kingpin Set]', 15000, 7500, 8, null, 15, 25, 15, null, 0, 'Kingpin Gear');
    insItem.run('Executive Maybach', 'vehicle', 'car_lot', 'Chauffeured luxury flagship. [Kingpin Set]', 90000, 45000, 25, null, 0, 40, 150, 'car', 0, 'Kingpin Gear');

    insItem.run('Twin Tommy Guns', 'weapon', 'gun_store', 'Dual Chicago Typewriters. [OG Set]', 140000, 70000, 35, null, 250, 0, 25, null, 0, 'OG Gear');
    insItem.run('Derringer', 'weapon', 'gun_store', '1920s vest-pocket pistol. [OG Set]', 45000, 22500, 15, null, 115, 0, 30, null, 0, 'OG Gear');
    insItem.run('Don Hat', 'armor', 'gun_store', 'Classic pinstripe Boss fedora. [OG Set]', 65000, 32500, 20, null, 0, 150, 20, null, 0, 'OG Gear');
    insItem.run('Lucky Dollar', 'gadget', 'gun_store', '1921 silver peace dollar. [OG Set]', 50000, 25000, 18, null, 30, 30, 30, null, 0, 'OG Gear');
    insItem.run('The Getaway', 'vehicle', 'car_lot', '1928 V8 speakeasy coupe. [OG Set]', 160000, 80000, 35, null, 0, 60, 230, 'car', 0, 'OG Gear');

    insItem.run('Shiv', 'weapon', 'pawn_shop', 'Sharpened yard shank. [Inmate Set]', 3000, 1500, 4, null, 55, 0, 20, null, 0, 'Inmate Gear');
    insItem.run('Nail Knuckles', 'weapon', 'pawn_shop', 'Spiked yard-fight knuckles. [Inmate Set]', 4500, 2250, 5, null, 65, 0, 15, null, 0, 'Inmate Gear');
    insItem.run('Jump Suit', 'armor', 'pawn_shop', 'Orange Rikers Island fatigues. [Inmate Set]', 5000, 2500, 5, null, 0, 60, 15, null, 0, 'Inmate Gear');
    insItem.run('Prison Tray', 'gadget', 'pawn_shop', 'Steel cafeteria shield. [Inmate Set]', 2500, 1250, 3, null, 10, 45, 5, null, 0, 'Inmate Gear');
    insItem.run('Prison Bus', 'vehicle', 'car_lot', 'Armored inmate transport bus. [Inmate Set]', 55000, 27500, 18, null, 0, 90, 140, 'car', 0, 'Inmate Gear');

    insItem.run('Breach Carbine', 'weapon', 'gun_store', 'Short-barrel tactical rifle. [Tactical Set]', 48000, 24000, 18, null, 155, 0, 25, null, 0, 'Tactical Gear');
    insItem.run('Combat Knife', 'weapon', 'gun_store', 'Serrated titanium blade. [Tactical Set]', 22000, 11000, 10, null, 95, 0, 30, null, 0, 'Tactical Gear');
    insItem.run('Ballistic Breacher Suit', 'armor', 'gun_store', 'Reinforced ceramic tactical rig. [Tactical Set]', 35000, 17500, 14, null, 0, 125, 30, null, 0, 'Tactical Gear');
    insItem.run('Thermal Goggles', 'gadget', 'gun_store', 'Night-ops thermal optic for ADX Florence. [Tactical Set]', 28000, 14000, 12, null, 0, 40, 35, null, 0, 'Tactical Gear');
    insItem.run('Armored APC', 'vehicle', 'car_lot', 'Heavy tactical assault vehicle. [Tactical Set]', 130000, 65000, 30, null, 0, 45, 250, 'car', 0, 'Tactical Gear');

    insItem.run('Cattle Bolt Gun', 'weapon', 'gun_store', 'Pneumatic cartel executioner tool. [Cartel Set]', 165000, 82500, 40, null, 280, 0, 30, null, 0, 'Cartel Gear');
    insItem.run('Gold Plated 1911', 'weapon', 'gun_store', 'Engraved cartel sidearm. [Cartel Set]', 95000, 47500, 25, null, 175, 0, 35, null, 0, 'Cartel Gear');
    insItem.run('Horse Shoe Teko', 'armor', 'gun_store', 'Reinforced cartel vest. [Cartel Set]', 120000, 60000, 30, null, 0, 210, 25, null, 0, 'Cartel Gear');
    insItem.run('Three Prime Dice', 'gadget', 'gun_store', 'Loaded cartel lucky dice. [Cartel Set]', 60000, 30000, 20, null, 40, 40, 50, null, 0, 'Cartel Gear');
    insItem.run('Ripsaw', 'vehicle', 'car_lot', 'Tracked luxury off-road tank. [Cartel Set]', 240000, 120000, 45, null, 50, 120, 260, 'car', 0, 'Cartel Gear');

    insItem.run('Mini-Gun', 'weapon', 'gun_store', 'Rotary Gatling cannon. [Apex Set]', 350000, 175000, 60, null, 420, 0, 20, null, 0, 'Apex Gear');
    insItem.run('Golden Eagle', 'weapon', 'gun_store', '24k .50 AE hand cannon. [Apex Set]', 185000, 92500, 40, null, 240, 0, 40, null, 0, 'Apex Gear');
    insItem.run('Full Tactical Armor', 'armor', 'gun_store', 'Full-body ballistic juggernaut suit. [Apex Set]', 320000, 160000, 55, null, 0, 380, 20, null, 0, 'Apex Gear');
    insItem.run('Infinite GT-Z', 'vehicle', 'car_lot', 'Exotic hypercar with twin turbos. [Apex Set]', 500000, 250000, 75, null, 40, 80, 380, 'car', 0, 'Apex Gear');
    insItem.run('Bomb Shelter', 'gadget', 'pawn_shop', 'Protects you from Dirty Bomb blasts!', 200000, 100000, 0, null, 0, 250, 0, 'bomb_shelter', 1, null);

    // 6. Crimes
    const insCrime = db.prepare(`
      INSERT INTO crimes (name, description, nerve_cost, min_level, difficulty, min_cash, max_cash, xp_reward, jail_chance, jail_seconds)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insCrime.run('Pickpocket on Subway', 'Lift loose bills from commuters.', 1, 1, 10, 45, 130, 12, 0.15, 180);
    insCrime.run('Smash & Grab Corner Store', 'Empty the register before the clerk hits the panic button.', 5, 1, 35, 280, 720, 45, 0.25, 300);
    insCrime.run('Boost Luxury Sedan', 'Hotwire a coupe and deliver it to the chop shop.', 10, 3, 85, 950, 2400, 110, 0.28, 300);
    insCrime.run('Hijack Contraband Semi', 'Intercept untaxed goods on the interstate.', 20, 6, 190, 2800, 6800, 260, 0.32, 300);
    insCrime.run('Rob Armored Cash Van', 'Ambush a downtown currency transport.', 50, 12, 480, 9500, 22000, 720, 0.35, 300);
    insCrime.run('Federal Reserve Vault Job', 'Thermite breach into the underground bullion vault.', 100, 22, 1200, 28000, 65000, 1750, 0.38, 300);
    insCrime.run('Syndicate Sovereign Heist', 'Simultaneous multi-city strike on cartel reserve vaults.', 500, 45, 4500, 160000, 380000, 9500, 0.40, 300);

    // 7. 27 Tiered City Syndicate Operations
    const insOp = db.prepare(`
      INSERT INTO city_operations (city_id, tier, name, description, energy_cost, min_cash, max_cash, xp_reward, mastery_step, drop_item_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const cityOps = [
      [1, 1, 'Harbor Container Skim', 'Lift untaxed crates off Pier 11 in Brooklyn.', 10, 600, 1400, 45, 25, 'Crowbar'],
      [1, 2, 'Diamond District Courier Hit', 'Intercept a courier bag on 47th Street.', 15, 1500, 3200, 90, 20, 'Pain Killers'],
      [1, 3, 'Five Families Tribute Run', 'Collect protection envelopes across Little Italy.', 20, 3000, 6000, 160, 20, 'Kevlar Vest'],
      [2, 1, 'South Side Bookie Shake', 'Audit an unauthorized sportsbook on the South Side.', 12, 2200, 4800, 130, 25, 'No-Doze'],
      [2, 2, 'Rail Yard Hijack', 'Divert a freight car full of imported electronics.', 18, 5200, 10500, 240, 20, 'Thief Mask'],
      [2, 3, 'Gold Coast Penthouse Heist', 'Crack a lakeside safe during a charity gala.', 25, 11000, 22000, 420, 20, 'Muscle Coupe'],
      [3, 1, 'Kensington Warehouse Raid', 'Clear out a rival stash house before dawn.', 15, 4500, 9200, 280, 25, 'Sawed-Off Shotgun'],
      [3, 2, 'Delaware River Smuggling Run', 'Bring speedboats up the river under fog cover.', 22, 10000, 19500, 480, 20, 'Steroids'],
      [3, 3, 'City Hall Bribe Intercept', 'Seize a slush-fund briefcase from corrupt officials.', 30, 20000, 38000, 780, 20, 'Sniper Rifle'],
      [4, 1, 'Flats Steel Mill Extortion', 'Lock down union shipping contracts on the Cuyahoga.', 18, 8500, 17000, 520, 25, 'Ballistic Trenchcoat'],
      [4, 2, 'Lakefront Chop Shop Blitz', 'Boost four luxury SUVs in a single night.', 25, 18000, 34000, 880, 20, 'Race Chip'],
      [4, 3, 'Federal Reserve Coin Van', 'Intercept a bullion shipment heading to I-90.', 35, 36000, 68000, 1400, 20, 'Katana'],
      [5, 1, 'Bourbon Street Club Shakedown', 'Take over bar skimming along the French Quarter.', 20, 15000, 29000, 950, 25, 'Cocaine'],
      [5, 2, 'Bayou Airboat Drop', 'Retrieve waterproof contraband crates from the swamp.', 28, 32000, 62000, 1550, 20, 'Venom Stiletto'],
      [5, 3, 'Port of NOLA Container Seizure', 'Hijack an entire bonded cargo manifest.', 38, 65000, 120000, 2400, 20, 'Armored Limo'],
      [6, 1, '8 Mile Underground Pink-Slip', 'Run high-stakes midnight street sprints.', 22, 26000, 50000, 1650, 25, 'Turbo Engine'],
      [6, 2, 'Ambassador Bridge Convoy', 'Intercept cross-border contraband shipments.', 32, 55000, 105000, 2600, 20, 'Dynamite'],
      [6, 3, 'Motor City Armory Raid', 'Breach a private military surplus depot.', 42, 110000, 210000, 4100, 20, 'AK-47 Assault Rifle'],
      [7, 1, 'Inner Harbor Pier Extortion', 'Control crane manifests at the container docks.', 25, 45000, 88000, 2800, 25, 'Tear Gas'],
      [7, 2, 'Fells Point Smuggling Ring', 'Coordinate midnight speedboat offloads.', 35, 92000, 175000, 4400, 20, 'Riot Plate Armor'],
      [7, 3, 'Chesapeake Syndicate Vault', 'Crack the regional cartel clearinghouse.', 48, 185000, 340000, 6800, 20, 'Heavy Barret .50'],
      [8, 1, 'Mississippi Riverboat Skim', 'Rig the high-limit tables on the riverfront.', 28, 75000, 145000, 4500, 25, 'PCP'],
      [8, 2, 'East Riverfront Foundry Heist', 'Hijack precious metal shipments off the rail line.', 40, 155000, 290000, 7200, 20, 'Frag Grenade'],
      [8, 3, 'Gateway Cartel Summit Ambush', 'Hit a rival syndicate meeting and seize the war chest.', 55, 310000, 580000, 11000, 20, 'Twin Tommy Guns'],
      [9, 1, 'Beale Street Syndicate Takeover', 'Enforce tribute across Memphis nightlife.', 32, 130000, 250000, 7500, 25, 'Gold Plated 1911'],
      [9, 2, 'Bluff City Air-Cargo Heist', 'Intercept a private tarmac bullion transfer.', 45, 270000, 510000, 12000, 20, 'Golden Eagle'],
      [9, 3, 'Memphis Kingpin Throne Siege', 'Crush the final cartel stronghold in the #1 crime city.', 60, 550000, 1050000, 18500, 20, 'Mini-Gun'],
    ];
    for (const op of cityOps) {
      insOp.run(...op);
    }

    // 8. Stocks
    const insStock = db.prepare(`
      INSERT INTO stocks (ticker, name, sector, current_price, prev_price, min_price, max_price, volatility, last_tick_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insStock.run('NYW', 'New York Waterfront Holdings', 'Shipping', 120, 114, 25, 1800, 0.08, now);
    insStock.run('INF', 'The Infinite Times Publishing', 'Media', 85, 88, 20, 1200, 0.06, now);
    insStock.run('DTM', 'Detroit Motor Syndicate', 'Automotive', 310, 295, 50, 3200, 0.10, now);
    insStock.run('STL', 'St. Louis Riverfront Gaming', 'Gambling', 540, 560, 90, 4800, 0.12, now);
    insStock.run('LVC', 'Las Vegas Casino Corp', 'Entertainment', 920, 880, 150, 7500, 0.14, now);
    insStock.run('MEM', 'Memphis Bluff City Arms', 'Defense', 1480, 1420, 250, 9500, 0.11, now);

    // 9. Gangs & Clean, Realistic Accounts
    const jamGang = db.prepare(`
      INSERT INTO gangs (name, tag, description, banner_text, leader_id, vault_cash, vault_points, respect, created_at)
      VALUES ('Infinite Syndicate', 'JAM', 'Ruling the streets from New York to Memphis.', 'GANGSTERS INFINITE', 1, 250000, 250, 120, ?)
    `).run(now);
    const jamId = jamGang.lastInsertRowid;

    const grimmyHash = bcrypt.hashSync('grimmy123', 10);
    const adminHash = bcrypt.hashSync('admin123', 10);
    const botHash = bcrypt.hashSync('bot-locked-' + now, 8);

    const insUser = db.prepare(`
      INSERT INTO users (
        username, email, password_hash, gender, avatar_url, bio, is_admin, is_npc, bot_type,
        level, xp, cash, has_bank, bank_cash, points, referral_points, referral_code,
        city_id, gang_id, gang_rank, house_id, energy, max_energy, nerve, max_nerve, awake, max_awake, hp, max_hp,
        wanted_stars, active_gear_class, wars_won, fist_fights_won, mugs_count, bounties_collected,
        last_rollover_at, last_regen_at, last_active_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insStats = db.prepare('INSERT INTO user_stats (user_id, strength, defense, speed) VALUES (?, ?, ?, ?)');

    const grimmyRes = insUser.run(
      'GRiMMy', 'grimmy@gangstersinfinite.local', grimmyHash, 'Male', '/img/grimmy-avatar.svg',
      'Rising kingpin in Gangsters Infinite.', 1, 0, null,
      50, 0, 250000, 1, 1000000, 500, 5, 'GRIMMY50',
      1, jamId, 'Gang Boss', 4, 150, 150, 75, 75, 325, 325, 1250, 1250,
      0, 'Default Gear', 0, 0, 0, 0,
      now, now, now, now
    );
    const grimmyId = grimmyRes.lastInsertRowid;
    insStats.run(grimmyId, 450, 420, 440);
    db.prepare('UPDATE gangs SET leader_id = ? WHERE id = ?').run(grimmyId, jamId);

    const allItems = db.prepare('SELECT id, name FROM items').all();
    const findId = (n) => allItems.find((i) => i.name === n)?.id || null;
    const insInv = db.prepare('INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, 1, 0)');
    for (const nm of ['AK-47 Assault Rifle', 'Sawed-Off Shotgun', 'Ballistic Trenchcoat', 'Muscle Coupe', 'Pain Killers', 'No-Doze']) {
      const id = findId(nm);
      if (id) insInv.run(grimmyId, id);
    }
    db.prepare('UPDATE users SET primary_weapon_id = ?, secondary_weapon_id = ?, armor_id = ?, vehicle_id = ? WHERE id = ?')
      .run(findId('AK-47 Assault Rifle'), findId('Sawed-Off Shotgun'), findId('Ballistic Trenchcoat'), findId('Muscle Coupe'), grimmyId);

    const adminRes = insUser.run(
      'admin', 'admin@gangstersinfinite.local', adminHash, 'Male', '/img/grimmy-avatar.svg',
      'Staff Administrator', 1, 0, null,
      25, 0, 100000, 1, 500000, 250, 0, 'ADMIN001',
      1, null, 'Recruit', 3, 125, 125, 50, 50, 225, 225, 875, 875,
      0, 'Default Gear', 0, 0, 0, 0,
      now, now, now, now
    );
    insStats.run(adminRes.lastInsertRowid, 220, 210, 215);

    const kingRes = insUser.run(
      'Victor Vance', 'victor@npc.local', botHash, 'Male', '/img/grimmy-avatar.svg',
      'Reigning City King', 0, 1, 'throne',
      35, 0, 35000, 0, 0, 50, 0, 'VICTOR01',
      1, null, 'Recruit', 3, 100, 100, 25, 25, 225, 225, 950, 950,
      2, 'Default Gear', 18, 9, 14, 2,
      now, now, now, now
    );
    insStats.run(kingRes.lastInsertRowid, 340, 320, 330);

    const queenRes = insUser.run(
      'Victoria Sterling', 'victoria@npc.local', botHash, 'Female', '/img/grimmy-avatar.svg',
      'Reigning City Queen', 0, 1, 'throne',
      32, 0, 30000, 0, 0, 50, 0, 'VICTORIA1',
      1, null, 'Recruit', 3, 100, 100, 25, 25, 225, 225, 880, 880,
      1, 'Default Gear', 14, 7, 11, 1,
      now, now, now, now
    );
    insStats.run(queenRes.lastInsertRowid, 310, 295, 315);

    const citiesAll = db.prepare('SELECT id FROM cities').all();
    const insThrone = db.prepare('INSERT INTO city_thrones (city_id, role, user_id, crowned_at) VALUES (?, ?, ?, ?)');
    for (const c of citiesAll) {
      insThrone.run(c.id, 'king', kingRes.lastInsertRowid, now);
      insThrone.run(c.id, 'queen', queenRes.lastInsertRowid, now);
    }

    const hitlistKingpins = [
      { name: 'Sal "Two-Tone" Rizzo', level: 3, city: 1, hp: 180, str: 22, def: 18, spd: 20, bounty: 5000, drop: null },
      { name: 'Vinnie "Crowbar" Castellano', level: 6, city: 1, hp: 320, str: 58, def: 52, spd: 45, bounty: 10000, drop: 'Crow Bar' },
      { name: 'Dante "Ghost" Moretti', level: 10, city: 2, hp: 450, str: 95, def: 85, spd: 120, bounty: 18000, drop: 'Thief Mask' },
      { name: 'Elena "Deadeye" Vance', level: 15, city: 3, hp: 620, str: 165, def: 130, spd: 175, bounty: 30000, drop: 'Sniper Rifle' },
      { name: 'Kenji "Kuro" Takahashi', level: 20, city: 4, hp: 740, str: 210, def: 185, spd: 240, bounty: 40000, drop: 'Katana' },
      { name: 'Carmela "Viper" Russo', level: 26, city: 5, hp: 880, str: 260, def: 230, spd: 270, bounty: 55000, drop: 'Venom Stiletto' },
      { name: 'Marcus "Wrench" Kowalski', level: 32, city: 6, hp: 1050, str: 320, def: 290, spd: 310, bounty: 70000, drop: 'Twin-Turbo Kit' },
      { name: 'Tasha "Harbor" Brooks', level: 40, city: 7, hp: 1250, str: 390, def: 350, spd: 410, bounty: 90000, drop: 'Tear Gas' },
      { name: 'Viktor "Iron" Volkov', level: 48, city: 8, hp: 1500, str: 480, def: 440, spd: 500, bounty: 125000, drop: 'Frag Grenade' },
      { name: 'Hector "El Lobo" Salazar', level: 56, city: 9, hp: 1800, str: 580, def: 540, spd: 560, bounty: 160000, drop: 'Gold Plated 1911' },
      { name: 'Silas "The Reaper" Graves', level: 64, city: 12, hp: 2300, str: 760, def: 710, spd: 740, bounty: 220000, drop: 'Flame Thrower' },
      { name: 'Don Lorenzo Bellini', level: 75, city: 9, hp: 3100, str: 1050, def: 980, spd: 1020, bounty: 350000, drop: 'Mini-Gun' },
    ];

    const insBounty = db.prepare(`
      INSERT INTO bounties (target_id, placed_by_id, amount, anonymous, reason, created_at)
      VALUES (?, ?, ?, 1, ?, ?)
    `);

    for (const b of hitlistKingpins) {
      const br = insUser.run(
        b.name, `${b.name.toLowerCase().replace(/[^a-z0-9]/g, '')}@kingpin.local`, botHash, 'Male', '/img/grimmy-avatar.svg',
        `Most Wanted Kingpin${b.drop ? ' — Signature Drop: ' + b.drop : ''}`, 0, 1, 'hitlist_bot',
        b.level, 0, b.bounty, 0, 0, 25, 0, 'KP' + Math.floor(Math.random() * 90000 + 10000),
        b.city, null, 'Recruit', 1, 100, 100, 25, 25, 100, 100, b.hp, b.hp,
        12, 'Outlaw Gear', 0, 0, 0, 0,
        now, now, now, now
      );
      insStats.run(br.lastInsertRowid, b.str, b.def, b.spd);
      insBounty.run(br.lastInsertRowid, adminRes.lastInsertRowid, b.bounty, `Most Wanted Contract${b.drop ? ' (Drops ' + b.drop + ')' : ''}`, now);
    }

    const insTerr = db.prepare('INSERT INTO territories (city_id, name, daily_income, defense_bonus) VALUES (?, ?, ?, ?)');
    insTerr.run(1, 'Brooklyn Waterfront Pier', 15000, 15);
    insTerr.run(2, 'South Side Distribution Hub', 28000, 25);
    insTerr.run(3, 'Kensington Ave Corner', 42000, 35);
    insTerr.run(4, 'Flats Industrial Docks', 60000, 50);
    insTerr.run(5, 'French Quarter Speakeasy', 85000, 65);
    insTerr.run(6, '8 Mile Chop Shop', 115000, 80);
    insTerr.run(7, 'Inner Harbor Smuggling Slip', 150000, 100);
    insTerr.run(8, 'East Riverfront Foundry', 200000, 130);
    insTerr.run(9, 'Beale Street Kingpin Vault', 320000, 175);

    const streetMobs = [
      { name: 'Marco_Docks', level: 2, city: 1, hp: 520, str: 22, def: 18, spd: 20, cash: 4200, stars: 2, jail: 0, reason: '', w: 'Crowbar', a: 'Padded Jacket', v: 'Beat-Up Sedan' },
      { name: 'Rico_Spades', level: 4, city: 1, hp: 580, str: 36, def: 30, spd: 34, cash: 8500, stars: 11, jail: 0, reason: '', w: '.38 Revolver', a: 'Kevlar Vest', v: 'Beat-Up Sedan' },
      { name: 'Bobby_Knuckles', level: 6, city: 2, hp: 640, str: 55, def: 48, spd: 52, cash: 14000, stars: 0, jail: now + 420, reason: 'Caught hotwiring a Muscle Coupe', w: 'Brass Knuckles', a: 'Leather Jacket', v: 'Chopper' },
      { name: 'Tommy_Salami', level: 10, city: 3, hp: 720, str: 85, def: 78, spd: 82, cash: 22000, stars: 4, jail: 0, reason: '', w: 'Sawed-Off Shotgun', a: 'Kevlar Vest', v: 'Muscle Coupe' },
      { name: 'Louie_Cuyahoga', level: 15, city: 4, hp: 820, str: 135, def: 125, spd: 120, cash: 36000, stars: 12, jail: 0, reason: '', w: 'AK-47 Assault Rifle', a: 'Ballistic Trenchcoat', v: 'Armored Limo' },
      { name: 'Bayou_Boudreaux', level: 22, city: 5, hp: 900, str: 180, def: 165, spd: 175, cash: 48000, stars: 0, jail: now + 360, reason: 'Busted running untaxed whiskey', w: 'Sniper Rifle', a: 'Ghillie Suit', v: 'Muscle Coupe' },
      { name: 'MotorCity_Mac', level: 30, city: 6, hp: 980, str: 235, def: 210, spd: 245, cash: 62000, stars: 6, jail: 0, reason: '', w: 'Dynamite', a: 'Thief Mask', v: 'Van' },
      { name: 'Bmore_Stringer', level: 40, city: 7, hp: 1080, str: 290, def: 270, spd: 310, cash: 85000, stars: 3, jail: 0, reason: '', w: 'Twin Tommy Guns', a: 'Don Hat', v: 'The Getaway' },
      { name: 'Gateway_Gino', level: 50, city: 8, hp: 1200, str: 360, def: 340, spd: 350, cash: 115000, stars: 0, jail: now + 480, reason: 'Caught cracking a riverboat safe', w: 'Cattle Bolt Gun', a: 'Horse Shoe Teko', v: 'Ripsaw' },
      { name: 'BluffCity_Boss', level: 65, city: 9, hp: 1750, str: 740, def: 690, spd: 720, cash: 310000, stars: 8, jail: 0, reason: '', w: 'Golden Eagle', a: 'Full Tactical Armor', v: 'Infinite GT-Z' },
    ];

    const mobIds = [];
    for (const m of streetMobs) {
      const mr = insUser.run(
        m.name, `${m.name.toLowerCase()}@mob.local`, botHash, 'Male', '/img/grimmy-avatar.svg',
        `Street enforcer operating in city #${m.city}.`, 0, 1, 'street_mob',
        m.level, 0, m.cash, 0, 0, 40, 0, 'MOB' + Math.floor(10000 + Math.random() * 89999),
        m.city, null, 'Recruit', 2, 100, 100, 25, 25, 150, 150, m.hp, m.hp,
        m.stars, 'Default Gear', 4, 2, 3, 0,
        now, now, now, now
      );
      const mid = mr.lastInsertRowid;
      mobIds.push(mid);
      insStats.run(mid, m.str, m.def, m.spd);
      db.prepare('UPDATE users SET jail_until = ?, jail_cell = ?, jail_reason = ?, primary_weapon_id = ?, armor_id = ?, vehicle_id = ? WHERE id = ?')
        .run(m.jail, 2, m.reason, findId(m.w), findId(m.a), findId(m.v), mid);
    }

    db.prepare("INSERT INTO challenges (challenger_id, opponent_id, wager_type, wager_amount, status, created_at) VALUES (?, NULL, 'cash', 2500, 'open', ?)").run(mobIds[0], now);
    db.prepare("INSERT INTO challenges (challenger_id, opponent_id, wager_type, wager_amount, status, created_at) VALUES (?, NULL, 'points', 10, 'open', ?)").run(mobIds[1], now);

    db.prepare("INSERT INTO market_listings (seller_id, listing_type, item_id, quantity, price_each, created_at) VALUES (?, 'points', NULL, 25, 450, ?)").run(mobIds[1], now);
    db.prepare("INSERT INTO market_listings (seller_id, listing_type, item_id, quantity, price_each, created_at) VALUES (?, 'item', ?, 1, 14000, ?)").run(mobIds[3], findId('AK-47 Assault Rifle'), now);

    db.prepare('INSERT INTO kids (name, parent1_id, parent2_id, kidnapped_by_id, last_kidnapped_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('Little Carmine', kingRes.lastInsertRowid, queenRes.lastInsertRowid, mobIds[2], now, now);
    db.prepare('INSERT INTO kids (name, parent1_id, parent2_id, kidnapped_by_id, last_kidnapped_at, created_at) VALUES (?, ?, ?, NULL, 0, ?)')
      .run('Sienna Vance', kingRes.lastInsertRowid, queenRes.lastInsertRowid, now);

    db.prepare('INSERT INTO dogs (owner_id, name, breed, power, speed, bite, hunger, races_won, fights_won, for_sale_price) VALUES (?, ?, ?, 48, 42, 50, 100, 4, 7, 75000)')
      .run(mobIds[8], 'Titan', 'Pitbull');
    db.prepare('INSERT INTO dogs (owner_id, name, breed, power, speed, bite, hunger, races_won, fights_won, for_sale_price) VALUES (?, ?, ?, 35, 78, 32, 100, 14, 2, 90000)')
      .run(mobIds[9], 'Flash', 'Greyhound');

    const insShout = db.prepare('INSERT INTO shoutbox (user_id, message, created_at) VALUES (?, ?, ?)');
    insShout.run(kingRes.lastInsertRowid, 'Who thinks they can take the Throne in Memphis, TN?', now - 300);
    insShout.run(queenRes.lastInsertRowid, 'Watch your cash on hand before rollover!', now - 120);
    insShout.run(grimmyId, 'Welcome to Gangsters Infinite!', now - 30);

    db.prepare(`
      INSERT INTO newspaper (author_id, category, headline, body, created_at)
      VALUES (?, 'Editorial', 'Welcome to Gangsters Infinite!', 'Master Syndicate Operations across U.S. crime-ranked cities from New York to #1 Memphis, TN, build passive Racket Empires in Infinite Realty, and engage rivals in Tactical Duels!', ?)
    `).run(grimmyId, now);
  });

  seed();
}

module.exports = { db, initDatabase };
