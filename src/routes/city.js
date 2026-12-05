const express = require('express');
const { db } = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { GEAR_CLASSES } = require('../engine/regen');
const { resolveCombat } = require('../engine/combat');
const { formatMoney, randomInt } = require('../engine/formulas');

const router = express.Router();

function renderCityHub(req, res) {
  const currentCity = db.prepare('SELECT * FROM cities WHERE id = ?').get(req.user.city_id);
  const thrones = db.prepare(`
    SELECT ct.role, u.id, u.username, u.avatar_url, u.level, g.tag AS gang_tag
    FROM city_thrones ct
    JOIN users u ON u.id = ct.user_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    WHERE ct.city_id = ?
  `).all(req.user.city_id);

  const king = thrones.find((t) => t.role === 'king') || null;
  const queen = thrones.find((t) => t.role === 'queen') || null;
  const activeBomb = db.prepare("SELECT * FROM dirty_bombs WHERE city_id = ? AND status = 'active'").get(req.user.city_id) || null;

  res.render('city_hub', {
    title: currentCity.name,
    currentCity,
    king,
    queen,
    activeBomb,
  });
}

router.get('/', requireAuth, (req, res) => {
  const recentEvents = db.prepare('SELECT * FROM events WHERE user_id = ? ORDER BY created_at DESC LIMIT 8').all(req.user.id);
  const ownedTerritories = db.prepare('SELECT * FROM territories WHERE owner_user_id = ?').all(req.user.id);
  const ownedPlots = db.prepare('SELECT lp.*, c.name AS city_name FROM land_plots lp JOIN cities c ON c.id = lp.city_id WHERE lp.user_id = ?').all(req.user.id);
  const ownedLabs = db.prepare('SELECT dl.*, c.name AS city_name FROM drug_labs dl JOIN cities c ON c.id = dl.city_id WHERE dl.user_id = ?').all(req.user.id);
  const ownedRackets = db.prepare(`
    SELECT ur.*, rt.name, rt.hourly_income FROM user_rackets ur
    JOIN racket_types rt ON rt.id = ur.racket_id WHERE ur.user_id = ?
  `).all(req.user.id);
  const latestNews = db.prepare('SELECT * FROM newspaper ORDER BY created_at DESC LIMIT 3').all();

  res.render('home', {
    title: 'Home Headquarters',
    recentEvents,
    ownedTerritories,
    ownedPlots,
    ownedLabs,
    ownedRackets,
    latestNews,
  });
});

router.get('/city', requireAuth, renderCityHub);

router.get('/city/switch/:code', requireAuth, (req, res) => {
  const code = (req.params.code || '').toUpperCase();
  const city = db.prepare('SELECT * FROM cities WHERE code = ?').get(code);
  if (!city) {
    req.session.flash = { type: 'error', message: 'Unknown city destination.' };
    return res.redirect('/city');
  }
  if (req.user.in_jail) {
    req.session.flash = { type: 'error', message: 'You cannot travel while in Jail!' };
    return res.redirect('/jail');
  }
  if (req.user.in_hospital) {
    req.session.flash = { type: 'error', message: 'You cannot travel while in the Hospital!' };
    return res.redirect('/hospital');
  }
  if (city.id === req.user.city_id) {
    return res.redirect('/city');
  }
  if (req.user.level < city.min_level) {
    req.session.flash = { type: 'error', message: `Requires Level ${city.min_level} to travel to ${city.name}.` };
    return res.redirect('/city');
  }
  if (city.req_vehicle === 'car' && !req.user.vehicle_id) {
    req.session.flash = { type: 'error', message: `You need a Car or Plane equipped to travel to ${city.name}! Visit the Car Lot.` };
    return res.redirect('/shops/car-lot');
  }
  if (city.req_vehicle === 'plane' && req.user.vh_type !== 'plane') {
    req.session.flash = { type: 'error', message: `${city.name} requires a Plane (Cessna Private Plane or Black-Hawk) equipped!` };
    return res.redirect('/shops/car-lot');
  }
  if (city.req_gear_class === 'Badlands' && !['Outlaw Gear', 'Archangel Gear'].includes(req.user.active_gear_class)) {
    req.session.flash = { type: 'error', message: 'Only Outlaw Gear or Archangel Gear gangsters can roam The Badlands!' };
    return res.redirect('/city');
  }
  if (city.req_gear_class && city.req_gear_class !== 'Badlands' && req.user.active_gear_class !== city.req_gear_class) {
    req.session.flash = { type: 'error', message: `${city.name} requires ${city.req_gear_class} equipped!` };
    return res.redirect('/city');
  }
  if (req.user.cash < city.travel_cost) {
    req.session.flash = { type: 'error', message: `Travel to ${city.name} costs ${formatMoney(city.travel_cost)}.` };
    return res.redirect('/city');
  }

  db.prepare('UPDATE users SET cash = cash - ?, city_id = ? WHERE id = ?').run(city.travel_cost, city.id, req.user.id);
  req.session.flash = { type: 'success', message: `Arrived in ${city.name}!` };
  res.redirect('/city');
});

router.post('/throne/challenge', requireAuth, (req, res) => {
  const role = req.body.role === 'queen' ? 'queen' : 'king';
  const throne = db.prepare('SELECT * FROM city_thrones WHERE city_id = ? AND role = ?').get(req.user.city_id, role);
  if (!throne) return res.redirect('/city');

  if (throne.user_id === req.user.id) {
    req.session.flash = { type: 'info', message: `You already hold the ${role.toUpperCase()} Throne of ${req.user.city_name}!` };
    return res.redirect('/city');
  }

  const result = resolveCombat(req.user.id, throne.user_id, 'throne', role);
  if (result.error) {
    req.session.flash = { type: 'error', message: result.error };
  } else {
    req.session.flash = { type: result.won ? 'success' : 'error', message: result.summary };
  }
  res.redirect('/city');
});

router.get('/daily-award', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const canClaim = (now - req.user.last_daily_award_at) >= 86400;
  const nextIn = Math.max(0, 86400 - (now - req.user.last_daily_award_at));
  res.render('daily_award', { title: 'Daily Award', canClaim, nextIn });
});

router.post('/daily-award/claim', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  if ((now - req.user.last_daily_award_at) < 86400) {
    req.session.flash = { type: 'error', message: 'You already claimed today\'s Daily Award!' };
    return res.redirect('/daily-award');
  }

  const cashReward = 2500 + req.user.level * 150;
  const pointsReward = randomInt(5, 15);
  db.prepare('UPDATE users SET cash = cash + ?, points = points + ?, last_daily_award_at = ? WHERE id = ?')
    .run(cashReward, pointsReward, now, req.user.id);

  req.session.flash = {
    type: 'success',
    message: `Daily Award Claimed! Received ${formatMoney(cashReward)} and +${pointsReward} Points!`,
  };
  res.redirect('/daily-award');
});

router.get('/referrals', requireAuth, (req, res) => {
  const referred = db.prepare('SELECT id, username, level, created_at FROM users WHERE referred_by_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.render('referrals', { title: 'Referral Points', referred });
});

router.post('/referrals/redeem', requireAuth, (req, res) => {
  const cost = 5;
  if (req.user.referral_points < cost) {
    req.session.flash = { type: 'error', message: 'Requires 5 Referral Points.' };
    return res.redirect('/referrals');
  }
  db.prepare('UPDATE users SET referral_points = referral_points - ?, points = points + 25, cash = cash + 25000 WHERE id = ?')
    .run(cost, req.user.id);
  req.session.flash = { type: 'success', message: 'Redeemed 5 Referral Points for +25 Points and $25,000 Cash!' };
  res.redirect('/referrals');
});

router.get('/point-shop', requireAuth, (req, res) => {
  res.render('point_shop', { title: 'Infinite Point Vault' });
});

router.post('/point-shop/buy', requireAuth, (req, res) => {
  const item = req.body.item;
  const now = Math.floor(Date.now() / 1000);

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (item === 'rm_30') {
      if (u.points < 250) throw new Error('Respected Gangster (30 days) costs 250 Points.');
      const base = Math.max(now, u.rm_until);
      db.prepare('UPDATE users SET points = points - 250, rm_until = ? WHERE id = ?').run(base + 30 * 86400, u.id);
      return 'Purchased 30 Days of Respected Gangster (2x regen, 2% bank interest, Weed/Lab access)!';
    }
    if (item === 'wp_10') {
      if (u.points < 50) throw new Error('Witness Protection (10 days) costs 50 Points.');
      const base = Math.max(now, u.wp_until);
      db.prepare('UPDATE users SET points = points - 50, wp_until = ? WHERE id = ?').run(base + 10 * 86400, u.id);
      return 'Purchased 10 Days of Witness Protection (hidden from Fight list & Spying)!';
    }
    if (item === 'nightclub') {
      if (u.points < 20) throw new Error('Acquiring a Nightclub Front costs 20 Points.');
      db.prepare('UPDATE users SET points = points - 20, nightclubs_count = nightclubs_count + 1 WHERE id = ?').run(u.id);
      return 'Acquired a Nightclub Front! Daily earnings auto-deposit into your Bank at Rollover.';
    }
    if (item === 'refill_energy') {
      if (u.points < 5) throw new Error('Requires 5 Points.');
      db.prepare('UPDATE users SET points = points - 5, energy = max_energy WHERE id = ?').run(u.id);
      return 'Refilled Energy to 100%!';
    }
    if (item === 'refill_nerve') {
      if (u.points < 5) throw new Error('Requires 5 Points.');
      db.prepare('UPDATE users SET points = points - 5, nerve = MIN(999, max_nerve) WHERE id = ?').run(u.id);
      return 'Refilled Nerve to 100%!';
    }
    if (item === 'refill_awake') {
      if (u.points < 5) throw new Error('Requires 5 Points.');
      db.prepare('UPDATE users SET points = points - 5, awake = max_awake WHERE id = ?').run(u.id);
      return 'Refilled Awake to 100%!';
    }
    throw new Error('Unknown Point Vault item.');
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/point-shop');
});

router.post('/bar-action/:bar', requireAuth, (req, res) => {
  const bar = req.params.bar;
  const back = req.get('Referrer') || '/city';

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (bar === 'health') {
      const pk = db.prepare(`
        SELECT ui.quantity, i.id FROM user_inventory ui
        JOIN items i ON i.id = ui.item_id
        WHERE ui.user_id = ? AND i.name = 'Pain Killers'
      `).get(u.id);
      if (pk && pk.quantity > 0) {
        if (pk.quantity === 1) db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(u.id, pk.id);
        else db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE user_id = ? AND item_id = ?').run(u.id, pk.id);
        db.prepare("UPDATE users SET hp = MIN(max_hp, hp + 250), hospital_until = 0, hospital_reason = '' WHERE id = ?").run(u.id);
        return 'Took Pain Killers (+250 HP)!';
      }
      if (u.bank_cash >= 1000) {
        db.prepare("UPDATE users SET bank_cash = bank_cash - 1000, hp = max_hp, hospital_until = 0, hospital_reason = '' WHERE id = ?").run(u.id);
        return 'Hospital One-Shot Heal paid from Bank ($1,000) — Health 100%!';
      }
      throw new Error('No Pain Killers in inventory and less than $1,000 in Bank.');
    }
    if (bar === 'energy') {
      if (u.points < 5) throw new Error('Refilling Energy costs 5 Points.');
      db.prepare('UPDATE users SET points = points - 5, energy = max_energy WHERE id = ?').run(u.id);
      return 'Spent 5 Points — Energy refilled!';
    }
    if (bar === 'awake') {
      const nd = db.prepare(`
        SELECT ui.quantity, i.id FROM user_inventory ui
        JOIN items i ON i.id = ui.item_id
        WHERE ui.user_id = ? AND i.name = 'No-Doze'
      `).get(u.id);
      if (nd && nd.quantity > 0) {
        if (nd.quantity === 1) db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(u.id, nd.id);
        else db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE user_id = ? AND item_id = ?').run(u.id, nd.id);
        db.prepare('UPDATE users SET awake = MIN(max_awake, awake + 25) WHERE id = ?').run(u.id);
        return 'Popped No-Doze (+25 Awake)!';
      }
      if (u.points < 5) throw new Error('No No-Doze in inventory; refilling Awake costs 5 Points.');
      db.prepare('UPDATE users SET points = points - 5, awake = max_awake WHERE id = ?').run(u.id);
      return 'Spent 5 Points — Awake refilled!';
    }
    if (bar === 'nerve') {
      if (u.points < 5) throw new Error('Refilling Nerve costs 5 Points.');
      db.prepare('UPDATE users SET points = points - 5, nerve = MIN(999, max_nerve) WHERE id = ?').run(u.id);
      return 'Spent 5 Points — Nerve refilled!';
    }
    throw new Error('Unknown bar.');
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect(back);
});

router.post('/gear/equip-class', requireAuth, (req, res) => {
  const gearClass = req.body.gear_class;
  const back = req.get('Referrer') || '/city';
  if (!GEAR_CLASSES.includes(gearClass)) return res.redirect(back);

  const tx = db.transaction(() => {
    const preset = db.prepare('SELECT * FROM user_gear_presets WHERE user_id = ? AND preset_name = ?').get(req.user.id, gearClass);
    if (preset) {
      db.prepare(`
        UPDATE users SET active_gear_class = ?, primary_weapon_id = ?, secondary_weapon_id = ?,
          armor_id = ?, backup_armor_id = ?, vehicle_id = ?, backup_vehicle_id = ?, gadget_id = ?
        WHERE id = ?
      `).run(
        gearClass, preset.primary_weapon_id, preset.secondary_weapon_id,
        preset.armor_id, preset.backup_armor_id, preset.vehicle_id, preset.backup_vehicle_id, preset.gadget_id,
        req.user.id
      );
      return `Switched to saved preset: ${gearClass}!`;
    }

    if (gearClass === 'Default Gear') {
      db.prepare('UPDATE users SET active_gear_class = ? WHERE id = ?').run('Default Gear', req.user.id);
      return 'Switched to Default Gear.';
    }

    const ownedClassItems = db.prepare(`
      SELECT i.* FROM user_inventory ui
      JOIN items i ON i.id = ui.item_id
      WHERE ui.user_id = ? AND (i.gear_class = ? OR (? = 'Archangel Gear' AND i.name = 'Chopper'))
      ORDER BY i.buy_price DESC
    `).all(req.user.id, gearClass, gearClass);

    if (ownedClassItems.length === 0) {
      throw new Error(`You don't own any ${gearClass} items yet! Buy them in the Gun Store, Pawn Shop, or Car Lot.`);
    }

    const weapons = ownedClassItems.filter((i) => i.category === 'weapon');
    const armors = ownedClassItems.filter((i) => i.category === 'armor');
    const vehicles = ownedClassItems.filter((i) => i.category === 'vehicle');
    const gadgets = ownedClassItems.filter((i) => i.category === 'gadget');

    db.prepare(`
      UPDATE users
      SET active_gear_class = ?,
          primary_weapon_id = COALESCE(?, primary_weapon_id),
          secondary_weapon_id = COALESCE(?, secondary_weapon_id),
          armor_id = COALESCE(?, armor_id),
          vehicle_id = COALESCE(?, vehicle_id),
          gadget_id = COALESCE(?, gadget_id)
      WHERE id = ?
    `).run(
      gearClass,
      weapons[0] ? weapons[0].id : null,
      weapons[1] ? weapons[1].id : null,
      armors[0] ? armors[0].id : null,
      vehicles[0] ? vehicles[0].id : null,
      gadgets[0] ? gadgets[0].id : null,
      req.user.id
    );

    return `Equipped ${gearClass} (${ownedClassItems.length} class items active)!`;
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect(back);
});

module.exports = router;
