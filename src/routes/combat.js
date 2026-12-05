const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { getFullUser, awardMedal, ACADEMY_COURSES, GIFT_CATALOG } = require('../engine/regen');
const { resolveCombat, startTacticalDuel, stepTacticalDuel, finishTacticalDuel } = require('../engine/combat');
const { formatMoney, randomInt, getItemMastery } = require('../engine/formulas');

const router = express.Router();

router.get('/battle-report', requireAuth, (req, res) => {
  const battle = req.session.lastBattle || null;
  if (!battle) return res.redirect('/players');
  res.render('battle_report', { title: 'Battle Report', battle });
});

router.get('/duel', requireAuth, (req, res) => {
  const duel = db.prepare('SELECT * FROM active_duels WHERE attacker_id = ?').get(req.user.id);
  if (!duel) return res.redirect('/players');
  const defender = getFullUser(duel.defender_id);
  const logs = JSON.parse(duel.log_json || '[]');
  res.render('duel', { title: `Tactical Duel vs. ${defender.username}`, duel, defender, logs });
});

router.post('/duel/start/:id', requireAuth, (req, res) => {
  const defenderId = parseInt(req.params.id, 10);
  const result = startTacticalDuel(req.user.id, defenderId);
  if (result.error) {
    req.session.flash = { type: 'error', message: result.error };
    return res.redirect(`/profile/${defenderId}`);
  }
  res.redirect('/duel');
});

router.post('/duel/step', requireAuth, (req, res) => {
  const move = req.body.move || 'primary';
  const result = stepTacticalDuel(req.user.id, move);
  if (result.error) {
    req.session.flash = { type: 'error', message: result.error };
    return res.redirect('/players');
  }
  if (result.duel.status === 'lost') {
    req.session.flash = { type: 'error', message: 'You lost the Tactical Duel and were rushed to the Hospital!' };
    return res.redirect('/hospital');
  }
  res.redirect('/duel');
});

router.post('/duel/finish', requireAuth, (req, res) => {
  const finisher = req.body.finisher || 'leave';
  const result = finishTacticalDuel(req.user.id, finisher);
  if (result.error) {
    req.session.flash = { type: 'error', message: result.error };
    return res.redirect('/duel');
  }
  req.session.flash = { type: 'success', message: result.summary };
  res.redirect('/players');
});

router.get('/players', requireAuth, (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const isSniper = req.user.active_gear_class === 'Sniper Gear';
  const isThief = req.user.active_gear_class === 'Thief Gear';
  const scope = (req.query.scope === 'all' || isSniper) ? 'all' : 'city';

  let sql = `
    SELECT u.id, u.username, u.level, u.city_id, u.is_npc, u.bot_type, u.jail_until, u.hospital_until,
           u.wp_until, u.cash, c.name AS city_name, g.tag AS gang_tag,
           (SELECT COALESCE(SUM(b.amount), 0) FROM bounties b WHERE b.target_id = u.id AND b.claimed_by_id IS NULL) AS bounty_total
    FROM users u
    JOIN cities c ON c.id = u.city_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    WHERE u.id != ?
  `;
  const params = [req.user.id];

  if (!isSniper) {
    sql += ' AND u.wp_until <= ?';
    params.push(now);
  }
  if (scope === 'city') {
    sql += ' AND u.city_id = ?';
    params.push(req.user.city_id);
  }
  sql += ' ORDER BY u.level ASC, u.id ASC LIMIT 100';

  const players = db.prepare(sql).all(...params);
  res.render('players', { title: 'Fight List', players, scope, isSniper, isThief, now });
});

router.get('/profile/:id', requireAuth, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const target = getFullUser(id);
  if (!target) {
    req.session.flash = { type: 'error', message: 'Gangster not found.' };
    return res.redirect('/players');
  }

  const openBounty = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM bounties WHERE target_id = ? AND claimed_by_id IS NULL').get(id).total;
  const medals = db.prepare('SELECT * FROM user_medals WHERE user_id = ? ORDER BY count DESC, earned_at DESC').all(id);
  const totalMedalCount = medals.reduce((acc, m) => acc + (m.count || 1), 0);

  const achievements = db.prepare('SELECT * FROM user_achievements WHERE user_id = ? ORDER BY earned_at DESC').all(id);
  const achCount = achievements.length;
  let trophyTitle = 'Street Made';
  if (achCount >= 18) trophyTitle = 'Infinite Legend';
  else if (achCount >= 12) trophyTitle = 'Syndicate Boss';
  else if (achCount >= 6) trophyTitle = 'Made Capo';
  else if (achCount >= 1) trophyTitle = 'Enforcer';

  const dog = db.prepare('SELECT * FROM dogs WHERE owner_id = ?').get(id) || null;
  const kidsCount = db.prepare('SELECT COUNT(*) AS c FROM kids WHERE parent1_id = ? OR parent2_id = ?').get(id, id).c;
  const friendsCount = db.prepare("SELECT COUNT(*) AS c FROM user_relations WHERE user_id = ? AND relation = 'friend'").get(id).c;
  const enemiesCount = db.prepare("SELECT COUNT(*) AS c FROM user_relations WHERE user_id = ? AND relation = 'enemy'").get(id).c;
  const isTargeted = !!db.prepare('SELECT id FROM user_targets WHERE user_id = ? AND target_id = ?').get(req.user.id, id);

  const itemsForSale = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS c FROM market_listings WHERE seller_id = ? AND listing_type = 'item'").get(id).c;
  const pointsForSale = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS c FROM market_listings WHERE seller_id = ? AND listing_type = 'points'").get(id).c;

  const equippedIds = [
    target.primary_weapon_id,
    target.secondary_weapon_id,
    target.gadget_id,
    target.armor_id,
    target.vehicle_id,
  ].filter(Boolean);
  const equippedItems = equippedIds.map((itemId) => db.prepare('SELECT * FROM items WHERE id = ?').get(itemId)).filter(Boolean);

  const ownedGear = db.prepare(`
    SELECT ui.item_xp, i.*
    FROM user_inventory ui JOIN items i ON i.id = ui.item_id
    WHERE ui.user_id = ? AND i.category IN ('weapon','armor','gadget','vehicle')
    ORDER BY ui.item_xp DESC, i.buy_price DESC
  `).all(id).map((it) => ({ ...it, mastery: getItemMastery(it.item_xp) }));

  const weaponArmorSkills = ownedGear.filter((g) => ['weapon', 'armor', 'gadget'].includes(g.category)).slice(0, 20);
  const vehicleSkills = ownedGear.filter((g) => g.category === 'vehicle').slice(0, 10);

  const completedCourses = new Set(
    db.prepare('SELECT course_key FROM user_academy_courses WHERE user_id = ?').all(id).map((r) => r.course_key)
  );
  const totalCoursesCount = ACADEMY_COURSES.Offense.length + ACADEMY_COURSES.Speed.length + ACADEMY_COURSES.Defense.length;
  const hasDiploma = completedCourses.size >= totalCoursesCount;

  const gifts = db.prepare('SELECT * FROM user_gifts WHERE user_id = ? ORDER BY quantity DESC, id ASC').all(id);
  const giftIconMap = new Map(GIFT_CATALOG.map((g) => [g.key, g.icon]));

  const totalHourAwards = (target.ha_war_lord || 0) + (target.ha_brawler || 0) + (target.ha_bounty_hunter || 0) +
    (target.ha_thief || 0) + (target.ha_kidnapper || 0) + (target.ha_killer || 0);

  const spied = req.session.spiedTargets && req.session.spiedTargets[id] ? req.session.spiedTargets[id] : null;
  const isSniper = req.user.active_gear_class === 'Sniper Gear';

  res.render('profile', {
    title: 'Gangster Profile',
    target,
    openBounty,
    medals,
    totalMedalCount,
    achievements,
    trophyTitle,
    dog,
    kidsCount,
    friendsCount,
    enemiesCount,
    isTargeted,
    itemsForSale,
    pointsForSale,
    equippedItems,
    weaponArmorSkills,
    vehicleSkills,
    academyCourses: ACADEMY_COURSES,
    completedCourses,
    hasDiploma,
    gifts,
    giftIconMap,
    giftCatalog: GIFT_CATALOG,
    totalHourAwards,
    spied,
    isSniper,
  });
});

router.post('/profile/send-gift', requireAuth, (req, res) => {
  const targetId = parseInt(req.body.target_id, 10);
  const giftKey = req.body.gift_key;
  const gift = GIFT_CATALOG.find((g) => g.key === giftKey);
  if (!gift || !targetId) return res.redirect('/players');

  if (req.user.cash < gift.price) {
    req.session.flash = { type: 'error', message: `Sending ${gift.name} costs ${formatMoney(gift.price)} cash.` };
    return res.redirect(`/profile/${targetId}`);
  }
  const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId);
  if (!target) return res.redirect('/players');

  const now = Math.floor(Date.now() / 1000);
  db.transaction(() => {
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(gift.price, req.user.id);
    db.prepare(`
      INSERT INTO user_gifts (user_id, gift_key, gift_name, quantity) VALUES (?, ?, ?, 1)
      ON CONFLICT(user_id, gift_key) DO UPDATE SET quantity = quantity + 1
    `).run(target.id, gift.key, gift.name);
    if (target.id !== req.user.id) {
      db.prepare('INSERT INTO events (user_id, message, created_at) VALUES (?, ?, ?)')
        .run(target.id, `${req.user.username} sent you a gift: ${gift.icon} ${gift.name}!`, now);
    }
  })();

  req.session.flash = { type: 'success', message: `Sent ${gift.icon} ${gift.name} to ${target.username}!` };
  res.redirect(`/profile/${targetId}`);
});

router.post('/profile/plant-c4', requireAuth, (req, res) => {
  if (!req.user.vehicle_id) {
    req.session.flash = { type: 'error', message: 'Equip a vehicle first!' };
    return res.redirect(`/profile/${req.user.id}`);
  }
  if (req.user.c4_planted) {
    db.prepare('UPDATE users SET c4_planted = 0 WHERE id = ?').run(req.user.id);
    req.session.flash = { type: 'info', message: 'Disarmed C4 on your vehicle.' };
    return res.redirect(`/profile/${req.user.id}`);
  }
  if (req.user.cash < 5000) {
    req.session.flash = { type: 'error', message: 'Planting C4 costs $5,000.' };
    return res.redirect(`/profile/${req.user.id}`);
  }
  db.prepare('UPDATE users SET cash = cash - 5000, c4_planted = 1 WHERE id = ?').run(req.user.id);
  req.session.flash = { type: 'success', message: 'C4 Armed on your vehicle! Attackers take explosive blast damage.' };
  res.redirect(`/profile/${req.user.id}`);
});

router.post('/profile/invite-gang', requireAuth, (req, res) => {
  const targetId = parseInt(req.body.target_id, 10);
  if (!req.user.gang_id) {
    req.session.flash = { type: 'error', message: 'You must be in a Gang to invite members.' };
    return res.redirect(`/profile/${targetId}`);
  }
  const gang = db.prepare('SELECT * FROM gangs WHERE id = ?').get(req.user.gang_id);
  const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId);
  if (!target || target.id === req.user.id) return res.redirect(`/profile/${targetId}`);

  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    INSERT INTO gang_invites (gang_id, invited_user_id, invited_by_id, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(gang_id, invited_user_id) DO NOTHING
  `).run(gang.id, target.id, req.user.id, now);
  db.prepare('INSERT INTO events (user_id, message, created_at) VALUES (?, ?, ?)')
    .run(target.id, `${req.user.username} invited you to join [${gang.tag}] ${gang.name}! Check Account -> Invites.`, now);

  req.session.flash = { type: 'success', message: `Sent [${gang.tag}] Gang Invite to ${target.username}!` };
  res.redirect(`/profile/${targetId}`);
});

router.post('/combat/action', requireAuth, (req, res) => {
  const targetId = parseInt(req.body.target_id, 10);
  const action = req.body.action;
  const now = Math.floor(Date.now() / 1000);

  if (['war', 'fist', 'mug', 'punk', 'hitlist'].includes(action)) {
    const result = resolveCombat(req.user.id, targetId, action);
    if (result.error) {
      req.session.flash = { type: 'error', message: result.error };
      return res.redirect(req.get('Referrer') || `/profile/${targetId}`);
    }
    req.session.lastBattle = result;
    return res.redirect('/battle-report');
  }

  if (action === 'spy') {
    const target = getFullUser(targetId);
    if (!target) return res.redirect('/players');
    if (target.is_wp) {
      req.session.flash = { type: 'error', message: `${target.username} is in Witness Protection! Attributes cannot be spied.` };
      return res.redirect(`/profile/${targetId}`);
    }
    const cost = 2500;
    if (req.user.cash < cost) {
      req.session.flash = { type: 'error', message: 'Spying costs $2,500 cash.' };
      return res.redirect(`/profile/${targetId}`);
    }
    db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(cost, req.user.id);
    if (!req.session.spiedTargets) req.session.spiedTargets = {};
    req.session.spiedTargets[targetId] = {
      cash: target.cash,
      bank_cash: target.bank_cash,
      strength: target.eff_strength,
      defense: target.eff_defense,
      speed: target.eff_speed,
      hp: `${target.hp}/${target.effective_max_hp}`,
    };
    req.session.flash = { type: 'success', message: `Spy Report unlocked for ${target.username}!` };
    return res.redirect(`/profile/${targetId}`);
  }

  if (action === 'send_money') {
    const amount = parseInt(req.body.amount, 10);
    if (!Number.isInteger(amount) || amount < 1 || req.user.cash < amount) {
      req.session.flash = { type: 'error', message: 'Invalid amount or insufficient cash.' };
      return res.redirect(`/profile/${targetId}`);
    }
    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId);
    if (!target) return res.redirect('/players');
    db.transaction(() => {
      db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(amount, req.user.id);
      db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(amount, target.id);
      db.prepare('INSERT INTO events (user_id, message, created_at) VALUES (?, ?, ?)')
        .run(target.id, `${req.user.username} sent you ${formatMoney(amount)} cash!`, now);
    })();
    req.session.flash = { type: 'success', message: `Sent ${formatMoney(amount)} to ${target.username}.` };
    return res.redirect(`/profile/${targetId}`);
  }

  if (action === 'mark_death') {
    const amount = parseInt(req.body.amount, 10);
    const nerveCost = Math.max(5, Math.round(req.user.max_nerve * 0.10));
    if (!Number.isInteger(amount) || amount < 10000) {
      req.session.flash = { type: 'error', message: 'Mark for Death requires at least $10,000 cash.' };
      return res.redirect(`/profile/${targetId}`);
    }
    const target = getFullUser(targetId);
    if (!target) return res.redirect('/players');
    const finalBounty = target.active_gear_class === 'Kingpin Gear' ? Math.round(amount * 1.25) : amount;
    if (req.user.cash < finalBounty || req.user.nerve < nerveCost) {
      req.session.flash = { type: 'error', message: `Requires ${formatMoney(finalBounty)} cash and ${nerveCost} Nerve (10%).` };
      return res.redirect(`/profile/${targetId}`);
    }
    db.transaction(() => {
      db.prepare('UPDATE users SET cash = cash - ?, nerve = nerve - ? WHERE id = ?').run(finalBounty, nerveCost, req.user.id);
      db.prepare('INSERT INTO bounties (target_id, placed_by_id, amount, anonymous, reason, created_at) VALUES (?, ?, ?, 0, ?, ?)')
        .run(target.id, req.user.id, finalBounty, 'Marked for Death', now);
      db.prepare('INSERT INTO events (user_id, message, created_at) VALUES (?, ?, ?)')
        .run(target.id, `${req.user.username} marked you for death with a ${formatMoney(finalBounty)} Hit List bounty!`, now);
    })();
    req.session.flash = { type: 'success', message: `Marked ${target.username} for death (${formatMoney(finalBounty)})!` };
    return res.redirect('/bounties');
  }

  if (action === 'tear_gas') {
    const gas = db.prepare(`
      SELECT ui.quantity, i.id FROM user_inventory ui
      JOIN items i ON i.id = ui.item_id
      WHERE ui.user_id = ? AND i.name = 'Tear Gas'
    `).get(req.user.id);
    if (!gas || gas.quantity < 1) {
      req.session.flash = { type: 'error', message: 'You need Tear Gas from the Pawn Shop or Hit List!' };
      return res.redirect(`/profile/${targetId}`);
    }
    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId);
    db.transaction(() => {
      if (gas.quantity === 1) db.prepare('DELETE FROM user_inventory WHERE user_id = ? AND item_id = ?').run(req.user.id, gas.id);
      else db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE user_id = ? AND item_id = ?').run(req.user.id, gas.id);
      db.prepare('UPDATE users SET hp = MAX(1, hp - 150) WHERE id = ?').run(target.id);
      db.prepare('UPDATE dogs SET hunger = 0 WHERE owner_id = ?').run(target.id);
      db.prepare('INSERT INTO events (user_id, message, created_at) VALUES (?, ?, ?)')
        .run(target.id, `${req.user.username} threw Tear Gas at you and your guard dog!`, now);
    })();
    req.session.flash = { type: 'success', message: `Threw Tear Gas at ${target.username}, knocking them and their guard dog out!` };
    return res.redirect(`/profile/${targetId}`);
  }

  res.redirect(`/profile/${targetId}`);
});

router.post('/combat/quick/:mode', requireAuth, requireFree, (req, res) => {
  const mode = req.params.mode;
  const now = Math.floor(Date.now() / 1000);
  const back = req.get('Referrer') || '/city';

  const isWar = mode.startsWith('war');
  const isBig = mode.endsWith('big');
  const fightType = isWar ? 'war' : 'fist';

  const orderDir = isBig ? 'DESC' : 'ASC';
  const candidate = db.prepare(`
    SELECT id, username, level FROM users
    WHERE id != ? AND city_id = ? AND jail_until <= ? AND hospital_until <= ? AND wp_until <= ?
    ORDER BY level ${orderDir} LIMIT 1
  `).get(req.user.id, req.user.city_id, now, now, now);

  if (!candidate) {
    req.session.flash = { type: 'error', message: `No active targets found in ${req.user.city_name} right now.` };
    return res.redirect(back);
  }

  const result = resolveCombat(req.user.id, candidate.id, fightType);
  if (result.error) {
    req.session.flash = { type: 'error', message: result.error };
    return res.redirect(back);
  }
  req.session.lastBattle = result;
  res.redirect('/battle-report');
});

router.get('/logs/:type', requireAuth, (req, res) => {
  const type = req.params.type === 'defense' ? 'defense' : 'attack';
  const logs = type === 'attack'
    ? db.prepare(`
        SELECT a.*, u.username AS other_name
        FROM attack_logs a JOIN users u ON u.id = a.defender_id
        WHERE a.attacker_id = ? ORDER BY a.created_at DESC LIMIT 40
      `).all(req.user.id)
    : db.prepare(`
        SELECT a.*, CASE WHEN a.stealth = 1 THEN 'Unknown Ninja' ELSE u.username END AS other_name
        FROM attack_logs a JOIN users u ON u.id = a.attacker_id
        WHERE a.defender_id = ? ORDER BY a.created_at DESC LIMIT 40
      `).all(req.user.id);

  res.render('combat_logs', { title: type === 'attack' ? 'Attack Log' : 'Defense Log', type, logs });
});

router.get('/cage-match', requireAuth, requireFree, (req, res) => {
  res.render('cage_match', { title: 'Badlands Cage Match' });
});

router.post('/cage-match/fight', requireAuth, requireFree, (req, res) => {
  if (req.user.level < 50) {
    req.session.flash = { type: 'error', message: 'Badlands Cage Match requires Level 50+!' };
    return res.redirect('/cage-match');
  }
  if (!['Outlaw Gear', 'Archangel Gear'].includes(req.user.active_gear_class)) {
    req.session.flash = { type: 'error', message: 'You must wear Outlaw Gear or Archangel Gear to step into the Cage!' };
    return res.redirect('/cage-match');
  }
  if (req.user.cage_wins_today >= 20) {
    req.session.flash = { type: 'info', message: 'You already defeated all 20 Cage Match opponents today!' };
    return res.redirect('/cage-match');
  }
  if (req.user.energy < 15) {
    req.session.flash = { type: 'error', message: 'Requires 15 Energy per Cage Match bout.' };
    return res.redirect('/cage-match');
  }

  const boutNum = req.user.cage_wins_today + 1;
  const oppPower = boutNum * 65;
  const myPower = req.user.eff_strength + req.user.eff_defense + req.user.eff_speed;
  const won = (myPower * (0.85 + Math.random() * 0.35)) >= oppPower;

  db.prepare('UPDATE users SET energy = energy - 15 WHERE id = ?').run(req.user.id);

  if (!won) {
    const now = Math.floor(Date.now() / 1000);
    db.prepare("UPDATE users SET hp = 1, hospital_until = ?, hospital_reason = 'Knocked out in Badlands Cage Match' WHERE id = ?")
      .run(now + 600, req.user.id);
    req.session.flash = { type: 'error', message: `Cage Opponent #${boutNum} knocked you out! Drug up before stepping back in.` };
    return res.redirect('/hospital');
  }

  db.prepare('UPDATE users SET cage_wins_today = ?, xp = xp + ? WHERE id = ?').run(boutNum, boutNum * 50, req.user.id);

  if (boutNum === 20) {
    db.prepare('UPDATE users SET points = points + 20 WHERE id = ?').run(req.user.id);
    awardMedal(req.user.id, 'cage_champion', 'Badlands Cage Champion', 'Defeated all 20 Badlands Cage Match opponents', 0);

    const archItems = db.prepare("SELECT id, name FROM items WHERE gear_class = 'Archangel Gear'").all();
    let dropMsg = '';
    if (archItems.length > 0 && Math.random() < 0.65) {
      const picked = archItems[randomInt(0, archItems.length - 1)];
      db.prepare(`
        INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, 1, 0)
        ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + 1
      `).run(req.user.id, picked.id);
      dropMsg = ` + Bonus Archangel Gear Drop: [${picked.name}]!`;
    }
    req.session.flash = { type: 'success', message: `CHAMPION! Defeated all 20 Cage opponents! Earned +20 Points & Medal${dropMsg}` };
  } else {
    req.session.flash = { type: 'success', message: `Defeated Cage Opponent #${boutNum}/20! (${20 - boutNum} left for +20 Points & Archangel Gear)` };
  }
  res.redirect('/cage-match');
});

module.exports = router;
