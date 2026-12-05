const bcrypt = require('bcryptjs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree, requireAdmin } = require('../middleware/auth');
const { formatMoney, randomInt, getItemMastery } = require('../engine/formulas');
const { addEvent, applyLevelUps, regenerateUser, GEAR_CLASSES } = require('../engine/regen');

const router = express.Router();

const WIRE_CLUES = {
  Red: 'Intel: The live wire is NOT Blue, and it comes before Yellow alphabetically.',
  Blue: 'Intel: The live wire starts with the letter B.',
  Green: 'Intel: The live wire is the color of fresh cash.',
  Yellow: 'Intel: The live wire is NOT Red, Blue, or Green.',
};

router.get('/inventory', requireAuth, (req, res) => {
  const items = db.prepare(`
    SELECT ui.quantity, ui.item_xp, i.*
    FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? ORDER BY i.category ASC, i.buy_price DESC
  `).all(req.user.id).map((it) => ({ ...it, mastery: getItemMastery(it.item_xp) }));

  res.render('inventory', { title: 'Inventory & Loadouts', items, gearClasses: GEAR_CLASSES });
});

router.post('/inventory/equip', requireAuth, (req, res) => {
  const itemId = parseInt(req.body.item_id, 10);
  const slot = req.body.slot || 'main';

  const owned = db.prepare(`
    SELECT i.* FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND ui.item_id = ?
  `).get(req.user.id, itemId);
  if (!owned) {
    req.session.flash = { type: 'error', message: 'You do not own that item.' };
    return res.redirect('/inventory');
  }

  let col = null;
  if (owned.category === 'weapon') col = slot === 'backup' ? 'secondary_weapon_id' : 'primary_weapon_id';
  else if (owned.category === 'armor') col = slot === 'backup' ? 'backup_armor_id' : 'armor_id';
  else if (owned.category === 'vehicle') col = slot === 'backup' ? 'backup_vehicle_id' : 'vehicle_id';
  else if (owned.category === 'gadget') col = 'gadget_id';
  else {
    req.session.flash = { type: 'error', message: 'That item cannot be equipped.' };
    return res.redirect('/inventory');
  }

  db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(itemId, req.user.id);
  req.session.flash = { type: 'success', message: `Equipped ${owned.name} (${slot}).` };
  res.redirect('/inventory');
});

router.post('/inventory/unequip', requireAuth, (req, res) => {
  const slot = req.body.slot;
  const map = {
    primary: 'primary_weapon_id',
    secondary: 'secondary_weapon_id',
    armor: 'armor_id',
    backup_armor: 'backup_armor_id',
    vehicle: 'vehicle_id',
    backup_vehicle: 'backup_vehicle_id',
    gadget: 'gadget_id',
  };
  if (map[slot]) {
    db.prepare(`UPDATE users SET ${map[slot]} = NULL WHERE id = ?`).run(req.user.id);
    req.session.flash = { type: 'info', message: 'Slot unequipped.' };
  }
  res.redirect('/inventory');
});

router.post('/inventory/save-preset', requireAuth, (req, res) => {
  const presetName = req.body.preset_name;
  if (!GEAR_CLASSES.includes(presetName)) return res.redirect('/inventory');
  const u = req.user;
  db.prepare(`
    INSERT INTO user_gear_presets (user_id, preset_name, primary_weapon_id, secondary_weapon_id, armor_id, backup_armor_id, vehicle_id, backup_vehicle_id, gadget_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, preset_name) DO UPDATE SET
      primary_weapon_id = excluded.primary_weapon_id,
      secondary_weapon_id = excluded.secondary_weapon_id,
      armor_id = excluded.armor_id,
      backup_armor_id = excluded.backup_armor_id,
      vehicle_id = excluded.vehicle_id,
      backup_vehicle_id = excluded.backup_vehicle_id,
      gadget_id = excluded.gadget_id
  `).run(u.id, presetName, u.primary_weapon_id, u.secondary_weapon_id, u.armor_id, u.backup_armor_id, u.vehicle_id, u.backup_vehicle_id, u.gadget_id);

  req.session.flash = { type: 'success', message: `Saved current gear loadout to "${presetName}"!` };
  res.redirect('/inventory');
});

router.post('/inventory/use', requireAuth, (req, res) => {
  const itemId = parseInt(req.body.item_id, 10);
  const now = Math.floor(Date.now() / 1000);

  const tx = db.transaction(() => {
    const owned = db.prepare(`
      SELECT ui.quantity, i.* FROM user_inventory ui JOIN items i ON i.id = ui.item_id
      WHERE ui.user_id = ? AND ui.item_id = ?
    `).get(req.user.id, itemId);
    if (!owned) throw new Error('Item not found in inventory.');

    if (owned.quantity === 1) db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(req.user.id, itemId);
    else db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE user_id = ? AND item_id = ?').run(req.user.id, itemId);

    switch (owned.effect_type) {
      case 'pain_killers':
        db.prepare("UPDATE users SET hp = MIN(max_hp, hp + 250), hospital_until = 0, hospital_reason = '' WHERE id = ?").run(req.user.id);
        return 'Took Pain Killers (+250 HP & Hospital cleared)!';
      case 'no_doze':
        db.prepare('UPDATE users SET awake = MIN(max_awake, awake + 25) WHERE id = ?').run(req.user.id);
        return 'Took No-Doze (+25 Awake)!';
      case 'steroids':
        db.prepare(`
          INSERT INTO user_drug_effects (user_id, drug_name, stat_type, bonus_pct, expires_at) VALUES (?, 'Steroids', 'strength', 25, ?)
          ON CONFLICT(user_id, drug_name) DO UPDATE SET expires_at = excluded.expires_at
        `).run(req.user.id, now + 900);
        return 'Took Steroids (+25% Strength for 15 minutes)!';
      case 'cocaine':
        db.prepare(`
          INSERT INTO user_drug_effects (user_id, drug_name, stat_type, bonus_pct, expires_at) VALUES (?, 'Cocaine', 'speed', 30, ?)
          ON CONFLICT(user_id, drug_name) DO UPDATE SET expires_at = excluded.expires_at
        `).run(req.user.id, now + 900);
        return 'Took Cocaine (+30% Speed for 15 minutes)!';
      case 'pcp':
        db.prepare(`
          INSERT INTO user_drug_effects (user_id, drug_name, stat_type, bonus_pct, expires_at) VALUES (?, 'PCP', 'defense', 25, ?)
          ON CONFLICT(user_id, drug_name) DO UPDATE SET expires_at = excluded.expires_at
        `).run(req.user.id, now + 900);
        return 'Took PCP (+25% Defense for 15 minutes)!';
      case 'birth_control':
        db.prepare('UPDATE users SET birth_control_until = ? WHERE id = ?').run(now + 7 * 86400, req.user.id);
        return 'Took Birth Control (protected for 7 days).';
      case 'dirty_bomb_kit': {
        const wire = ['Red', 'Blue', 'Green', 'Yellow'][randomInt(0, 3)];
        db.prepare("INSERT INTO dirty_bombs (city_id, correct_wire, clue_text, status, planted_at) VALUES (?, ?, ?, 'active', ?)")
          .run(req.user.city_id, wire, WIRE_CLUES[wire], now);
        db.prepare("INSERT INTO newspaper (author_id, category, headline, body, created_at) VALUES (?, 'ALERT', ?, ?, ?)")
          .run(req.user.id, `DIRTY BOMB PLANTED IN ${req.user.city_name.toUpperCase()}!`, `A Dirty Bomb has been armed in ${req.user.city_name}! Visit the City Hub immediately to cut the right wire.`, now);
        return `Armed a Dirty Bomb in ${req.user.city_name}!`;
      }
      default:
        return `Used ${owned.name}.`;
    }
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/inventory');
});

router.post('/inventory/sell', requireAuth, (req, res) => {
  const itemId = parseInt(req.body.item_id, 10);
  const owned = db.prepare(`
    SELECT ui.quantity, i.* FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND ui.item_id = ?
  `).get(req.user.id, itemId);
  if (!owned) return res.redirect('/inventory');

  db.transaction(() => {
    if (owned.quantity === 1) {
      db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(req.user.id, itemId);
      db.prepare(`
        UPDATE users SET
          primary_weapon_id = CASE WHEN primary_weapon_id = ? THEN NULL ELSE primary_weapon_id END,
          secondary_weapon_id = CASE WHEN secondary_weapon_id = ? THEN NULL ELSE secondary_weapon_id END,
          armor_id = CASE WHEN armor_id = ? THEN NULL ELSE armor_id END,
          backup_armor_id = CASE WHEN backup_armor_id = ? THEN NULL ELSE backup_armor_id END,
          vehicle_id = CASE WHEN vehicle_id = ? THEN NULL ELSE vehicle_id END,
          backup_vehicle_id = CASE WHEN backup_vehicle_id = ? THEN NULL ELSE backup_vehicle_id END,
          gadget_id = CASE WHEN gadget_id = ? THEN NULL ELSE gadget_id END
        WHERE id = ?
      `).run(itemId, itemId, itemId, itemId, itemId, itemId, itemId, req.user.id);
    } else {
      db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE user_id = ? AND item_id = ?').run(req.user.id, itemId);
    }
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(owned.sell_price, req.user.id);
  })();

  req.session.flash = { type: 'success', message: `Pawned 1x ${owned.name} for ${formatMoney(owned.sell_price)}.` };
  res.redirect('/inventory');
});

router.post('/bank/deposit-all', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const back = req.get('Referrer') || '/';
  if (!req.user.has_bank) {
    req.session.flash = { type: 'error', message: 'Open a Bank account first ($2,500) before using [dep]!' };
    return res.redirect('/bank');
  }
  if (req.user.cash < 1) {
    req.session.flash = { type: 'info', message: 'No cash on hand to deposit.' };
    return res.redirect(back);
  }
  const amt = req.user.cash;
  const newBal = req.user.bank_cash + amt;
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = 0, bank_cash = ? WHERE id = ?').run(newBal, req.user.id);
    db.prepare("INSERT INTO bank_logs (user_id, type, amount, balance_after, created_at) VALUES (?, 'deposit', ?, ?, ?)").run(req.user.id, amt, newBal, now);
  })();
  req.session.flash = { type: 'success', message: `Deposited ${formatMoney(amt)} into your Bank!` };
  res.redirect(back);
});

router.get('/bank', requireAuth, requireFree, (req, res) => {
  const logs = db.prepare('SELECT * FROM bank_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 15').all(req.user.id);
  res.render('bank', { title: 'Syndicate Bank', logs, openFee: 2500 });
});

router.post('/bank/open', requireAuth, requireFree, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  if (req.user.has_bank) return res.redirect('/bank');
  if (req.user.cash < 2500) {
    req.session.flash = { type: 'error', message: 'Opening a Bank account costs $2,500.' };
    return res.redirect('/bank');
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - 2500, has_bank = 1 WHERE id = ?').run(req.user.id);
    db.prepare("INSERT INTO bank_logs (user_id, type, amount, balance_after, created_at) VALUES (?, 'open', 2500, 0, ?)").run(req.user.id, now);
  })();
  req.session.flash = { type: 'success', message: 'Bank account opened for $2,500!' };
  res.redirect('/bank');
});

router.post('/bank/deposit', requireAuth, requireFree, (req, res) => {
  const amt = parseInt(req.body.amount, 10);
  const now = Math.floor(Date.now() / 1000);
  if (!req.user.has_bank || !Number.isInteger(amt) || amt < 1 || req.user.cash < amt) {
    req.session.flash = { type: 'error', message: 'Invalid deposit amount.' };
    return res.redirect('/bank');
  }
  const newBal = req.user.bank_cash + amt;
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ?, bank_cash = ? WHERE id = ?').run(amt, newBal, req.user.id);
    db.prepare("INSERT INTO bank_logs (user_id, type, amount, balance_after, created_at) VALUES (?, 'deposit', ?, ?, ?)").run(req.user.id, amt, newBal, now);
  })();
  req.session.flash = { type: 'success', message: `Deposited ${formatMoney(amt)} into your Bank!` };
  res.redirect('/bank');
});

router.post('/bank/withdraw', requireAuth, requireFree, (req, res) => {
  const amt = parseInt(req.body.amount, 10);
  const now = Math.floor(Date.now() / 1000);
  if (!req.user.has_bank || !Number.isInteger(amt) || amt < 1 || req.user.bank_cash < amt) {
    req.session.flash = { type: 'error', message: 'Invalid withdrawal amount.' };
    return res.redirect('/bank');
  }
  const newBal = req.user.bank_cash - amt;
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash + ?, bank_cash = ? WHERE id = ?').run(amt, newBal, req.user.id);
    db.prepare("INSERT INTO bank_logs (user_id, type, amount, balance_after, created_at) VALUES (?, 'withdraw', ?, ?, ?)").run(req.user.id, amt, newBal, now);
  })();
  req.session.flash = { type: 'success', message: `Withdrew ${formatMoney(amt)} to your pocket.` };
  res.redirect('/bank');
});

router.post('/bank/rollover-now', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE users SET last_rollover_at = ? WHERE id = ?').run(now - 86405, req.user.id);
  regenerateUser(req.user.id);
  req.session.flash = { type: 'success', message: 'Daily Rollover executed! Bank interest, Job pay/stats, Territories, Nightclubs & Lab payouts processed.' };
  res.redirect('/bank');
});

router.get('/portfolio', requireAuth, requireFree, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const stocks = db.prepare('SELECT * FROM stocks').all();
  for (const s of stocks) {
    const ticks = Math.min(8, Math.floor((now - s.last_tick_at) / 300));
    if (ticks > 0) {
      let prev = s.current_price;
      let curr = s.current_price;
      for (let i = 0; i < ticks; i++) {
        prev = curr;
        curr = Math.max(s.min_price, Math.min(s.max_price, Math.round(curr * (1 + (Math.random() * 2 - 1) * s.volatility))));
      }
      db.prepare('UPDATE stocks SET current_price = ?, prev_price = ?, last_tick_at = ? WHERE id = ?')
        .run(curr, prev, s.last_tick_at + ticks * 300, s.id);
    }
  }
  const freshStocks = db.prepare('SELECT * FROM stocks ORDER BY id ASC').all();
  const holdings = db.prepare(`
    SELECT us.*, s.ticker, s.name, s.current_price FROM user_stocks us
    JOIN stocks s ON s.id = us.stock_id WHERE us.user_id = ?
  `).all(req.user.id);
  const totalValue = holdings.reduce((a, b) => a + b.shares * b.current_price, 0);
  const totalCost = holdings.reduce((a, b) => a + b.shares * b.avg_buy_price, 0);
  res.render('portfolio', { title: 'Your Portfolio', stocks: freshStocks, holdings, totalValue, totalCost, netProfit: totalValue - totalCost });
});

router.post('/portfolio/buy', requireAuth, requireFree, (req, res) => {
  const stockId = parseInt(req.body.stock_id, 10);
  const shares = parseInt(req.body.shares, 10);
  const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(stockId);
  if (!stock || !Number.isInteger(shares) || shares < 1) return res.redirect('/portfolio');
  const total = stock.current_price * shares;
  if (req.user.cash < total) {
    req.session.flash = { type: 'error', message: `Requires ${formatMoney(total)} cash.` };
    return res.redirect('/portfolio');
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(total, req.user.id);
    const ex = db.prepare('SELECT * FROM user_stocks WHERE user_id = ? AND stock_id = ?').get(req.user.id, stock.id);
    if (ex) {
      const ns = ex.shares + shares;
      const avg = Math.round(((ex.shares * ex.avg_buy_price) + total) / ns);
      db.prepare('UPDATE user_stocks SET shares = ?, avg_buy_price = ? WHERE id = ?').run(ns, avg, ex.id);
    } else {
      db.prepare('INSERT INTO user_stocks (user_id, stock_id, shares, avg_buy_price) VALUES (?, ?, ?, ?)').run(req.user.id, stock.id, shares, stock.current_price);
    }
  })();
  req.session.flash = { type: 'success', message: `Bought ${shares} shares of ${stock.ticker} for ${formatMoney(total)}.` };
  res.redirect('/portfolio');
});

router.post('/portfolio/sell', requireAuth, requireFree, (req, res) => {
  const stockId = parseInt(req.body.stock_id, 10);
  const shares = parseInt(req.body.shares, 10);
  const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(stockId);
  const hold = db.prepare('SELECT * FROM user_stocks WHERE user_id = ? AND stock_id = ?').get(req.user.id, stockId);
  if (!stock || !hold || !Number.isInteger(shares) || shares < 1 || hold.shares < shares) return res.redirect('/portfolio');

  const payout = stock.current_price * shares;
  db.transaction(() => {
    if (hold.shares === shares) db.prepare('DELETE FROM user_stocks WHERE id = ?').run(hold.id);
    else db.prepare('UPDATE user_stocks SET shares = shares - ? WHERE id = ?').run(shares, hold.id);
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(payout, req.user.id);
  })();
  req.session.flash = { type: 'success', message: `Sold ${shares} shares of ${stock.ticker} for ${formatMoney(payout)}.` };
  res.redirect('/portfolio');
});

router.get('/challenge', requireAuth, requireFree, (req, res) => {
  const openChallenges = db.prepare(`
    SELECT c.*, u.username AS challenger_name, u.level AS challenger_level, o.username AS opponent_name
    FROM challenges c JOIN users u ON u.id = c.challenger_id LEFT JOIN users o ON o.id = c.opponent_id
    WHERE c.status = 'open' ORDER BY c.created_at DESC
  `).all();
  const recentCompleted = db.prepare("SELECT * FROM challenges WHERE status = 'completed' ORDER BY completed_at DESC LIMIT 10").all();
  const players = db.prepare('SELECT id, username, level FROM users WHERE id != ? ORDER BY username ASC').all(req.user.id);
  res.render('challenge', { title: 'Challenge', openChallenges, recentCompleted, players });
});

router.post('/challenge/create', requireAuth, requireFree, (req, res) => {
  const wagerType = req.body.wager_type === 'points' ? 'points' : 'cash';
  const amount = parseInt(req.body.wager_amount, 10);
  const oppId = parseInt(req.body.opponent_id, 10) || null;
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(amount) || amount < 1) return res.redirect('/challenge');
  if (wagerType === 'cash' && req.user.cash < amount) {
    req.session.flash = { type: 'error', message: 'Not enough cash.' };
    return res.redirect('/challenge');
  }
  if (wagerType === 'points' && req.user.points < amount) {
    req.session.flash = { type: 'error', message: 'Not enough Points.' };
    return res.redirect('/challenge');
  }
  db.transaction(() => {
    if (wagerType === 'cash') db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(amount, req.user.id);
    else db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(amount, req.user.id);
    db.prepare("INSERT INTO challenges (challenger_id, opponent_id, wager_type, wager_amount, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)")
      .run(req.user.id, oppId, wagerType, amount, now);
  })();
  req.session.flash = { type: 'success', message: 'Challenge posted!' };
  res.redirect('/challenge');
});

router.post('/challenge/accept', requireAuth, requireFree, (req, res) => {
  const id = parseInt(req.body.challenge_id, 10);
  const ch = db.prepare("SELECT * FROM challenges WHERE id = ? AND status = 'open'").get(id);
  if (!ch || ch.challenger_id === req.user.id) return res.redirect('/challenge');
  if (ch.wager_type === 'cash' && req.user.cash < ch.wager_amount) {
    req.session.flash = { type: 'error', message: 'Not enough cash to accept.' };
    return res.redirect('/challenge');
  }
  if (ch.wager_type === 'points' && req.user.points < ch.wager_amount) {
    req.session.flash = { type: 'error', message: 'Not enough Points to accept.' };
    return res.redirect('/challenge');
  }

  const now = Math.floor(Date.now() / 1000);
  const challenger = db.prepare('SELECT username FROM users WHERE id = ?').get(ch.challenger_id);
  const won = Math.random() < 0.52;
  const winnerId = won ? req.user.id : ch.challenger_id;
  const winnerName = won ? req.user.username : challenger.username;
  const pot = ch.wager_amount * 2;
  const logText = `${winnerName} won ${ch.wager_type === 'cash' ? formatMoney(pot) : pot + ' Points'} in a Challenge duel!`;

  db.transaction(() => {
    if (ch.wager_type === 'cash') {
      db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(ch.wager_amount, req.user.id);
      db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(pot, winnerId);
    } else {
      db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(ch.wager_amount, req.user.id);
      db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(pot, winnerId);
    }
    db.prepare("UPDATE challenges SET opponent_id = ?, status = 'completed', winner_id = ?, log_text = ?, completed_at = ? WHERE id = ?")
      .run(req.user.id, winnerId, logText, now, ch.id);
  })();
  req.session.flash = { type: won ? 'success' : 'error', message: logText };
  res.redirect('/challenge');
});

router.get('/bounties', requireAuth, (req, res) => {
  const isSniper = req.user.active_gear_class === 'Sniper Gear';
  const activeBounties = db.prepare(`
    SELECT b.*, t.username AS target_name, t.level AS target_level, t.bot_type, t.city_id AS target_city_id,
           c.name AS target_city, p.username AS placer_name
    FROM bounties b
    JOIN users t ON t.id = b.target_id
    JOIN cities c ON c.id = t.city_id
    JOIN users p ON p.id = b.placed_by_id
    WHERE b.claimed_by_id IS NULL
    ORDER BY b.amount DESC, b.created_at DESC
  `).all();

  const targets = db.prepare('SELECT id, username, level FROM users WHERE id != ? ORDER BY username ASC').all(req.user.id);
  res.render('bounties', { title: 'Hit List', activeBounties, targets, isSniper });
});

router.post('/bounties/place', requireAuth, (req, res) => {
  const targetId = parseInt(req.body.target_id, 10);
  const amount = parseInt(req.body.amount, 10);
  const anonymous = req.body.anonymous ? 1 : 0;
  const reason = (req.body.reason || '').trim().slice(0, 140);
  const nerveCost = Math.max(5, Math.round(req.user.max_nerve * 0.10));
  const now = Math.floor(Date.now() / 1000);

  if (targetId === req.user.id || !Number.isInteger(amount) || amount < 10000) {
    req.session.flash = { type: 'error', message: 'Minimum Hit List bounty is $10,000.' };
    return res.redirect('/bounties');
  }
  const target = db.prepare('SELECT id, username, active_gear_class FROM users WHERE id = ?').get(targetId);
  if (!target) return res.redirect('/bounties');

  const kingpinMult = target.active_gear_class === 'Kingpin Gear' ? 1.25 : 1.0;
  const anonMult = anonymous ? 1.15 : 1.0;
  const totalCost = Math.round(amount * kingpinMult * anonMult);

  if (req.user.cash < totalCost || req.user.nerve < nerveCost) {
    req.session.flash = { type: 'error', message: `Requires ${formatMoney(totalCost)} cash and ${nerveCost} Nerve.` };
    return res.redirect('/bounties');
  }

  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ?, nerve = nerve - ? WHERE id = ?').run(totalCost, nerveCost, req.user.id);
    db.prepare('INSERT INTO bounties (target_id, placed_by_id, amount, anonymous, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(target.id, req.user.id, amount, anonymous, reason, now);
    addEvent(target.id, `Hit List: ${anonymous ? 'Anonymous' : req.user.username} placed a ${formatMoney(amount)} bounty on your head!`);
  })();

  req.session.flash = { type: 'success', message: `Marked ${target.username} for death (${formatMoney(amount)})!` };
  res.redirect('/bounties');
});

router.get('/jail', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const inmates = db.prepare(`
    SELECT u.id, u.username, u.level, u.city_id, u.jail_cell, u.jail_until, u.jail_reason, c.name AS city_name
    FROM users u JOIN cities c ON c.id = u.city_id
    WHERE u.jail_until > ? ORDER BY u.jail_until ASC
  `).all(now).map((i) => ({ ...i, remaining: Math.max(0, i.jail_until - now) }));

  const isEnforcer = req.user.active_gear_class === 'Enforcer Gear';
  const isNinja = req.user.active_gear_class === 'Ninja Gear';
  const mostWanted = isEnforcer
    ? db.prepare(`
        SELECT u.id, u.username, u.level, u.wanted_stars, c.name AS city_name
        FROM users u JOIN cities c ON c.id = u.city_id
        WHERE u.wanted_stars >= 10 AND u.jail_until <= ? AND u.id != ?
        ORDER BY u.wanted_stars DESC
      `).all(now, req.user.id)
    : [];

  res.render('jail', { title: 'County Jail', inmates, isEnforcer, isNinja, mostWanted });
});

router.post('/jail/bust', requireAuth, (req, res) => {
  const targetId = parseInt(req.body.target_id, 10);
  const now = Math.floor(Date.now() / 1000);
  if (req.user.active_gear_class === 'Enforcer Gear') {
    req.session.flash = { type: 'error', message: 'Enforcers cannot bust inmates out of Jail!' };
    return res.redirect('/jail');
  }
  if (req.user.arrests_succeeded > 0) {
    req.session.flash = { type: 'error', message: 'You already chose the Enforcer Arrest path and cannot break inmates out.' };
    return res.redirect('/jail');
  }
  if (req.user.in_jail || req.user.in_hospital) {
    req.session.flash = { type: 'error', message: 'You must be free to bust someone out.' };
    return res.redirect('/jail');
  }
  if (req.user.nerve < 10) {
    req.session.flash = { type: 'error', message: 'Jailbreaks require at least 10 Nerve.' };
    return res.redirect('/jail');
  }
  const inmate = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!inmate || inmate.jail_until <= now) return res.redirect('/jail');

  const isNinja = req.user.active_gear_class === 'Ninja Gear';
  if (!isNinja && inmate.city_id !== req.user.city_id) {
    req.session.flash = { type: 'error', message: 'Only Ninja Gear lets you bust inmates in other cities!' };
    return res.redirect('/jail');
  }

  db.prepare('UPDATE users SET nerve = nerve - 10 WHERE id = ?').run(req.user.id);
  const chance = Math.min(88, Math.max(20, Math.round(45 + (req.user.eff_speed - inmate.level * 5) * 0.25)));
  if (Math.random() * 100 <= chance) {
    db.transaction(() => {
      db.prepare("UPDATE users SET jail_until = 0, jail_reason = '' WHERE id = ?").run(inmate.id);
      db.prepare('UPDATE users SET xp = xp + 500, busts_succeeded = busts_succeeded + 1 WHERE id = ?').run(req.user.id);
      addEvent(inmate.id, `${req.user.username} busted you out of Jail Cell #${inmate.jail_cell}!`);
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      applyLevelUps(u);
    })();
    req.session.flash = { type: 'success', message: `Busted ${inmate.username} out of Cell #${inmate.jail_cell} (+500 XP)!` };
  } else {
    db.prepare("UPDATE users SET jail_until = ?, jail_cell = ?, jail_reason = 'Caught attempting a Jailbreak', jailed_count = jailed_count + 1 WHERE id = ?")
      .run(now + 300, randomInt(1, 8), req.user.id);
    req.session.flash = { type: 'error', message: `Guards caught you trying to bust ${inmate.username}! Locked up for 5 minutes.` };
  }
  res.redirect('/jail');
});

router.post('/jail/arrest', requireAuth, (req, res) => {
  const targetId = parseInt(req.body.target_id, 10);
  const now = Math.floor(Date.now() / 1000);
  if (req.user.active_gear_class !== 'Enforcer Gear') {
    req.session.flash = { type: 'error', message: 'Equip Enforcer Gear to arrest Most Wanted suspects!' };
    return res.redirect('/jail');
  }
  if (req.user.busts_succeeded > 0) {
    req.session.flash = { type: 'error', message: 'You already broke inmates out of Jail and cannot make arrests.' };
    return res.redirect('/jail');
  }
  const suspect = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!suspect || suspect.wanted_stars < 10) return res.redirect('/jail');

  db.transaction(() => {
    db.prepare("UPDATE users SET jail_until = ?, jail_cell = ?, jail_reason = 'Arrested by Syndicate Enforcer', wanted_stars = 0 WHERE id = ?")
      .run(now + 300, randomInt(1, 8), suspect.id);
    db.prepare('UPDATE users SET xp = xp + 500, arrests_succeeded = arrests_succeeded + 1, popo_calls = popo_calls + 1 WHERE id = ?')
      .run(req.user.id);
    addEvent(suspect.id, `Enforcer ${req.user.username} cuffed and locked you in Jail!`);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    applyLevelUps(u);
  })();

  req.session.flash = { type: 'success', message: `Arrested ${suspect.username}! Earned +500 XP.` };
  res.redirect('/jail');
});

router.get('/hospital', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const patients = db.prepare(`
    SELECT u.id, u.username, u.level, u.hospital_until, u.hospital_reason, c.name AS city_name
    FROM users u JOIN cities c ON c.id = u.city_id
    WHERE u.hospital_until > ? ORDER BY u.hospital_until ASC
  `).all(now).map((p) => ({ ...p, remaining: Math.max(0, p.hospital_until - now) }));

  res.render('hospital', { title: 'City Hospital', patients });
});

router.post('/hospital/heal', requireAuth, (req, res) => {
  const cost = 1000;
  if (req.user.bank_cash < cost && req.user.cash < cost) {
    req.session.flash = { type: 'error', message: 'One-shot Hospital heal costs $1,000.' };
    return res.redirect('/hospital');
  }
  if (req.user.bank_cash >= cost) {
    db.prepare("UPDATE users SET bank_cash = bank_cash - ?, hp = max_hp, hospital_until = 0, hospital_reason = '' WHERE id = ?")
      .run(cost, req.user.id);
  } else {
    db.prepare("UPDATE users SET cash = cash - ?, hp = max_hp, hospital_until = 0, hospital_reason = '' WHERE id = ?")
      .run(cost, req.user.id);
  }
  req.session.flash = { type: 'success', message: 'One-shot Hospital treatment complete — Health restored to 100%!' };
  res.redirect('/hospital');
});

router.get('/gangs', requireAuth, (req, res) => {
  const allGangs = db.prepare(`
    SELECT g.*, u.username AS leader_name, (SELECT COUNT(*) FROM users WHERE gang_id = g.id) AS member_count
    FROM gangs g LEFT JOIN users u ON u.id = g.leader_id ORDER BY g.respect DESC
  `).all();

  let myGang = null;
  let members = [];
  if (req.user.gang_id) {
    myGang = db.prepare('SELECT * FROM gangs WHERE id = ?').get(req.user.gang_id);
    members = db.prepare(`
      SELECT u.id, u.username, u.level, u.gang_rank, ROUND(s.strength + s.defense + s.speed, 1) AS total_stats
      FROM users u JOIN user_stats s ON s.user_id = u.id WHERE u.gang_id = ? ORDER BY u.level DESC
    `).all(req.user.gang_id);
  }
  res.render('gangs', { title: 'Your Gang', allGangs, myGang, members });
});

router.post('/gangs/create', requireAuth, (req, res) => {
  const name = (req.body.name || '').trim();
  const tag = (req.body.tag || '').trim().toUpperCase();
  const desc = (req.body.description || '').trim().slice(0, 180);
  const now = Math.floor(Date.now() / 1000);
  if (name.length < 3 || !/^[A-Z0-9]{2,5}$/.test(tag) || req.user.gang_id || req.user.cash < 25000) {
    req.session.flash = { type: 'error', message: 'Requires $25,000 cash, valid name, and 2–5 char tag.' };
    return res.redirect('/gangs');
  }
  try {
    db.transaction(() => {
      db.prepare('UPDATE users SET cash = cash - 25000 WHERE id = ?').run(req.user.id);
      const info = db.prepare('INSERT INTO gangs (name, tag, description, banner_text, leader_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(name, tag, desc, name.toUpperCase(), req.user.id, now);
      db.prepare("UPDATE users SET gang_id = ?, gang_rank = 'Boss' WHERE id = ?").run(info.lastInsertRowid, req.user.id);
    })();
    req.session.flash = { type: 'success', message: `Founded [${tag}] ${name}!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gang name or tag already exists.' };
  }
  res.redirect('/gangs');
});

router.post('/gangs/join', requireAuth, (req, res) => {
  const gangId = parseInt(req.body.gang_id, 10);
  if (req.user.gang_id) return res.redirect('/gangs');
  db.prepare("UPDATE users SET gang_id = ?, gang_rank = 'Recruit' WHERE id = ?").run(gangId, req.user.id);
  req.session.flash = { type: 'success', message: 'Joined the Gang as Recruit!' };
  res.redirect('/gangs');
});

router.post('/gangs/leave', requireAuth, (req, res) => {
  if (!req.user.gang_id) return res.redirect('/gangs');
  db.prepare("UPDATE users SET gang_id = NULL, gang_rank = 'Recruit' WHERE id = ?").run(req.user.id);
  req.session.flash = { type: 'info', message: 'You left the Gang.' };
  res.redirect('/gangs');
});

router.post('/gangs/rank', requireAuth, (req, res) => {
  const memberId = parseInt(req.body.member_id, 10);
  const rank = req.body.rank;
  const ranks = ['Boss', 'UnderBoss', 'Consigliere', 'Capo', 'Lieutenant', 'Soldier', 'Recruit'];
  if (!req.user.gang_id || !ranks.includes(rank)) return res.redirect('/gangs');
  const g = db.prepare('SELECT * FROM gangs WHERE id = ?').get(req.user.gang_id);
  if (g.leader_id !== req.user.id && req.user.gang_rank !== 'UnderBoss') {
    req.session.flash = { type: 'error', message: 'Only Boss or UnderBoss can assign ranks.' };
    return res.redirect('/gangs');
  }
  db.prepare('UPDATE users SET gang_rank = ? WHERE id = ? AND gang_id = ?').run(rank, memberId, g.id);
  req.session.flash = { type: 'success', message: `Updated member rank to ${rank}.` };
  res.redirect('/gangs');
});

router.post('/gangs/banner', requireAuth, (req, res) => {
  if (!req.user.gang_id) return res.redirect('/gangs');
  const g = db.prepare('SELECT * FROM gangs WHERE id = ?').get(req.user.gang_id);
  if (g.leader_id !== req.user.id) {
    req.session.flash = { type: 'error', message: 'Only the Gang Boss can edit the Gang Banner.' };
    return res.redirect('/gangs');
  }
  const bannerText = (req.body.banner_text || '').trim().toUpperCase().slice(0, 32);
  db.prepare('UPDATE gangs SET banner_text = ? WHERE id = ?').run(bannerText, g.id);
  req.session.flash = { type: 'success', message: 'Gang Banner updated!' };
  res.redirect('/gangs');
});

router.post('/gangs/vault', requireAuth, (req, res) => {
  const act = req.body.action;
  const amt = parseInt(req.body.amount, 10);
  if (!req.user.gang_id || !Number.isInteger(amt) || amt < 1) return res.redirect('/gangs');
  const g = db.prepare('SELECT * FROM gangs WHERE id = ?').get(req.user.gang_id);
  if (act === 'deposit' && req.user.cash >= amt) {
    db.transaction(() => {
      db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(amt, req.user.id);
      db.prepare('UPDATE gangs SET vault_cash = vault_cash + ? WHERE id = ?').run(amt, g.id);
    })();
    req.session.flash = { type: 'success', message: `Deposited ${formatMoney(amt)} to Gang Vault.` };
  } else if (act === 'withdraw' && g.leader_id === req.user.id && g.vault_cash >= amt) {
    db.transaction(() => {
      db.prepare('UPDATE gangs SET vault_cash = vault_cash - ? WHERE id = ?').run(amt, g.id);
      db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(amt, req.user.id);
    })();
    req.session.flash = { type: 'success', message: `Withdrew ${formatMoney(amt)} from Gang Vault.` };
  }
  res.redirect('/gangs');
});

router.get('/targets', requireAuth, (req, res) => {
  const targets = db.prepare(`
    SELECT ut.id AS entry_id, ut.note, u.id, u.username, u.level, c.name AS city_name
    FROM user_targets ut JOIN users u ON u.id = ut.target_id JOIN cities c ON c.id = u.city_id
    WHERE ut.user_id = ? ORDER BY u.level ASC
  `).all(req.user.id);
  const allPlayers = db.prepare('SELECT id, username, level FROM users WHERE id != ? ORDER BY username ASC').all(req.user.id);
  res.render('targets', { title: 'Targets', targets, allPlayers });
});

router.post('/targets/add', requireAuth, (req, res) => {
  const targetId = parseInt(req.body.target_id, 10);
  const note = (req.body.note || '').trim().slice(0, 120);
  if (targetId && targetId !== req.user.id) {
    db.prepare(`
      INSERT INTO user_targets (user_id, target_id, note, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, target_id) DO UPDATE SET note = excluded.note
    `).run(req.user.id, targetId, note, Math.floor(Date.now() / 1000));
    req.session.flash = { type: 'success', message: 'Target saved.' };
  }
  res.redirect('/targets');
});

router.post('/targets/remove', requireAuth, (req, res) => {
  db.prepare('DELETE FROM user_targets WHERE id = ? AND user_id = ?').run(parseInt(req.body.entry_id, 10), req.user.id);
  res.redirect('/targets');
});

router.get('/events', requireAuth, (req, res) => {
  const events = db.prepare('SELECT * FROM events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user.id);
  db.prepare('UPDATE events SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(req.user.id);
  res.locals.unreadEvents = 0;
  res.render('events', { title: 'Events', events });
});

router.post('/events/clear', requireAuth, (req, res) => {
  db.prepare('DELETE FROM events WHERE user_id = ?').run(req.user.id);
  res.redirect('/events');
});

router.get('/mail', requireAuth, (req, res) => {
  const inbox = db.prepare(`
    SELECT m.*, u.username AS sender_name FROM messages m JOIN users u ON u.id = m.sender_id
    WHERE m.recipient_id = ? ORDER BY m.created_at DESC LIMIT 30
  `).all(req.user.id);
  db.prepare('UPDATE messages SET is_read = 1 WHERE recipient_id = ? AND is_read = 0').run(req.user.id);
  res.locals.unreadMail = 0;
  res.render('mail', { title: 'Mailbox', inbox, toUser: (req.query.to || '').trim() });
});

router.post('/mail/send', requireAuth, (req, res) => {
  const to = (req.body.recipient || '').trim();
  const subject = (req.body.subject || 'Yo').trim().slice(0, 80);
  const body = (req.body.body || '').trim().slice(0, 1000);
  const rec = db.prepare('SELECT id, username FROM users WHERE LOWER(username) = LOWER(?)').get(to);
  if (!rec || !body) {
    req.session.flash = { type: 'error', message: 'Invalid recipient or empty message.' };
    return res.redirect('/mail');
  }
  db.prepare('INSERT INTO messages (sender_id, recipient_id, subject, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.id, rec.id, subject, body, Math.floor(Date.now() / 1000));
  req.session.flash = { type: 'success', message: `Sent mail to ${rec.username}.` };
  res.redirect('/mail');
});

router.post('/shoutbox/post', requireAuth, (req, res) => {
  const msg = (req.body.message || '').trim().slice(0, 140);
  if (msg) {
    db.prepare('INSERT INTO shoutbox (user_id, message, created_at) VALUES (?, ?, ?)').run(req.user.id, msg, Math.floor(Date.now() / 1000));
  }
  res.redirect(req.get('Referrer') || '/city');
});

router.get('/newspaper', requireAuth, (req, res) => {
  const articles = db.prepare(`
    SELECT n.*, u.username AS author_name FROM newspaper n LEFT JOIN users u ON u.id = n.author_id
    ORDER BY n.created_at DESC LIMIT 30
  `).all();
  const hasGrenade = db.prepare(`
    SELECT ui.quantity FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND i.name = 'Frag Grenade'
  `).get(req.user.id);
  res.render('newspaper', { title: 'The Infinite Times', articles, hasGrenade: !!(hasGrenade && hasGrenade.quantity > 0) });
});

router.post('/newspaper/post', requireAuth, (req, res) => {
  const headline = (req.body.headline || '').trim().slice(0, 90);
  const body = (req.body.body || '').trim().slice(0, 500);
  if (headline.length < 3 || body.length < 3) return res.redirect('/newspaper');
  const cost = Math.max(50, (headline.length + body.length) * 5);
  if (req.user.cash < cost) {
    req.session.flash = { type: 'error', message: `Publishing this ad costs ${formatMoney(cost)} ($5 per letter).` };
    return res.redirect('/newspaper');
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(cost, req.user.id);
    db.prepare("INSERT INTO newspaper (author_id, category, headline, body, created_at) VALUES (?, 'Classified', ?, ?, ?)")
      .run(req.user.id, headline, body, Math.floor(Date.now() / 1000));
  })();
  req.session.flash = { type: 'success', message: `Ad printed in The Infinite Times for ${formatMoney(cost)} ($5/letter)!` };
  res.redirect('/newspaper');
});

router.post('/newspaper/grenade', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const gren = db.prepare(`
    SELECT ui.quantity, i.id FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND i.name = 'Frag Grenade'
  `).get(req.user.id);
  if (!gren || gren.quantity < 1) {
    req.session.flash = { type: 'error', message: 'You need a Frag Grenade from the Pawn Shop or Hit List!' };
    return res.redirect('/newspaper');
  }
  db.transaction(() => {
    if (gren.quantity === 1) db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(req.user.id, gren.id);
    else db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE user_id = ? AND item_id = ?').run(req.user.id, gren.id);
    db.prepare("INSERT INTO newspaper (author_id, category, headline, body, created_at) VALUES (?, 'BOOM!', 'FRAG GRENADE DETONATED IN THE PRESS!', ?, ?)")
      .run(req.user.id, `${req.user.username} tossed a Frag Grenade into The Infinite Times!`, now);
  })();
  req.session.flash = { type: 'success', message: 'KABOOM! You rattled The Infinite Times with a Frag Grenade!' };
  res.redirect('/newspaper');
});

router.get('/relations', requireAuth, (req, res) => {
  const relations = db.prepare(`
    SELECT ur.*, u.username, u.level, c.name AS city_name
    FROM user_relations ur JOIN users u ON u.id = ur.other_id JOIN cities c ON c.id = u.city_id
    WHERE ur.user_id = ? ORDER BY ur.relation ASC, u.username ASC
  `).all(req.user.id);
  res.render('relations', { title: 'Friends & Enemies', relations });
});

router.post('/relations/set', requireAuth, (req, res) => {
  const otherId = parseInt(req.body.other_id, 10);
  const rel = req.body.relation === 'enemy' ? 'enemy' : 'friend';
  if (otherId && otherId !== req.user.id) {
    db.prepare(`
      INSERT INTO user_relations (user_id, other_id, relation, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, other_id) DO UPDATE SET relation = excluded.relation
    `).run(req.user.id, otherId, rel, Math.floor(Date.now() / 1000));
    req.session.flash = { type: 'success', message: `Marked player as ${rel}.` };
  }
  res.redirect(req.get('Referrer') || '/relations');
});

router.get('/invites', requireAuth, (req, res) => {
  const invites = db.prepare(`
    SELECT gi.*, g.name AS gang_name, g.tag AS gang_tag, u.username AS inviter_name
    FROM gang_invites gi
    JOIN gangs g ON g.id = gi.gang_id
    JOIN users u ON u.id = gi.invited_by_id
    WHERE gi.invited_user_id = ?
    ORDER BY gi.created_at DESC
  `).all(req.user.id);
  res.render('invites', { title: 'Invites', invites });
});

router.post('/invites/respond', requireAuth, (req, res) => {
  const inviteId = parseInt(req.body.invite_id, 10);
  const decision = req.body.decision;
  const inv = db.prepare('SELECT * FROM gang_invites WHERE id = ? AND invited_user_id = ?').get(inviteId, req.user.id);
  if (!inv) return res.redirect('/invites');

  if (decision === 'accept') {
    if (req.user.gang_id) {
      req.session.flash = { type: 'error', message: 'Leave your current Gang before accepting a new invite.' };
      return res.redirect('/invites');
    }
    db.transaction(() => {
      db.prepare("UPDATE users SET gang_id = ?, gang_rank = 'Recruit' WHERE id = ?").run(inv.gang_id, req.user.id);
      db.prepare('DELETE FROM gang_invites WHERE id = ?').run(inv.id);
    })();
    req.session.flash = { type: 'success', message: 'Accepted Gang Invite!' };
    return res.redirect('/gangs');
  } else {
    db.prepare('DELETE FROM gang_invites WHERE id = ?').run(inv.id);
    req.session.flash = { type: 'info', message: 'Declined Gang Invite.' };
    return res.redirect('/invites');
  }
});

router.get('/family', requireAuth, (req, res) => {
  const allKids = db.prepare(`
    SELECT k.*, u1.username AS p1_name, u2.username AS p2_name, kn.username AS kidnapper_name
    FROM kids k
    JOIN users u1 ON u1.id = k.parent1_id
    JOIN users u2 ON u2.id = k.parent2_id
    LEFT JOIN users kn ON kn.id = k.kidnapped_by_id
    ORDER BY k.created_at DESC LIMIT 30
  `).all();
  res.render('family', { title: 'Crew & Family', allKids });
});

router.post('/family/expand', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  if (!req.user.partner_id) {
    req.session.flash = { type: 'error', message: 'Marry a partner at The Chapel first!' };
    return res.redirect('/family');
  }
  if (!req.user.allow_romance) {
    req.session.flash = { type: 'error', message: 'You disabled family growth in Edit Profile.' };
    return res.redirect('/family');
  }
  if (req.user.birth_control_until > now) {
    req.session.flash = { type: 'info', message: 'Birth Control prevented pregnancy.' };
    return res.redirect('/family');
  }
  const names = ['Little Tony', 'Baby Carmine', 'Vinnie Jr.', 'Bella', 'Gino', 'Sienna', 'Rocco', 'Sofia'];
  const babyName = `${names[randomInt(0, names.length - 1)]} ${req.user.username.slice(0, 6)}`;
  db.prepare('INSERT INTO kids (name, parent1_id, parent2_id, created_at) VALUES (?, ?, ?, ?)')
    .run(babyName, req.user.id, req.user.partner_id, now);
  addEvent(req.user.partner_id, `Crew & Family: You and ${req.user.username} welcomed a new child: ${babyName}!`);
  req.session.flash = { type: 'success', message: `Congratulations! You and ${req.user.partner_name} welcomed ${babyName}!` };
  res.redirect('/family');
});

router.post('/family/kidnap', requireAuth, (req, res) => {
  const kidId = parseInt(req.body.kid_id, 10);
  const now = Math.floor(Date.now() / 1000);
  if (req.user.active_gear_class !== 'Archangel Gear') {
    req.session.flash = { type: 'error', message: 'Archangel Gear is required to kidnap rivals\' kids!' };
    return res.redirect('/family');
  }
  const kid = db.prepare('SELECT * FROM kids WHERE id = ?').get(kidId);
  if (!kid || kid.parent1_id === req.user.id || kid.parent2_id === req.user.id) return res.redirect('/family');
  if (kid.kidnapped_by_id || (now - kid.last_kidnapped_at) < 86400) {
    req.session.flash = { type: 'error', message: 'That child cannot be kidnapped right now (24h cooldown).' };
    return res.redirect('/family');
  }
  db.transaction(() => {
    db.prepare('UPDATE kids SET kidnapped_by_id = ?, last_kidnapped_at = ? WHERE id = ?').run(req.user.id, now, kid.id);
    db.prepare('UPDATE users SET xp = xp + 500, kidnaps_count = kidnaps_count + 1, wanted_stars = MIN(12, wanted_stars + 2) WHERE id = ?').run(req.user.id);
    addEvent(kid.parent1_id, `ALERT! ${req.user.username} kidnapped ${kid.name}!`);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    applyLevelUps(u);
  })();
  req.session.flash = { type: 'success', message: `Kidnapped ${kid.name} (+500 XP)!` };
  res.redirect('/family');
});

router.post('/family/rescue', requireAuth, (req, res) => {
  const kidId = parseInt(req.body.kid_id, 10);
  const kid = db.prepare('SELECT * FROM kids WHERE id = ?').get(kidId);
  if (!kid || !kid.kidnapped_by_id) {
    req.session.flash = { type: 'error', message: 'Too late — someone else already completed the rescue!' };
    return res.redirect('/family');
  }
  db.transaction(() => {
    db.prepare('UPDATE kids SET kidnapped_by_id = NULL WHERE id = ?').run(kid.id);
    db.prepare('UPDATE users SET points = points + 500, rescues_count = rescues_count + 1 WHERE id = ?').run(req.user.id);
    addEvent(kid.parent1_id, `${req.user.username} rescued ${kid.name} and returned them home!`);
  })();
  req.session.flash = { type: 'success', message: `Heroic Rescue! Saved ${kid.name} and earned +500 Points!` };
  res.redirect('/family');
});

router.get('/news', requireAuth, (req, res) => {
  const news = db.prepare("SELECT * FROM newspaper WHERE category IN ('Editorial','Staff') ORDER BY created_at DESC LIMIT 20").all();
  res.render('game_news', { title: 'Game News', news });
});

router.get('/how-to-play', requireAuth, (req, res) => {
  res.render('how_to_play', { title: 'How to Play Gangsters Infinite' });
});

router.get('/rules', requireAuth, (req, res) => {
  res.render('rules', { title: 'Game Rules' });
});

router.get('/edit-profile', requireAuth, (req, res) => {
  res.render('edit_profile', { title: 'Edit Profile' });
});

router.post('/edit-profile', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const bio = (req.body.bio || '').trim().slice(0, 240);
  const gender = req.body.gender === 'Female' ? 'Female' : 'Male';
  const allowRomance = req.body.allow_romance ? 1 : 0;
  const requestedHour = Math.max(0, Math.min(23, parseInt(req.body.rollover_hour, 10) || 0));
  let finalRolloverHour = req.user.rollover_hour;
  let lastChange = req.user.last_rollover_change_at;
  if (requestedHour !== req.user.rollover_hour) {
    if (lastChange > 0 && (now - lastChange) < 30 * 86400 && !req.user.is_admin) {
      req.session.flash = { type: 'error', message: 'Rollover hour can only be changed once every 30 days.' };
      return res.redirect('/edit-profile');
    }
    finalRolloverHour = requestedHour;
    lastChange = now;
  }
  const avatarUrl = (req.body.avatar_url || '/img/grimmy-avatar.svg').trim().slice(0, 200);
  const mediaUrl = (req.body.profile_media_url || '').trim().slice(0, 240);

  db.prepare('UPDATE users SET bio = ?, gender = ?, allow_romance = ?, rollover_hour = ?, last_rollover_change_at = ?, avatar_url = ?, profile_media_url = ? WHERE id = ?')
    .run(bio, gender, allowRomance, finalRolloverHour, lastChange, avatarUrl || '/img/grimmy-avatar.svg', mediaUrl, req.user.id);
  req.session.flash = { type: 'success', message: 'Profile settings updated!' };
  res.redirect('/edit-profile');
});

function logAdminAction(adminId, actionType, targetInfo, details) {
  const now = Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO admin_logs (admin_id, action_type, target_info, details, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(adminId, actionType, targetInfo, details, now);
}

router.get('/admin', requireAuth, requireAdmin, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const users = db.prepare(`
    SELECT u.id, u.username, u.email, u.level, u.xp, u.cash, u.bank_cash, u.points, u.referral_points,
           u.wanted_stars, u.city_id, u.active_gear_class, u.max_hp, u.max_energy, u.max_nerve, u.max_awake,
           u.is_admin, u.is_npc, u.is_banned, u.ban_reason, u.banned_until, u.jail_until, u.hospital_until,
           s.strength, s.defense, s.speed, c.name AS city_name, g.tag AS gang_tag
    FROM users u
    JOIN user_stats s ON s.user_id = u.id
    JOIN cities c ON c.id = u.city_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    ORDER BY u.is_npc ASC, u.id ASC
  `).all();

  const cities = db.prepare('SELECT id, code, name FROM cities ORDER BY id ASC').all();
  const items = db.prepare('SELECT id, name, category, buy_price FROM items ORDER BY category ASC, name ASC').all();
  const gangs = db.prepare(`
    SELECT g.*, (SELECT COUNT(*) FROM users WHERE gang_id = g.id) AS member_count
    FROM gangs g ORDER BY g.id ASC
  `).all();
  const recentLogs = db.prepare(`
    SELECT al.*, u.username AS admin_name
    FROM admin_logs al JOIN users u ON u.id = al.admin_id
    ORDER BY al.created_at DESC LIMIT 25
  `).all();

  res.render('admin', {
    title: 'Staff Command Center',
    users,
    cities,
    items,
    gangs,
    recentLogs,
    gearClasses: GEAR_CLASSES,
    now,
  });
});

// 1. Full Player Editor (Set Level, Cash, Bank, Points, Base Attributes, City, Gear, Bars, Staff Role, Password)
router.post('/admin/edit-player', requireAuth, requireAdmin, (req, res) => {
  const userId = parseInt(req.body.user_id, 10);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!target) return res.redirect('/admin');

  const level = Math.max(1, parseInt(req.body.level, 10) || target.level);
  const cash = Math.max(0, parseInt(req.body.cash, 10) || 0);
  const bankCash = Math.max(0, parseInt(req.body.bank_cash, 10) || 0);
  const points = Math.max(0, parseInt(req.body.points, 10) || 0);
  const refPoints = Math.max(0, parseInt(req.body.referral_points, 10) || 0);
  const wantedStars = Math.max(0, Math.min(12, parseInt(req.body.wanted_stars, 10) || 0));
  const cityId = parseInt(req.body.city_id, 10) || target.city_id;
  const gearClass = GEAR_CLASSES.includes(req.body.active_gear_class) ? req.body.active_gear_class : target.active_gear_class;

  const maxHp = Math.max(100, parseInt(req.body.max_hp, 10) || target.max_hp);
  const maxEnergy = Math.max(10, parseInt(req.body.max_energy, 10) || target.max_energy);
  const maxNerve = Math.max(10, parseInt(req.body.max_nerve, 10) || target.max_nerve);
  const maxAwake = Math.max(50, parseInt(req.body.max_awake, 10) || target.max_awake);

  const str = Math.max(1, parseFloat(req.body.strength) || 15);
  const def = Math.max(1, parseFloat(req.body.defense) || 15);
  const spd = Math.max(1, parseFloat(req.body.speed) || 15);

  const now = Math.floor(Date.now() / 1000);
  const rmUntil = req.body.grant_rm_30 ? Math.max(now, target.rm_until) + 30 * 86400 : target.rm_until;
  const wpUntil = req.body.grant_wp_30 ? Math.max(now, target.wp_until) + 30 * 86400 : target.wp_until;

  db.transaction(() => {
    db.prepare(`
      UPDATE users
      SET level = ?, cash = ?, bank_cash = ?, has_bank = CASE WHEN ? > 0 THEN 1 ELSE has_bank END,
          points = ?, referral_points = ?, wanted_stars = ?, city_id = ?, active_gear_class = ?,
          max_hp = ?, max_energy = ?, max_nerve = ?, max_awake = ?,
          rm_until = ?, wp_until = ?
      WHERE id = ?
    `).run(
      level, cash, bankCash, bankCash,
      points, refPoints, wantedStars, cityId, gearClass,
      maxHp, maxEnergy, maxNerve, maxAwake,
      rmUntil, wpUntil, userId
    );

    db.prepare('UPDATE user_stats SET strength = ?, defense = ?, speed = ? WHERE user_id = ?').run(str, def, spd, userId);

    if (req.body.free_status) {
      db.prepare(`
        UPDATE users
        SET jail_until = 0, jail_reason = '', hospital_until = 0, hospital_reason = '', wanted_stars = 0,
            hp = max_hp, energy = max_energy, nerve = max_nerve, awake = max_awake
        WHERE id = ?
      `).run(userId);
    }

    if (req.body.toggle_admin) {
      const nextAdmin = target.is_admin ? 0 : 1;
      db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(nextAdmin, userId);
    }

    const newPass = (req.body.new_password || '').trim();
    if (newPass.length >= 4) {
      const hash = bcrypt.hashSync(newPass, 10);
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, userId);
    }

    logAdminAction(
      req.user.id,
      'EDIT_PLAYER',
      `#${userId} ${target.username}`,
      `Lv.${level} | Cash ${formatMoney(cash)} | Bank ${formatMoney(bankCash)} | ${points} Pts | Stats ${str}/${def}/${spd}`
    );
  })();

  req.session.flash = { type: 'success', message: `Updated #${userId} ${target.username} successfully!` };
  res.redirect('/admin');
});

// 2. Moderation: Ban / Unban, Jail / Unjail, Hospitalize / Discharge, Delete Account
router.post('/admin/moderate-player', requireAuth, requireAdmin, (req, res) => {
  const userId = parseInt(req.body.user_id, 10);
  const action = req.body.mod_action;
  const reason = (req.body.reason || 'Staff moderation action').trim().slice(0, 140);
  const durationMins = Math.max(1, parseInt(req.body.duration_mins, 10) || 60);
  const now = Math.floor(Date.now() / 1000);

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!target) return res.redirect('/admin');
  if (target.id === req.user.id && ['ban', 'delete'].includes(action)) {
    req.session.flash = { type: 'error', message: 'You cannot ban or delete your own active admin account.' };
    return res.redirect('/admin');
  }

  if (action === 'ban') {
    const banHours = parseInt(req.body.ban_hours, 10) || 0;
    const bannedUntil = banHours > 0 ? now + banHours * 3600 : 0;
    db.prepare('UPDATE users SET is_banned = 1, ban_reason = ?, banned_until = ? WHERE id = ?').run(reason, bannedUntil, userId);
    logAdminAction(req.user.id, 'BAN', `#${userId} ${target.username}`, `${banHours > 0 ? banHours + 'h' : 'Permanent'} — ${reason}`);
    req.session.flash = { type: 'success', message: `BANNED ${target.username} (${banHours > 0 ? banHours + ' hours' : 'Permanent'}).` };
  } else if (action === 'unban') {
    db.prepare("UPDATE users SET is_banned = 0, ban_reason = '', banned_until = 0 WHERE id = ?").run(userId);
    logAdminAction(req.user.id, 'UNBAN', `#${userId} ${target.username}`, 'Ban lifted');
    req.session.flash = { type: 'success', message: `Unbanned ${target.username}.` };
  } else if (action === 'jail') {
    db.prepare('UPDATE users SET jail_until = ?, jail_cell = ?, jail_reason = ?, jailed_count = jailed_count + 1 WHERE id = ?')
      .run(now + durationMins * 60, randomInt(1, 8), reason, userId);
    logAdminAction(req.user.id, 'JAIL', `#${userId} ${target.username}`, `${durationMins}m — ${reason}`);
    req.session.flash = { type: 'success', message: `Locked ${target.username} in County Jail for ${durationMins} minutes.` };
  } else if (action === 'unjail') {
    db.prepare("UPDATE users SET jail_until = 0, jail_reason = '' WHERE id = ?").run(userId);
    logAdminAction(req.user.id, 'UNJAIL', `#${userId} ${target.username}`, 'Released from Jail');
    req.session.flash = { type: 'success', message: `Released ${target.username} from Jail.` };
  } else if (action === 'hospital') {
    db.prepare('UPDATE users SET hp = 1, hospital_until = ?, hospital_reason = ? WHERE id = ?')
      .run(now + durationMins * 60, reason, userId);
    logAdminAction(req.user.id, 'HOSPITAL', `#${userId} ${target.username}`, `${durationMins}m — ${reason}`);
    req.session.flash = { type: 'success', message: `Sent ${target.username} to the Hospital for ${durationMins} minutes.` };
  } else if (action === 'unhospital') {
    db.prepare("UPDATE users SET hp = max_hp, hospital_until = 0, hospital_reason = '' WHERE id = ?").run(userId);
    logAdminAction(req.user.id, 'DISCHARGE', `#${userId} ${target.username}`, 'Discharged from Hospital');
    req.session.flash = { type: 'success', message: `Discharged ${target.username} from the Hospital.` };
  } else if (action === 'delete') {
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    logAdminAction(req.user.id, 'DELETE_USER', `#${userId} ${target.username}`, 'Account permanently deleted');
    req.session.flash = { type: 'info', message: `Deleted account #${userId} ${target.username}.` };
  }

  res.redirect('/admin');
});

// 3. Grant Items, Full Arsenal, Custom Medals & All Achievements
router.post('/admin/grant-assets', requireAuth, requireAdmin, (req, res) => {
  const userId = parseInt(req.body.user_id, 10);
  const assetAction = req.body.asset_action;
  const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId);
  if (!target) return res.redirect('/admin');
  const now = Math.floor(Date.now() / 1000);

  if (assetAction === 'grant_item') {
    const itemId = parseInt(req.body.item_id, 10);
    const qty = Math.max(1, parseInt(req.body.quantity, 10) || 1);
    const itemXp = Math.max(0, parseInt(req.body.item_xp, 10) || 0);
    const item = db.prepare('SELECT id, name FROM items WHERE id = ?').get(itemId);
    if (item) {
      db.prepare(`
        INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity, item_xp = MAX(item_xp, excluded.item_xp)
      `).run(userId, item.id, qty, itemXp);
      logAdminAction(req.user.id, 'SPAWN_ITEM', `#${userId} ${target.username}`, `${qty}x ${item.name} (${itemXp} XP)`);
      req.session.flash = { type: 'success', message: `Spawned ${qty}x [${item.name}] into ${target.username}'s inventory!` };
    }
  } else if (assetAction === 'full_arsenal') {
    const allItems = db.prepare('SELECT id FROM items').all();
    db.transaction(() => {
      const stmt = db.prepare(`
        INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, 2, 1200)
        ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + 2, item_xp = MAX(item_xp, 1200)
      `);
      for (const it of allItems) stmt.run(userId, it.id);
    })();
    logAdminAction(req.user.id, 'FULL_ARSENAL', `#${userId} ${target.username}`, `Granted all ${allItems.length} items at Proficient mastery`);
    req.session.flash = { type: 'success', message: `Granted FULL ARSENAL (${allItems.length} items) to ${target.username}!` };
  } else if (assetAction === 'award_medal') {
    const medalName = (req.body.medal_name || 'Staff Honor').trim().slice(0, 40);
    const medalDesc = (req.body.medal_desc || 'Awarded by Staff').trim().slice(0, 100);
    const medalKey = 'staff_' + medalName.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 24);
    db.prepare(`
      INSERT INTO user_medals (user_id, medal_key, medal_name, description, count, earned_at) VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT(user_id, medal_key) DO UPDATE SET count = count + 1, earned_at = excluded.earned_at
    `).run(userId, medalKey, medalName, medalDesc, now);
    logAdminAction(req.user.id, 'AWARD_MEDAL', `#${userId} ${target.username}`, medalName);
    req.session.flash = { type: 'success', message: `Awarded Medal "${medalName}" to ${target.username}!` };
  }

  res.redirect('/admin');
});

// 4. World, Economy, News, Shoutbox & Gang Controls
router.post('/admin/world-action', requireAuth, requireAdmin, (req, res) => {
  const worldAct = req.body.world_action;
  const now = Math.floor(Date.now() / 1000);

  if (worldAct === 'plant_bomb') {
    const cityId = parseInt(req.body.city_id, 10);
    const wire = ['Red', 'Blue', 'Green', 'Yellow'][randomInt(0, 3)];
    db.prepare("INSERT INTO dirty_bombs (city_id, correct_wire, clue_text, status, planted_at) VALUES (?, ?, ?, 'active', ?)")
      .run(cityId, wire, WIRE_CLUES[wire], now);
    db.prepare("INSERT INTO newspaper (author_id, category, headline, body, created_at) VALUES (?, 'ALERT', 'DIRTY BOMB ALERT!', ?, ?)")
      .run(req.user.id, `A Dirty Bomb was planted in city #${cityId}! Visit the City Hub to solve the wire clue and defuse it!`, now);
    logAdminAction(req.user.id, 'PLANT_BOMB', `City #${cityId}`, `Live wire: ${wire}`);
    req.session.flash = { type: 'success', message: `Dirty Bomb planted in city #${cityId} (Wire: ${wire}).` };
  } else if (worldAct === 'staff_news') {
    const headline = (req.body.headline || '').trim().slice(0, 90);
    const body = (req.body.body || '').trim().slice(0, 500);
    if (headline && body) {
      db.prepare("INSERT INTO newspaper (author_id, category, headline, body, created_at) VALUES (?, 'Staff', ?, ?, ?)")
        .run(req.user.id, headline, body, now);
      logAdminAction(req.user.id, 'STAFF_NEWS', headline, body.slice(0, 60));
      req.session.flash = { type: 'success', message: 'Published Staff Breaking News!' };
    }
  } else if (worldAct === 'global_event') {
    const msg = (req.body.broadcast_msg || '').trim().slice(0, 200);
    if (msg) {
      const players = db.prepare('SELECT id FROM users WHERE is_npc = 0').all();
      const ins = db.prepare('INSERT INTO events (user_id, message, created_at) VALUES (?, ?, ?)');
      db.transaction(() => {
        for (const p of players) ins.run(p.id, `[STAFF BROADCAST] ${msg}`, now);
      })();
      logAdminAction(req.user.id, 'BROADCAST', `${players.length} players`, msg);
      req.session.flash = { type: 'success', message: `Broadcast sent to ${players.length} players!` };
    }
  } else if (worldAct === 'global_rollover') {
    const players = db.prepare('SELECT id FROM users WHERE is_npc = 0').all();
    db.prepare('UPDATE users SET last_rollover_at = ? WHERE is_npc = 0').run(now - 86405);
    for (const p of players) regenerateUser(p.id);
    logAdminAction(req.user.id, 'GLOBAL_ROLLOVER', `${players.length} players`, 'Triggered server-wide Daily Rollover');
    req.session.flash = { type: 'success', message: `Executed Daily Rollover across ${players.length} player accounts!` };
  } else if (worldAct === 'clear_shoutbox') {
    db.prepare('DELETE FROM shoutbox').run();
    logAdminAction(req.user.id, 'CLEAR_SHOUTBOX', 'Shoutbox', 'Wiped all shoutbox messages');
    req.session.flash = { type: 'info', message: 'Shoutbox cleared.' };
  } else if (worldAct === 'edit_gang') {
    const gangId = parseInt(req.body.gang_id, 10);
    const gang = db.prepare('SELECT * FROM gangs WHERE id = ?').get(gangId);
    if (gang) {
      if (req.body.disband_gang) {
        db.prepare("UPDATE users SET gang_id = NULL, gang_rank = 'Recruit' WHERE gang_id = ?").run(gangId);
        db.prepare('DELETE FROM gangs WHERE id = ?').run(gangId);
        logAdminAction(req.user.id, 'DISBAND_GANG', `[${gang.tag}] ${gang.name}`, 'Disbanded gang');
        req.session.flash = { type: 'info', message: `Disbanded [${gang.tag}] ${gang.name}.` };
      } else {
        const vCash = Math.max(0, parseInt(req.body.vault_cash, 10) || 0);
        const respect = Math.max(0, parseInt(req.body.respect, 10) || 0);
        db.prepare('UPDATE gangs SET vault_cash = ?, respect = ? WHERE id = ?').run(vCash, respect, gangId);
        logAdminAction(req.user.id, 'EDIT_GANG', `[${gang.tag}] ${gang.name}`, `Vault ${formatMoney(vCash)} | Respect ${respect}`);
        req.session.flash = { type: 'success', message: `Updated [${gang.tag}] ${gang.name}.` };
      }
    }
  }

  res.redirect('/admin');
});

module.exports = router;
