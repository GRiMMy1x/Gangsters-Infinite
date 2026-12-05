const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { formatMoney } = require('../engine/formulas');
const { addEvent } = require('../engine/regen');

const router = express.Router();

function payCityThroneTribute(cityId, purchaseAmount, buyerId) {
  const tax = Math.floor(purchaseAmount * 0.05);
  if (tax < 10) return;
  const split = Math.floor(tax / 2);
  if (split < 5) return;
  const thrones = db.prepare('SELECT user_id FROM city_thrones WHERE city_id = ?').all(cityId);
  for (const t of thrones) {
    if (t.user_id !== buyerId) {
      db.prepare('UPDATE users SET bank_cash = bank_cash + ? WHERE id = ?').run(split, t.user_id);
    }
  }
}

function renderShop(req, res, shopType, title, subtitle) {
  const items = db.prepare(`
    SELECT * FROM items
    WHERE shop_type = ? AND (city_id IS NULL OR city_id = ?)
    ORDER BY buy_price ASC, point_price ASC
  `).all(shopType, req.user.city_id);

  res.render('shop_catalog', { title, subtitle, shopType, items });
}

router.get('/shops/gun-store', requireAuth, requireFree, (req, res) => {
  renderShop(req, res, 'gun_store', 'Armory & Gun Store', 'Weapons, Body Armor & Special Class Gear.');
});

router.get('/shops/pawn-shop', requireAuth, requireFree, (req, res) => {
  renderShop(req, res, 'pawn_shop', 'Underground Pawn Shop', 'Discounted gear, Tear Gas, Frag Grenades & Dirty Bomb Kits.');
});

router.get('/shops/car-lot', requireAuth, requireFree, (req, res) => {
  renderShop(req, res, 'car_lot', 'Exotic Car Lot & Speed Shop', 'Cars, Planes, and Detroit Speed Shop performance upgrades.');
});

router.get('/shops/pharmacy', requireAuth, requireFree, (req, res) => {
  renderShop(req, res, 'pharmacy', 'Street Pharmacy', 'Pain Killers, Steroids, No-Doze, Cocaine, PCP & Birth Control.');
});

router.post('/shops/buy', requireAuth, requireFree, (req, res) => {
  const itemId = parseInt(req.body.item_id, 10);
  const qty = Math.max(1, Math.min(50, parseInt(req.body.quantity, 10) || 1));
  const payPoints = req.body.currency === 'points';
  const back = req.get('Referrer') || '/shops/gun-store';

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT cash, points, city_id FROM users WHERE id = ?').get(req.user.id);
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
    if (!item) throw new Error('Item not found.');

    if (payPoints) {
      if (item.point_price <= 0) throw new Error('This item cannot be bought with Points.');
      const totalPts = item.point_price * qty;
      if (u.points < totalPts) throw new Error(`Requires ${totalPts} Points.`);
      db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(totalPts, req.user.id);
      db.prepare(`
        INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, ?, 0)
        ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity
      `).run(req.user.id, item.id, qty);
      return `Purchased ${qty}x ${item.name} for ${totalPts} Points!`;
    } else {
      const totalCash = item.buy_price * qty;
      if (u.cash < totalCash) throw new Error(`Requires ${formatMoney(totalCash)} cash.`);
      db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(totalCash, req.user.id);
      db.prepare(`
        INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, ?, 0)
        ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity
      `).run(req.user.id, item.id, qty);
      payCityThroneTribute(u.city_id, totalCash, req.user.id);
      return `Purchased ${qty}x ${item.name} for ${formatMoney(totalCash)}!`;
    }
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect(back);
});

router.get('/shops/upgrade-shop', requireAuth, requireFree, (req, res) => {
  const ownedGear = db.prepare(`
    SELECT ui.item_xp, i.* FROM user_inventory ui
    JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND i.category IN ('weapon','armor','vehicle','gadget')
    ORDER BY i.name ASC
  `).all(req.user.id);

  res.render('upgrade_shop', { title: 'Upgrade Shop', ownedGear });
});

router.post('/shops/upgrade-item', requireAuth, requireFree, (req, res) => {
  const itemId = parseInt(req.body.item_id, 10);
  const costPts = 10;

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT points FROM users WHERE id = ?').get(req.user.id);
    if (u.points < costPts) throw new Error(`Upgrading an item costs ${costPts} Points.`);
    const inv = db.prepare('SELECT id FROM user_inventory WHERE user_id = ? AND item_id = ?').get(req.user.id, itemId);
    if (!inv) throw new Error('You do not own that item.');

    db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(costPts, req.user.id);
    db.prepare('UPDATE user_inventory SET item_xp = item_xp + 50 WHERE id = ?').run(inv.id);
  });

  try {
    tx();
    req.session.flash = { type: 'success', message: 'Upgraded item mastery (+50 Item XP) for 10 Points!' };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/shops/upgrade-shop');
});

router.get('/market', requireAuth, requireFree, (req, res) => {
  const listings = db.prepare(`
    SELECT ml.*, i.name AS item_name, i.category, i.description, u.username AS seller_name
    FROM market_listings ml
    LEFT JOIN items i ON i.id = ml.item_id
    JOIN users u ON u.id = ml.seller_id
    ORDER BY ml.created_at DESC
  `).all();

  const myItems = db.prepare(`
    SELECT ui.quantity, i.id, i.name, i.category, i.buy_price
    FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? ORDER BY i.name ASC
  `).all(req.user.id);

  res.render('market', { title: 'Black Market', listings, myItems });
});

router.post('/market/list-points', requireAuth, requireFree, (req, res) => {
  const qty = parseInt(req.body.quantity, 10);
  const priceEach = parseInt(req.body.price_each, 10);
  const now = Math.floor(Date.now() / 1000);

  if (!Number.isInteger(qty) || qty < 1 || !Number.isInteger(priceEach) || priceEach < 1) {
    req.session.flash = { type: 'error', message: 'Enter valid points quantity and price per point.' };
    return res.redirect('/market');
  }

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT points FROM users WHERE id = ?').get(req.user.id);
    if (u.points < qty) throw new Error('Not enough Points to list.');
    db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(qty, req.user.id);
    db.prepare("INSERT INTO market_listings (seller_id, listing_type, item_id, quantity, price_each, created_at) VALUES (?, 'points', NULL, ?, ?, ?)")
      .run(req.user.id, qty, priceEach, now);
  });

  try {
    tx();
    req.session.flash = { type: 'success', message: `Listed ${qty} Points on the Black Market at ${formatMoney(priceEach)} each!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/market');
});

router.post('/market/list-item', requireAuth, requireFree, (req, res) => {
  const itemId = parseInt(req.body.item_id, 10);
  const qty = parseInt(req.body.quantity, 10);
  const priceEach = parseInt(req.body.price_each, 10);
  const now = Math.floor(Date.now() / 1000);

  if (!Number.isInteger(qty) || qty < 1 || !Number.isInteger(priceEach) || priceEach < 1) {
    req.session.flash = { type: 'error', message: 'Enter valid quantity and price.' };
    return res.redirect('/market');
  }

  const tx = db.transaction(() => {
    const owned = db.prepare('SELECT quantity FROM user_inventory WHERE user_id = ? AND item_id = ?').get(req.user.id, itemId);
    if (!owned || owned.quantity < qty) throw new Error('Not enough quantity.');
    if (owned.quantity === qty) db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(req.user.id, itemId);
    else db.prepare('UPDATE user_inventory SET quantity = quantity - ? WHERE user_id = ? AND item_id = ?').run(qty, req.user.id, itemId);

    db.prepare("INSERT INTO market_listings (seller_id, listing_type, item_id, quantity, price_each, created_at) VALUES (?, 'item', ?, ?, ?, ?)")
      .run(req.user.id, itemId, qty, priceEach, now);
  });

  try {
    tx();
    req.session.flash = { type: 'success', message: 'Item listed on Black Market!' };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/market');
});

router.post('/market/buy', requireAuth, requireFree, (req, res) => {
  const listingId = parseInt(req.body.listing_id, 10);
  const qty = Math.max(1, parseInt(req.body.quantity, 10) || 1);

  const tx = db.transaction(() => {
    const ml = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(listingId);
    if (!ml) throw new Error('Listing no longer available.');
    if (ml.seller_id === req.user.id) throw new Error('Cannot buy your own listing.');
    if (qty > ml.quantity) throw new Error(`Only ${ml.quantity} available.`);

    const buyer = db.prepare('SELECT cash, username FROM users WHERE id = ?').get(req.user.id);
    const total = ml.price_each * qty;
    if (buyer.cash < total) throw new Error(`Requires ${formatMoney(total)} cash.`);

    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(total, req.user.id);
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(total, ml.seller_id);

    if (ml.listing_type === 'points') {
      db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(qty, req.user.id);
      addEvent(ml.seller_id, `Black Market: ${buyer.username} bought ${qty} of your Points for ${formatMoney(total)}!`);
    } else {
      db.prepare(`
        INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, ?, 0)
        ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity
      `).run(req.user.id, ml.item_id, qty);
      addEvent(ml.seller_id, `Black Market: ${buyer.username} bought ${qty}x of your item for ${formatMoney(total)}!`);
    }

    if (qty === ml.quantity) db.prepare('DELETE FROM market_listings WHERE id = ?').run(ml.id);
    else db.prepare('UPDATE market_listings SET quantity = quantity - ? WHERE id = ?').run(qty, ml.id);
    return total;
  });

  try {
    const total = tx();
    req.session.flash = { type: 'success', message: `Black Market purchase completed for ${formatMoney(total)}!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/market');
});

router.post('/market/cancel', requireAuth, requireFree, (req, res) => {
  const listingId = parseInt(req.body.listing_id, 10);
  const tx = db.transaction(() => {
    const ml = db.prepare('SELECT * FROM market_listings WHERE id = ? AND seller_id = ?').get(listingId, req.user.id);
    if (!ml) throw new Error('Listing not found.');
    db.prepare('DELETE FROM market_listings WHERE id = ?').run(ml.id);
    if (ml.listing_type === 'points') {
      db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(ml.quantity, req.user.id);
    } else {
      db.prepare(`
        INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, ?, 0)
        ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity
      `).run(req.user.id, ml.item_id, ml.quantity);
    }
  });

  try {
    tx();
    req.session.flash = { type: 'info', message: 'Listing cancelled and refunded.' };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/market');
});

router.get('/chapel', requireAuth, (req, res) => {
  const candidates = db.prepare('SELECT id, username, level FROM users WHERE id != ? AND partner_id IS NULL ORDER BY username ASC').all(req.user.id);
  res.render('chapel', { title: 'The Chapel', candidates });
});

router.post('/chapel/marry', requireAuth, (req, res) => {
  const partnerId = parseInt(req.body.partner_id, 10);
  const fee = 5000;
  const tx = db.transaction(() => {
    const u = db.prepare('SELECT cash, partner_id, username FROM users WHERE id = ?').get(req.user.id);
    if (u.partner_id) throw new Error('You are already married! Divorce first if you want a new partner.');
    if (u.cash < fee) throw new Error('Chapel wedding fee is $5,000.');
    const p = db.prepare('SELECT id, username, partner_id FROM users WHERE id = ?').get(partnerId);
    if (!p || p.partner_id) throw new Error('That gangster is unavailable.');

    db.prepare('UPDATE users SET cash = cash - ?, partner_id = ? WHERE id = ?').run(fee, p.id, req.user.id);
    db.prepare('UPDATE users SET partner_id = ? WHERE id = ?').run(req.user.id, p.id);
    addEvent(p.id, `The Chapel: You and ${u.username} are now married! Visit Account -> Crew & Family.`);
    return p.username;
  });

  try {
    const name = tx();
    req.session.flash = { type: 'success', message: `Congratulations! You married ${name} at The Chapel!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/chapel');
});

router.post('/chapel/divorce', requireAuth, (req, res) => {
  if (req.user.partner_id) {
    db.prepare('UPDATE users SET partner_id = NULL WHERE id IN (?, ?)').run(req.user.id, req.user.partner_id);
  }
  req.session.flash = { type: 'info', message: 'Divorce finalized at The Chapel.' };
  res.redirect('/chapel');
});

module.exports = router;
