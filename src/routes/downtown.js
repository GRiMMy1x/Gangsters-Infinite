const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { randomInt, formatMoney } = require('../engine/formulas');
const { awardMedal } = require('../engine/regen');

const router = express.Router();

router.get('/downtown/shady-stranger', requireAuth, requireFree, (req, res) => {
  const items = db.prepare("SELECT * FROM items WHERE shop_type = 'shady_stranger'").all();
  res.render('shady_stranger', { title: 'Shady Stranger', items });
});

router.post('/downtown/shady-stranger/buy', requireAuth, requireFree, (req, res) => {
  const itemId = parseInt(req.body.item_id, 10);
  const qty = Math.max(1, Math.min(25, parseInt(req.body.quantity, 10) || 1));
  const item = db.prepare("SELECT * FROM items WHERE id = ? AND shop_type = 'shady_stranger'").get(itemId);
  if (!item) return res.redirect('/downtown/shady-stranger');

  if (item.effect_type === 'weed_seed' && !req.user.is_rm) {
    req.session.flash = { type: 'error', message: 'The Shady Stranger only sells Weed Seeds to Respected Gangsters (RM days required)!' };
    return res.redirect('/downtown/shady-stranger');
  }
  const total = item.buy_price * qty;
  if (req.user.cash < total) {
    req.session.flash = { type: 'error', message: `Requires ${formatMoney(total)} cash.` };
    return res.redirect('/downtown/shady-stranger');
  }

  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(total, req.user.id);
    db.prepare(`
      INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, ?, 0)
      ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity
    `).run(req.user.id, item.id, qty);
  })();

  req.session.flash = { type: 'success', message: `Bought ${qty}x ${item.name} from the Shady Stranger!` };
  res.redirect('/downtown/shady-stranger');
});

router.get('/downtown/search', requireAuth, requireFree, (req, res) => {
  const dayKey = new Date().toISOString().slice(0, 10);
  const done = db.prepare('SELECT day_key FROM city_searches WHERE user_id = ? AND city_id = ?').get(req.user.id, req.user.city_id);
  const searchedToday = done && done.day_key === dayKey;
  res.render('search_downtown', { title: `Search ${req.user.city_name}`, searchedToday });
});

router.post('/downtown/search', requireAuth, requireFree, (req, res) => {
  const dayKey = new Date().toISOString().slice(0, 10);
  const done = db.prepare('SELECT day_key FROM city_searches WHERE user_id = ? AND city_id = ?').get(req.user.id, req.user.city_id);
  if (done && done.day_key === dayKey) {
    req.session.flash = { type: 'error', message: `You already searched ${req.user.city_name} today! Travel to another city or come back tomorrow.` };
    return res.redirect('/downtown/search');
  }

  const cartelLuck = req.user.active_gear_class === 'Cartel Gear' ? 1.6 : 1.0;
  const cashFound = Math.round(randomInt(500, 3500 + req.user.level * 120) * cartelLuck);
  const ptsFound = Math.round(randomInt(2, 8) * cartelLuck);

  db.transaction(() => {
    db.prepare(`
      INSERT INTO city_searches (user_id, city_id, day_key) VALUES (?, ?, ?)
      ON CONFLICT(user_id, city_id) DO UPDATE SET day_key = excluded.day_key
    `).run(req.user.id, req.user.city_id, dayKey);

    db.prepare('UPDATE users SET cash = cash + ?, points = points + ? WHERE id = ?').run(cashFound, ptsFound, req.user.id);
  })();

  req.session.flash = {
    type: 'success',
    message: `Searched ${req.user.city_name} alleys and found ${formatMoney(cashFound)} and +${ptsFound} Points!`,
  };
  res.redirect('/downtown/search');
});

router.get('/downtown/jobs', requireAuth, requireFree, (req, res) => {
  const jobs = db.prepare('SELECT * FROM jobs ORDER BY daily_pay ASC').all();
  res.render('job_center', { title: 'Job Center', jobs });
});

router.post('/downtown/jobs/apply', requireAuth, requireFree, (req, res) => {
  const jobId = parseInt(req.body.job_id, 10);
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job) return res.redirect('/downtown/jobs');
  if (req.user.level < job.min_level || req.user.total_stats < job.min_stats) {
    req.session.flash = { type: 'error', message: `Requires Level ${job.min_level} and ${job.min_stats} Total Stats.` };
    return res.redirect('/downtown/jobs');
  }
  db.prepare('UPDATE users SET job_id = ? WHERE id = ?').run(job.id, req.user.id);
  req.session.flash = { type: 'success', message: `Hired as ${job.title} at ${job.company}! Daily pay (${formatMoney(job.daily_pay)}) pays out at Rollover.` };
  res.redirect('/downtown/jobs');
});

router.get('/downtown/pi', requireAuth, (req, res) => {
  const q = (req.query.q || '').trim();
  let result = null;
  if (q) {
    result = db.prepare(`
      SELECT u.id, u.username, u.level, u.jail_until, u.hospital_until, u.wp_until, c.name AS city_name, g.tag AS gang_tag
      FROM users u JOIN cities c ON c.id = u.city_id LEFT JOIN gangs g ON g.id = u.gang_id
      WHERE LOWER(u.username) = LOWER(?)
    `).get(q);
  }
  res.render('intel_pi', { title: 'Syndicate Intel (P.I.)', q, result, now: Math.floor(Date.now() / 1000) });
});

router.get('/downtown/cemetery', requireAuth, requireFree, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const cooldown = Math.max(0, 120 - (now - req.user.last_cemetery_at));
  res.render('cemetery', { title: 'City Cemetery', cooldown });
});

router.post('/downtown/cemetery/dig', requireAuth, requireFree, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  if ((now - req.user.last_cemetery_at) < 120) {
    req.session.flash = { type: 'error', message: 'Groundskeeper is patrolling! Wait 2 minutes between digs.' };
    return res.redirect('/downtown/cemetery');
  }

  const cashLoot = randomInt(350, 2800 + req.user.level * 50);
  const ptsLoot = Math.random() < 0.45 ? randomInt(1, 4) : 0;

  db.prepare('UPDATE users SET cash = cash + ?, points = points + ?, last_cemetery_at = ? WHERE id = ?')
    .run(cashLoot, ptsLoot, now, req.user.id);

  db.prepare('INSERT INTO shoutbox (user_id, message, created_at) VALUES (?, ?, ?)')
    .run(req.user.id, `Looted an unmarked crypt in ${req.user.city_name} for ${formatMoney(cashLoot)}!`, now);

  req.session.flash = {
    type: 'success',
    message: `You pried open an unmarked crypt in ${req.user.city_name} and looted ${formatMoney(cashLoot)}${ptsLoot > 0 ? ' + ' + ptsLoot + ' Points' : ''}!`,
  };
  res.redirect('/downtown/cemetery');
});

router.get('/downtown/territories', requireAuth, requireFree, (req, res) => {
  const territories = db.prepare(`
    SELECT t.*, u.username AS owner_name, g.tag AS gang_tag
    FROM territories t
    LEFT JOIN users u ON u.id = t.owner_user_id
    LEFT JOIN gangs g ON g.id = t.owner_gang_id
    WHERE t.city_id = ?
  `).all(req.user.city_id);

  res.render('territories', { title: `${req.user.city_name} Territories`, territories });
});

router.post('/downtown/territories/claim', requireAuth, requireFree, (req, res) => {
  const terrId = parseInt(req.body.territory_id, 10);
  const now = Math.floor(Date.now() / 1000);
  const terr = db.prepare('SELECT * FROM territories WHERE id = ? AND city_id = ?').get(terrId, req.user.city_id);
  if (!terr) return res.redirect('/downtown/territories');

  if (terr.owner_user_id === req.user.id) {
    req.session.flash = { type: 'info', message: 'You already control this territory!' };
    return res.redirect('/downtown/territories');
  }
  if (req.user.energy < 20) {
    req.session.flash = { type: 'error', message: 'Capturing a territory requires 20 Energy.' };
    return res.redirect('/downtown/territories');
  }

  db.prepare('UPDATE users SET energy = energy - 20 WHERE id = ?').run(req.user.id);
  db.prepare('UPDATE territories SET owner_user_id = ?, owner_gang_id = ?, claimed_at = ? WHERE id = ?')
    .run(req.user.id, req.user.gang_id || null, now, terr.id);

  req.session.flash = {
    type: 'success',
    message: `Captured ${terr.name}! Pays ${formatMoney(terr.daily_income)} daily at Rollover.`,
  };
  res.redirect('/downtown/territories');
});

router.get('/downtown/gang-wars', requireAuth, (req, res) => {
  const wars = db.prepare(`
    SELECT gw.*, g1.name AS challenger_name, g1.tag AS challenger_tag,
           g2.name AS defender_name, g2.tag AS defender_tag,
           w.name AS winner_name
    FROM gang_wars gw
    JOIN gangs g1 ON g1.id = gw.challenger_gang_id
    JOIN gangs g2 ON g2.id = gw.defender_gang_id
    LEFT JOIN gangs w ON w.id = gw.winner_gang_id
    ORDER BY gw.created_at DESC LIMIT 20
  `).all();
  const otherGangs = req.user.gang_id
    ? db.prepare('SELECT id, name, tag FROM gangs WHERE id != ?').all(req.user.gang_id)
    : [];

  res.render('gang_wars', { title: 'Gang Wars', wars, otherGangs });
});

router.post('/downtown/gang-wars/declare', requireAuth, (req, res) => {
  if (!req.user.gang_id) {
    req.session.flash = { type: 'error', message: 'Join or found a Gang first!' };
    return res.redirect('/downtown/gang-wars');
  }
  const myGang = db.prepare('SELECT * FROM gangs WHERE id = ?').get(req.user.gang_id);
  if (myGang.leader_id !== req.user.id) {
    req.session.flash = { type: 'error', message: 'Only the Gang Boss can declare Gang Wars.' };
    return res.redirect('/downtown/gang-wars');
  }
  const targetGangId = parseInt(req.body.target_gang_id, 10);
  const wager = Math.max(5000, parseInt(req.body.wager_cash, 10) || 10000);
  if (myGang.vault_cash < wager) {
    req.session.flash = { type: 'error', message: 'Insufficient cash in your Gang Vault.' };
    return res.redirect('/downtown/gang-wars');
  }

  const now = Math.floor(Date.now() / 1000);
  const targetGang = db.prepare('SELECT * FROM gangs WHERE id = ?').get(targetGangId);
  if (!targetGang) return res.redirect('/downtown/gang-wars');

  const myPower = myGang.respect + randomInt(50, 250);
  const oppPower = targetGang.respect + randomInt(50, 250);
  const won = myPower >= oppPower;
  const winnerId = won ? myGang.id : targetGang.id;

  db.transaction(() => {
    db.prepare('UPDATE gangs SET vault_cash = vault_cash + ?, respect = respect + ? WHERE id = ?')
      .run(won ? wager : -wager, won ? 25 : 0, myGang.id);
    db.prepare('UPDATE gangs SET vault_cash = MAX(0, vault_cash + ?), respect = respect + ? WHERE id = ?')
      .run(won ? -wager : wager, won ? 0 : 25, targetGang.id);
    db.prepare("INSERT INTO gang_wars (challenger_gang_id, defender_gang_id, wager_cash, status, winner_gang_id, created_at) VALUES (?, ?, ?, 'completed', ?, ?)")
      .run(myGang.id, targetGang.id, wager, winnerId, now);
  })();

  req.session.flash = {
    type: won ? 'success' : 'error',
    message: won
      ? `[${myGang.tag}] defeated [${targetGang.tag}] in a Gang War! Won ${formatMoney(wager)} for the Vault + 25 Respect!`
      : `[${myGang.tag}] lost the Gang War to [${targetGang.tag}] and forfeited ${formatMoney(wager)}.`,
  };
  res.redirect('/downtown/gang-wars');
});

router.get('/racing', requireAuth, requireFree, (req, res) => {
  res.render('racing', { title: 'Detroit Street Racing' });
});

router.post('/racing/race', requireAuth, requireFree, (req, res) => {
  if (!req.user.vehicle_id) {
    req.session.flash = { type: 'error', message: 'Equip a vehicle from the Car Lot before street racing!' };
    return res.redirect('/racing');
  }
  const bet = Math.max(500, parseInt(req.body.bet, 10) || 2500);
  if (req.user.cash < bet) {
    req.session.flash = { type: 'error', message: 'Not enough cash for that race wager.' };
    return res.redirect('/racing');
  }
  const rivalSpeed = randomInt(40, Math.max(80, Math.round(req.user.eff_speed * 1.15)));
  const myRoll = req.user.eff_speed * (0.85 + Math.random() * 0.35);
  const won = myRoll >= rivalSpeed;

  db.prepare('UPDATE users SET cash = cash + ?, races_won = races_won + ?, races_lost = races_lost + ? WHERE id = ?')
    .run(won ? bet : -bet, won ? 1 : 0, won ? 0 : 1, req.user.id);

  req.session.flash = {
    type: won ? 'success' : 'error',
    message: won
      ? `Quarter-mile victory! Your ${req.user.vehicle_name} smoked the competition (+${formatMoney(bet)})!`
      : `Lost the drag race by a bumper (-${formatMoney(bet)}). Upgrade at the Speed Shop!`,
  };
  res.redirect('/racing');
});

router.get('/dogs', requireAuth, requireFree, (req, res) => {
  const myDog = db.prepare('SELECT * FROM dogs WHERE owner_id = ?').get(req.user.id) || null;
  const marketDogs = db.prepare(`
    SELECT d.*, u.username AS owner_name FROM dogs d JOIN users u ON u.id = d.owner_id
    WHERE d.for_sale_price > 0 AND d.owner_id != ?
    ORDER BY d.for_sale_price ASC
  `).all(req.user.id);
  res.render('dogs', { title: 'Badlands Pit & Track', myDog, marketDogs });
});

router.post('/dogs/sell', requireAuth, requireFree, (req, res) => {
  const price = parseInt(req.body.price, 10);
  const dog = db.prepare('SELECT * FROM dogs WHERE owner_id = ?').get(req.user.id);
  if (!dog || !Number.isInteger(price) || price < 1000) {
    req.session.flash = { type: 'error', message: 'Enter a valid sale price (min $1,000).' };
    return res.redirect('/dogs');
  }
  db.prepare('UPDATE dogs SET for_sale_price = ? WHERE id = ?').run(price, dog.id);
  req.session.flash = { type: 'success', message: `Listed ${dog.name} on the Guard Dog Market for ${formatMoney(price)}!` };
  res.redirect('/dogs');
});

router.post('/dogs/buy-market', requireAuth, requireFree, (req, res) => {
  const dogId = parseInt(req.body.dog_id, 10);
  const existing = db.prepare('SELECT id FROM dogs WHERE owner_id = ?').get(req.user.id);
  if (existing) {
    req.session.flash = { type: 'error', message: 'You already own a dog! Sell yours first.' };
    return res.redirect('/dogs');
  }
  const dog = db.prepare('SELECT * FROM dogs WHERE id = ? AND for_sale_price > 0').get(dogId);
  if (!dog || dog.owner_id === req.user.id) return res.redirect('/dogs');
  if (req.user.cash < dog.for_sale_price) {
    req.session.flash = { type: 'error', message: `Requires ${formatMoney(dog.for_sale_price)} cash.` };
    return res.redirect('/dogs');
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(dog.for_sale_price, req.user.id);
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(dog.for_sale_price, dog.owner_id);
    db.prepare('UPDATE dogs SET owner_id = ?, for_sale_price = 0 WHERE id = ?').run(req.user.id, dog.id);
  })();
  req.session.flash = { type: 'success', message: `Bought ${dog.name} (${dog.breed}) for ${formatMoney(dog.for_sale_price)}!` };
  res.redirect('/dogs');
});

router.get('/downtown/luckys-hideout', requireAuth, requireFree, (req, res) => {
  const missions = [
    { id: 1, name: 'Strip Courier Intercept', energy: 15, minCash: 18000, maxCash: 35000, pts: 3, xp: 450 },
    { id: 2, name: 'High-Roller Vault Skim', energy: 25, minCash: 45000, maxCash: 85000, pts: 6, xp: 900 },
    { id: 3, name: 'Desert Cartel Convoy Ambush', energy: 40, minCash: 95000, maxCash: 175000, pts: 12, xp: 1800 },
    { id: 4, name: 'Vegas Penthouse Syndicate Hit', energy: 60, minCash: 180000, maxCash: 320000, pts: 20, xp: 3500 },
  ];
  res.render('luckys_hideout', { title: "Lucky's Hideout (Las Vegas)", missions });
});

router.post('/downtown/luckys-hideout/run', requireAuth, requireFree, (req, res) => {
  if (req.user.city_code !== 'LV') {
    req.session.flash = { type: 'error', message: "Lucky's Hideout is located in Las Vegas, NV (LV)!" };
    return res.redirect('/downtown/luckys-hideout');
  }
  if (req.user.active_gear_class !== 'Cartel Gear') {
    req.session.flash = { type: 'error', message: "Only Cartel Hitmen/Hitwomen wearing Cartel Gear may enter Lucky's Hideout!" };
    return res.redirect('/downtown/luckys-hideout');
  }
  const mId = parseInt(req.body.mission_id, 10);
  const table = {
    1: { name: 'Strip Courier Intercept', energy: 15, minCash: 18000, maxCash: 35000, pts: 3, xp: 450 },
    2: { name: 'High-Roller Vault Skim', energy: 25, minCash: 45000, maxCash: 85000, pts: 6, xp: 900 },
    3: { name: 'Desert Cartel Convoy Ambush', energy: 40, minCash: 95000, maxCash: 175000, pts: 12, xp: 1800 },
    4: { name: 'Vegas Penthouse Syndicate Hit', energy: 60, minCash: 180000, maxCash: 320000, pts: 20, xp: 3500 },
  };
  const m = table[mId];
  if (!m) return res.redirect('/downtown/luckys-hideout');
  if (req.user.energy < m.energy) {
    req.session.flash = { type: 'error', message: `Requires ${m.energy} Energy.` };
    return res.redirect('/downtown/luckys-hideout');
  }
  const cashWon = randomInt(m.minCash, m.maxCash);
  db.prepare('UPDATE users SET energy = energy - ?, cash = cash + ?, points = points + ?, xp = xp + ? WHERE id = ?')
    .run(m.energy, cashWon, m.pts, m.xp, req.user.id);
  req.session.flash = {
    type: 'success',
    message: `Cartel Mission "${m.name}" complete! Earned ${formatMoney(cashWon)}, +${m.pts} Points, and +${m.xp} XP!`,
  };
  res.redirect('/downtown/luckys-hideout');
});

router.post('/dogs/adopt', requireAuth, requireFree, (req, res) => {
  const name = (req.body.name || 'Titan').trim().slice(0, 24);
  const breed = (req.body.breed || 'Pitbull').trim();
  const cost = 50000;
  if (req.user.cash < cost) {
    req.session.flash = { type: 'error', message: 'Adopting a guard dog from the Kennel costs $50,000.' };
    return res.redirect('/dogs');
  }
  const exists = db.prepare('SELECT id FROM dogs WHERE owner_id = ?').get(req.user.id);
  if (exists) {
    req.session.flash = { type: 'error', message: 'You already own a dog!' };
    return res.redirect('/dogs');
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(cost, req.user.id);
    db.prepare('INSERT INTO dogs (owner_id, name, breed) VALUES (?, ?, ?)').run(req.user.id, name, breed);
  })();
  req.session.flash = { type: 'success', message: `Adopted ${name} (${breed}) from the Badlands Kennel!` };
  res.redirect('/dogs');
});

router.post('/dogs/action', requireAuth, requireFree, (req, res) => {
  const act = req.body.act;
  const dog = db.prepare('SELECT * FROM dogs WHERE owner_id = ?').get(req.user.id);
  if (!dog) return res.redirect('/dogs');

  if (act === 'feed') {
    if (req.user.cash < 500) {
      req.session.flash = { type: 'error', message: 'Feeding costs $500.' };
      return res.redirect('/dogs');
    }
    db.prepare('UPDATE users SET cash = cash - 500 WHERE id = ?').run(req.user.id);
    db.prepare('UPDATE dogs SET hunger = 100 WHERE id = ?').run(dog.id);
    req.session.flash = { type: 'success', message: `Fed ${dog.name}! Hunger restored to 100%.` };
  } else if (act === 'train') {
    if (req.user.points < 5) {
      req.session.flash = { type: 'error', message: 'Dog Camp supertraining costs 5 Points.' };
      return res.redirect('/dogs');
    }
    db.prepare('UPDATE users SET points = points - 5 WHERE id = ?').run(req.user.id);
    db.prepare('UPDATE dogs SET power = power + 8, speed = speed + 8, bite = bite + 8 WHERE id = ?').run(dog.id);
    req.session.flash = { type: 'success', message: `Supertrained ${dog.name} at Dog Camp (+8 Power/Speed/Bite)!` };
  } else if (act === 'fight' || act === 'race') {
    const bet = Math.max(1000, parseInt(req.body.bet, 10) || 5000);
    if (req.user.cash < bet) {
      req.session.flash = { type: 'error', message: 'Not enough cash to wager.' };
      return res.redirect('/dogs');
    }
    const stat = act === 'fight' ? (dog.power + dog.bite) : (dog.speed * 2);
    const won = (stat * (0.75 + Math.random() * 0.5)) >= randomInt(25, Math.max(50, Math.round(stat * 1.1)));
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(won ? bet : -bet, req.user.id);
    if (won) {
      db.prepare(`UPDATE dogs SET ${act === 'fight' ? 'fights_won' : 'races_won'} = ${act === 'fight' ? 'fights_won' : 'races_won'} + 1 WHERE id = ?`).run(dog.id);
    }
    req.session.flash = {
      type: won ? 'success' : 'error',
      message: won ? `${dog.name} won the Dog ${act.toUpperCase()} (+${formatMoney(bet)})!` : `${dog.name} lost the Dog ${act.toUpperCase()} (-${formatMoney(bet)}).`,
    };
  }
  res.redirect('/dogs');
});

router.post('/dirty-bomb/defuse', requireAuth, requireFree, (req, res) => {
  const wire = req.body.wire;
  const bomb = db.prepare("SELECT * FROM dirty_bombs WHERE city_id = ? AND status = 'active'").get(req.user.city_id);
  if (!bomb) return res.redirect('/city');

  if (wire === bomb.correct_wire) {
    db.prepare("UPDATE dirty_bombs SET status = 'defused' WHERE id = ?").run(bomb.id);
    db.prepare('UPDATE users SET points = points + 50 WHERE id = ?').run(req.user.id);
    awardMedal(req.user.id, 'bomb_squad', 'Bomb Squad', 'Defused a Dirty Bomb and saved the city', 0);
    req.session.flash = { type: 'success', message: 'BOMB DEFUSED! You cut the right wire, saved the city, and earned +50 Points & Bomb Squad Medal!' };
  } else {
    db.prepare("UPDATE dirty_bombs SET status = 'detonated' WHERE id = ?").run(bomb.id);
    const hasShelter = req.user.gd_type === 'bomb_shelter';
    if (!hasShelter) {
      const now = Math.floor(Date.now() / 1000);
      db.prepare("UPDATE users SET hp = 1, hospital_until = ?, hospital_reason = 'Caught in Dirty Bomb blast' WHERE id = ?")
        .run(now + 900, req.user.id);
      req.session.flash = { type: 'error', message: 'WRONG WIRE! The Dirty Bomb detonated and sent you to the Hospital!' };
      return res.redirect('/hospital');
    }
    req.session.flash = { type: 'info', message: 'WRONG WIRE! The bomb blew up, but your Bomb Shelter kept you unharmed!' };
  }
  res.redirect('/city');
});

module.exports = router;
