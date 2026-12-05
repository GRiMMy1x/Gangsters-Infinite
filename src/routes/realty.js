const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { formatMoney } = require('../engine/formulas');

const router = express.Router();

router.get('/realty/manage', requireAuth, requireFree, (req, res) => {
  const plots = db.prepare('SELECT lp.*, c.name AS city_name FROM land_plots lp JOIN cities c ON c.id = lp.city_id WHERE lp.user_id = ?').all(req.user.id);
  const labs = db.prepare('SELECT dl.*, c.name AS city_name FROM drug_labs dl JOIN cities c ON c.id = dl.city_id WHERE dl.user_id = ?').all(req.user.id);
  const rackets = db.prepare(`
    SELECT ur.*, rt.name, rt.hourly_income FROM user_rackets ur
    JOIN racket_types rt ON rt.id = ur.racket_id WHERE ur.user_id = ?
  `).all(req.user.id);

  const now = Math.floor(Date.now() / 1000);
  let pendingCash = 0;
  for (const r of rackets) {
    const hours = Math.min(48, (now - r.last_collected_at) / 3600);
    pendingCash += Math.floor(hours * r.hourly_income * r.level);
  }

  res.render('realty_manage', { title: 'Infinite Realty — Manage Property', plots, labs, rackets, pendingCash });
});

router.get('/realty/rackets', requireAuth, requireFree, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const rackets = db.prepare(`
    SELECT rt.*, ur.id AS owned_id, ur.level AS owned_level, ur.last_collected_at
    FROM racket_types rt
    LEFT JOIN user_rackets ur ON ur.racket_id = rt.id AND ur.user_id = ?
    ORDER BY rt.min_level ASC
  `).all(req.user.id);

  let totalPending = 0;
  const enriched = rackets.map((r) => {
    const upgradeCost = r.owned_level ? Math.round(r.base_cost * Math.pow(1.45, r.owned_level)) : r.base_cost;
    const pending = r.owned_level
      ? Math.floor(Math.min(48, (now - r.last_collected_at) / 3600) * r.hourly_income * r.owned_level)
      : 0;
    totalPending += pending;
    return { ...r, upgradeCost, pending };
  });

  res.render('realty_rackets', { title: 'Infinite Realty — Racket Empires', rackets: enriched, totalPending });
});

router.post('/realty/rackets/buy', requireAuth, requireFree, (req, res) => {
  const racketId = parseInt(req.body.racket_id, 10);
  const now = Math.floor(Date.now() / 1000);

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT level, cash FROM users WHERE id = ?').get(req.user.id);
    const rt = db.prepare('SELECT * FROM racket_types WHERE id = ?').get(racketId);
    if (!rt) throw new Error('Racket not found.');
    if (u.level < rt.min_level) throw new Error(`Requires Level ${rt.min_level}.`);

    const owned = db.prepare('SELECT * FROM user_rackets WHERE user_id = ? AND racket_id = ?').get(req.user.id, rt.id);
    const cost = owned ? Math.round(rt.base_cost * Math.pow(1.45, owned.level)) : rt.base_cost;
    if (u.cash < cost) throw new Error(`Requires ${formatMoney(cost)} cash.`);

    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(cost, req.user.id);
    if (owned) {
      const accrued = Math.floor(Math.min(48, (now - owned.last_collected_at) / 3600) * rt.hourly_income * owned.level);
      if (accrued > 0) db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(accrued, req.user.id);
      db.prepare('UPDATE user_rackets SET level = level + 1, last_collected_at = ? WHERE id = ?').run(now, owned.id);
      return `Upgraded ${rt.name} to Level ${owned.level + 1} for ${formatMoney(cost)}!`;
    } else {
      db.prepare('INSERT INTO user_rackets (user_id, racket_id, level, last_collected_at) VALUES (?, ?, 1, ?)')
        .run(req.user.id, rt.id, now);
      return `Acquired ${rt.name} for ${formatMoney(cost)}! Generates ${formatMoney(rt.hourly_income)}/hr.`;
    }
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/realty/rackets');
});

router.post('/realty/rackets/collect', requireAuth, requireFree, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const tx = db.transaction(() => {
    const owned = db.prepare(`
      SELECT ur.*, rt.hourly_income FROM user_rackets ur
      JOIN racket_types rt ON rt.id = ur.racket_id WHERE ur.user_id = ?
    `).all(req.user.id);

    let total = 0;
    for (const r of owned) {
      const cash = Math.floor(Math.min(48, (now - r.last_collected_at) / 3600) * r.hourly_income * r.level);
      if (cash > 0) {
        total += cash;
        db.prepare('UPDATE user_rackets SET last_collected_at = ? WHERE id = ?').run(now, r.id);
      }
    }
    if (total < 1) throw new Error('No racket cash ready to collect yet — check back shortly!');
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(total, req.user.id);
    return total;
  });

  try {
    const total = tx();
    req.session.flash = { type: 'success', message: `Collected ${formatMoney(total)} from your Racket Empires!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/realty/rackets');
});

router.get('/realty/houses', requireAuth, requireFree, (req, res) => {
  const houses = db.prepare('SELECT * FROM houses ORDER BY price ASC').all();
  const currentHouse = db.prepare('SELECT * FROM houses WHERE id = ?').get(req.user.house_id);
  res.render('realty_houses', { title: 'Infinite Realty — Buy House', houses, currentHouse });
});

router.post('/realty/houses/buy', requireAuth, requireFree, (req, res) => {
  const houseId = parseInt(req.body.house_id, 10);
  const tx = db.transaction(() => {
    const u = db.prepare('SELECT cash, house_id FROM users WHERE id = ?').get(req.user.id);
    const oldH = db.prepare('SELECT * FROM houses WHERE id = ?').get(u.house_id);
    const newH = db.prepare('SELECT * FROM houses WHERE id = ?').get(houseId);
    if (!newH) throw new Error('House not found.');
    if (newH.id === oldH.id) throw new Error('You already live here.');

    const tradeIn = Math.floor(oldH.price * 0.60);
    const netCost = Math.max(0, newH.price - tradeIn);
    if (u.cash < netCost) throw new Error(`Requires ${formatMoney(netCost)} after ${formatMoney(tradeIn)} trade-in credit.`);

    db.prepare('UPDATE users SET cash = cash - ?, house_id = ?, max_awake = ?, awake = ? WHERE id = ?')
      .run(netCost, newH.id, newH.max_awake, newH.max_awake, req.user.id);
    return { name: newH.name, maxAwake: newH.max_awake, netCost };
  });

  try {
    const r = tx();
    req.session.flash = { type: 'success', message: `Moved into ${r.name} for ${formatMoney(r.netCost)}! Max Awake is now ${r.maxAwake}.` };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/realty/houses');
});

router.get('/realty/land', requireAuth, requireFree, (req, res) => {
  const plot = db.prepare('SELECT * FROM land_plots WHERE user_id = ? AND city_id = ?').get(req.user.id, req.user.city_id) || null;
  const seedInv = db.prepare(`
    SELECT ui.quantity, i.id FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND i.effect_type = 'weed_seed'
  `).get(req.user.id);
  res.render('realty_land', { title: `Infinite Realty — ${req.user.city_name} Land`, plot, seedsOwned: seedInv ? seedInv.quantity : 0 });
});

router.post('/realty/land/buy', requireAuth, requireFree, (req, res) => {
  const acres = Math.max(1, Math.min(50, parseInt(req.body.acres, 10) || 1));
  const total = acres * 10000;
  if (req.user.cash < total) {
    req.session.flash = { type: 'error', message: `Requires ${formatMoney(total)} cash.` };
    return res.redirect('/realty/land');
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(total, req.user.id);
    db.prepare(`
      INSERT INTO land_plots (user_id, city_id, acres) VALUES (?, ?, ?)
      ON CONFLICT(user_id, city_id) DO UPDATE SET acres = acres + excluded.acres
    `).run(req.user.id, req.user.city_id, acres);
  })();
  req.session.flash = { type: 'success', message: `Purchased ${acres} acre(s) in ${req.user.city_name} for ${formatMoney(total)}!` };
  res.redirect('/realty/land');
});

router.post('/realty/land/plant', requireAuth, requireFree, (req, res) => {
  if (!req.user.is_rm) {
    req.session.flash = { type: 'error', message: 'Cultivating crops requires Respected Gangster (RM) days!' };
    return res.redirect('/realty/land');
  }
  const plot = db.prepare('SELECT * FROM land_plots WHERE user_id = ? AND city_id = ?').get(req.user.id, req.user.city_id);
  if (!plot) {
    req.session.flash = { type: 'error', message: 'Buy land in this city first!' };
    return res.redirect('/realty/land');
  }
  const seedInv = db.prepare(`
    SELECT ui.quantity, i.id FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND i.effect_type = 'weed_seed'
  `).get(req.user.id);
  const toPlant = Math.min(plot.acres - plot.planted_seeds, seedInv ? seedInv.quantity : 0);
  if (toPlant < 1) {
    req.session.flash = { type: 'error', message: 'Need available acres and Weed Seeds from the Shady Stranger!' };
    return res.redirect('/realty/land');
  }
  const now = Math.floor(Date.now() / 1000);
  db.transaction(() => {
    if (seedInv.quantity === toPlant) db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(req.user.id, seedInv.id);
    else db.prepare('UPDATE user_inventory SET quantity = quantity - ? WHERE user_id = ? AND item_id = ?').run(toPlant, req.user.id, seedInv.id);
    db.prepare('UPDATE land_plots SET planted_seeds = planted_seeds + ?, ready_at = ? WHERE id = ?')
      .run(toPlant, now + 600, plot.id);
  })();
  req.session.flash = { type: 'success', message: `Planted ${toPlant} Weed Seeds! Ready to harvest in 10 minutes.` };
  res.redirect('/realty/land');
});

router.post('/realty/land/harvest', requireAuth, requireFree, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const plot = db.prepare('SELECT * FROM land_plots WHERE user_id = ? AND city_id = ?').get(req.user.id, req.user.city_id);
  if (!plot || plot.planted_seeds <= 0 || plot.ready_at > now) {
    req.session.flash = { type: 'error', message: 'No crops ready to harvest yet.' };
    return res.redirect('/realty/land');
  }
  const payout = plot.planted_seeds * 8500;
  db.transaction(() => {
    db.prepare('UPDATE land_plots SET planted_seeds = 0, ready_at = 0 WHERE id = ?').run(plot.id);
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(payout, req.user.id);
  })();
  req.session.flash = { type: 'success', message: `Harvested ${plot.planted_seeds} acres and sold the crop for ${formatMoney(payout)}!` };
  res.redirect('/realty/land');
});

router.get('/realty/labs', requireAuth, requireFree, (req, res) => {
  const lab = db.prepare('SELECT * FROM drug_labs WHERE user_id = ? AND city_id = ?').get(req.user.id, req.user.city_id) || null;
  res.render('realty_labs', { title: `Infinite Realty — ${req.user.city_name} Labs`, lab });
});

router.post('/realty/labs/buy', requireAuth, requireFree, (req, res) => {
  if (!req.user.is_rm) {
    req.session.flash = { type: 'error', message: 'Operating Synthetics Labs requires Respected Gangster (RM) days!' };
    return res.redirect('/realty/labs');
  }
  const cost = 75000;
  if (req.user.cash < cost) {
    req.session.flash = { type: 'error', message: 'Building/upgrading a Synthetics Lab costs $75,000.' };
    return res.redirect('/realty/labs');
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(cost, req.user.id);
    db.prepare(`
      INSERT INTO drug_labs (user_id, city_id, level) VALUES (?, ?, 1)
      ON CONFLICT(user_id, city_id) DO UPDATE SET level = level + 1
    `).run(req.user.id, req.user.city_id);
  })();
  req.session.flash = { type: 'success', message: `Synthetics Lab upgraded in ${req.user.city_name}! Generates $15,000/level daily at Rollover.` };
  res.redirect('/realty/labs');
});

module.exports = router;
