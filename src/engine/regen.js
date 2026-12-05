const { db } = require('../db/database');
const { xpRequiredForLevel, getItemMastery } = require('./formulas');
const { GEAR_CLASSES, ACADEMY_COURSES, GIFT_CATALOG } = require('./constants');

const TICK_SEC = 300;

function addEvent(userId, message) {
  const now = Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO events (user_id, message, created_at) VALUES (?, ?, ?)').run(userId, message, now);
}

function awardMedal(userId, medalKey, medalName, description, pointsBonus = 0) {
  const now = Math.floor(Date.now() / 1000);
  const exists = db.prepare('SELECT id, count FROM user_medals WHERE user_id = ? AND medal_key = ?').get(userId, medalKey);
  if (exists) {
    db.prepare('UPDATE user_medals SET count = count + 1, earned_at = ? WHERE id = ?').run(now, exists.id);
  } else {
    db.prepare('INSERT INTO user_medals (user_id, medal_key, medal_name, description, count, earned_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run(userId, medalKey, medalName, description, now);
  }
  if (pointsBonus > 0) {
    db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(pointsBonus, userId);
  }
  addEvent(userId, `Medal Earned: "${medalName}" (${description})${pointsBonus > 0 ? ' +' + pointsBonus + ' Points!' : ''}`);
  return true;
}

function checkAchievements(user) {
  const now = Math.floor(Date.now() / 1000);
  const rules = [
    { key: 'lvl_10', name: 'Reach Level 10', pts: 15, ok: user.level >= 10 },
    { key: 'lvl_25', name: 'Reach Level 25', pts: 30, ok: user.level >= 25 },
    { key: 'lvl_50', name: 'Reach Level 50', pts: 60, ok: user.level >= 50 },
    { key: 'lvl_100', name: 'Reach Level 100', pts: 150, ok: user.level >= 100 },
    { key: 'wars_10', name: 'Win 10 Wars', pts: 15, ok: user.wars_won >= 10 },
    { key: 'wars_100', name: 'Win 100 Wars', pts: 50, ok: user.wars_won >= 100 },
    { key: 'ff_10', name: 'Win 10 Fist Fights', pts: 15, ok: user.fist_fights_won >= 10 },
    { key: 'ff_100', name: 'Win 100 Fist Fights', pts: 50, ok: user.fist_fights_won >= 100 },
    { key: 'crimes_25', name: 'Succeed 25 Crimes', pts: 15, ok: user.crimes_succeeded >= 25 },
    { key: 'crimes_250', name: 'Succeed 250 Crimes', pts: 50, ok: user.crimes_succeeded >= 250 },
    { key: 'ops_10', name: 'Complete 10 Syndicate Operations', pts: 20, ok: user.ops_completed >= 10 },
    { key: 'mugs_10', name: 'Mug 10 Rivals', pts: 15, ok: user.mugs_count >= 10 },
    { key: 'mugs_100', name: 'Mug 100 Rivals', pts: 50, ok: user.mugs_count >= 100 },
    { key: 'kills_10', name: '10 Hit List Kills', pts: 20, ok: user.kills_count >= 10 },
    { key: 'kills_100', name: '100 Hit List Kills', pts: 75, ok: user.kills_count >= 100 },
    { key: 'busts_10', name: 'Make 10 Jailbreaks', pts: 20, ok: user.busts_succeeded >= 10 },
    { key: 'arrests_10', name: 'Arrest 10 Most Wanted', pts: 20, ok: user.arrests_succeeded >= 10 },
    { key: 'races_10', name: 'Win 10 Street Races', pts: 20, ok: user.races_won >= 10 },
    { key: 'bank_1m', name: '$1,000,000 in the Bank', pts: 25, ok: user.bank_cash >= 1000000 },
    { key: 'bank_100m', name: '$100,000,000 in the Bank', pts: 100, ok: user.bank_cash >= 100000000 },
  ];

  for (const r of rules) {
    if (!r.ok) continue;
    const has = db.prepare('SELECT id FROM user_achievements WHERE user_id = ? AND ach_key = ?').get(user.id, r.key);
    if (!has) {
      db.prepare('INSERT INTO user_achievements (user_id, ach_key, ach_name, points_awarded, earned_at) VALUES (?, ?, ?, ?, ?)')
        .run(user.id, r.key, r.name, r.pts, now);
      db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(r.pts, user.id);
      addEvent(user.id, `Achievement Unlocked: "${r.name}" (+${r.pts} Points)!`);
    }
  }
}

function applyLevelUps(user) {
  let leveledUp = false;
  let levelsGained = 0;

  while (user.xp >= xpRequiredForLevel(user.level)) {
    user.xp -= xpRequiredForLevel(user.level);
    user.level += 1;
    levelsGained += 1;
    leveledUp = true;

    user.max_hp += 15;
    user.max_nerve += 1;
    user.max_energy += 1;
    user.points += 5;

    user.hp = user.max_hp;
    user.nerve = user.max_nerve;
    user.energy = user.max_energy;
    user.awake = user.max_awake;
  }

  if (leveledUp) {
    db.prepare(`
      UPDATE users
      SET level = ?, xp = ?, points = ?, max_hp = ?, max_nerve = ?, max_energy = ?,
          hp = ?, nerve = ?, energy = ?, awake = ?
      WHERE id = ?
    `).run(
      user.level, user.xp, user.points, user.max_hp, user.max_nerve, user.max_energy,
      user.hp, user.nerve, user.energy, user.awake, user.id
    );
    addEvent(
      user.id,
      `Level Up! Reached Level ${user.level} (+${levelsGained * 5} Gym Points & full bar refill).`
    );
  }
  return levelsGained;
}

function getFullUser(userId) {
  const now = Math.floor(Date.now() / 1000);
  const user = db.prepare(`
    SELECT u.*,
           s.strength, s.defense, s.speed,
           c.code AS city_code, c.name AS city_name, c.gym_multiplier, c.mastery_perk_label,
           h.name AS house_name, h.max_awake AS house_max_awake,
           j.title AS job_title, j.company AS job_company, j.daily_pay AS job_pay,
           g.name AS gang_name, g.tag AS gang_tag, g.banner_text AS gang_banner,
           p.username AS partner_name,
           pw.name AS primary_weapon_name, pw.str_mod AS pw_str, pw.def_mod AS pw_def, pw.spd_mod AS pw_spd,
           sw.name AS secondary_weapon_name, sw.str_mod AS sw_str, sw.def_mod AS sw_def, sw.spd_mod AS sw_spd,
           ar.name AS armor_name, ar.str_mod AS ar_str, ar.def_mod AS ar_def, ar.spd_mod AS ar_spd,
           ba.name AS backup_armor_name, ba.str_mod AS ba_str, ba.def_mod AS ba_def, ba.spd_mod AS ba_spd,
           vh.name AS vehicle_name, vh.str_mod AS vh_str, vh.def_mod AS vh_def, vh.spd_mod AS vh_spd, vh.effect_type AS vh_type,
           bv.name AS backup_vehicle_name, bv.str_mod AS bv_str, bv.def_mod AS bv_def, bv.spd_mod AS bv_spd,
           gd.name AS gadget_name, gd.str_mod AS gd_str, gd.def_mod AS gd_def, gd.spd_mod AS gd_spd, gd.effect_type AS gd_type
    FROM users u
    JOIN user_stats s ON s.user_id = u.id
    JOIN cities c ON c.id = u.city_id
    JOIN houses h ON h.id = u.house_id
    LEFT JOIN jobs j ON j.id = u.job_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    LEFT JOIN users p ON p.id = u.partner_id
    LEFT JOIN items pw ON pw.id = u.primary_weapon_id
    LEFT JOIN items sw ON sw.id = u.secondary_weapon_id
    LEFT JOIN items ar ON ar.id = u.armor_id
    LEFT JOIN items ba ON ba.id = u.backup_armor_id
    LEFT JOIN items vh ON vh.id = u.vehicle_id
    LEFT JOIN items bv ON bv.id = u.backup_vehicle_id
    LEFT JOIN items gd ON gd.id = u.gadget_id
    WHERE u.id = ?
  `).get(userId);
  if (!user) return null;

  const invRows = db.prepare('SELECT item_id, item_xp FROM user_inventory WHERE user_id = ?').all(userId);
  const xpMap = new Map(invRows.map((r) => [r.item_id, r.item_xp]));

  function slotBonus(itemId, baseVal, mult = 1.0) {
    if (!itemId || !baseVal) return 0;
    const m = getItemMastery(xpMap.get(itemId) || 0);
    return (baseVal * mult) * (1 + m.bonusPct / 100);
  }

  const equipStr =
    slotBonus(user.primary_weapon_id, user.pw_str, 1.0) +
    slotBonus(user.secondary_weapon_id, user.sw_str, 0.5) +
    slotBonus(user.armor_id, user.ar_str, 1.0) +
    slotBonus(user.vehicle_id, user.vh_str, 1.0) +
    slotBonus(user.gadget_id, user.gd_str, 1.0);

  const equipDef =
    slotBonus(user.armor_id, user.ar_def, 1.0) +
    slotBonus(user.backup_armor_id, user.ba_def, 0.5) +
    slotBonus(user.primary_weapon_id, user.pw_def, 1.0) +
    slotBonus(user.vehicle_id, user.vh_def, 1.0) +
    slotBonus(user.gadget_id, user.gd_def, 1.0);

  const equipSpd =
    slotBonus(user.vehicle_id, user.vh_spd, 1.0) +
    slotBonus(user.backup_vehicle_id, user.bv_spd, 0.5) +
    slotBonus(user.primary_weapon_id, user.pw_spd, 1.0) +
    slotBonus(user.armor_id, user.ar_spd, 1.0) +
    slotBonus(user.gadget_id, user.gd_spd, 1.0);

  db.prepare('DELETE FROM user_drug_effects WHERE user_id = ? AND expires_at <= ?').run(userId, now);
  const activeDrugs = db.prepare('SELECT * FROM user_drug_effects WHERE user_id = ? AND expires_at > ?').all(userId, now);

  let strDrugPct = 0;
  let defDrugPct = 0;
  let spdDrugPct = 0;
  for (const d of activeDrugs) {
    if (d.stat_type === 'strength') strDrugPct += d.bonus_pct;
    if (d.stat_type === 'defense') defDrugPct += d.bonus_pct;
    if (d.stat_type === 'speed') spdDrugPct += d.bonus_pct;
  }

  const masteredOps = db.prepare('SELECT COUNT(*) AS c FROM user_operation_mastery WHERE user_id = ? AND mastery_pct >= 100').get(userId).c;
  const masteryMult = 1 + (masteredOps * 0.015);

  user.active_drugs = activeDrugs;
  user.mastered_ops_count = masteredOps;
  user.is_rm = user.rm_until > now;
  user.is_wp = user.wp_until > now;
  user.effective_max_hp = user.active_gear_class === 'Kingpin Gear' ? Math.round(user.max_hp * 1.2) : user.max_hp;

  user.eff_strength = Math.round(((user.strength + user.academy_str + equipStr) * (1 + strDrugPct / 100) * masteryMult) * 100) / 100;
  user.eff_defense = Math.round(((user.defense + user.academy_def + equipDef) * (1 + defDrugPct / 100) * masteryMult) * 100) / 100;
  user.eff_speed = Math.round(((user.speed + user.academy_spd + equipSpd) * (1 + spdDrugPct / 100) * masteryMult) * 100) / 100;
  user.total_stats = Math.round((user.strength + user.defense + user.speed) * 100) / 100;

  user.now = now;
  user.in_jail = user.jail_until > now;
  user.in_hospital = user.hospital_until > now;
  user.jail_remaining = Math.max(0, user.jail_until - now);
  user.hospital_remaining = Math.max(0, user.hospital_until - now);
  user.xp_needed = xpRequiredForLevel(user.level);
  user.age_days = Math.max(1, Math.floor((now - user.created_at) / 86400));

  return user;
}

function regenerateUser(userId) {
  const now = Math.floor(Date.now() / 1000);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) return null;

  let dirty = false;

  if (user.time_travel_until > 0 && user.time_travel_until <= now) {
    user.time_travel_until = 0;
    const pastCity = db.prepare("SELECT id FROM cities WHERE code = 'PAST'").get();
    if (pastCity && user.city_id === pastCity.id) user.city_id = 1;
    dirty = true;
  }

  if (user.jail_until > 0 && user.jail_until <= now) {
    user.jail_until = 0;
    user.jail_reason = '';
    dirty = true;
  }
  if (user.hospital_until > 0 && user.hospital_until <= now) {
    user.hospital_until = 0;
    user.hospital_reason = '';
    const effMaxHp = user.active_gear_class === 'Kingpin Gear' ? Math.round(user.max_hp * 1.2) : user.max_hp;
    if (user.hp < Math.floor(effMaxHp * 0.5)) {
      user.hp = Math.floor(effMaxHp * 0.5);
    }
    dirty = true;
  }

  const elapsed = now - user.last_regen_at;
  const ticks = Math.floor(elapsed / TICK_SEC);
  if (ticks > 0) {
    const isRm = user.rm_until > now;
    const gc = user.active_gear_class;
    const isOg = gc === 'OG Gear';

    let hpRate = isRm ? 1000 : 500;
    if (gc === 'Ninja Gear') hpRate *= 2;

    let enRate = isOg ? 0 : (isRm ? 10 : 5);
    if (!isOg && ['Sniper Gear', 'Ninja Gear', 'Thief Gear', 'Outlaw Gear', 'Archangel Gear'].includes(gc)) enRate *= 2;

    let awRate = isOg ? 0 : (isRm ? 10 : 5);
    if (!isOg && ['Outlaw Gear', 'Archangel Gear'].includes(gc)) awRate *= 2;

    let nvRate = isOg ? 0 : (isRm ? 10 : 5);
    if (!isOg && gc === 'Thief Gear') nvRate *= 2;

    const effMaxHp = gc === 'Kingpin Gear' ? Math.round(user.max_hp * 1.2) : user.max_hp;
    user.hp = Math.min(effMaxHp, user.hp + ticks * hpRate);
    user.energy = Math.min(user.max_energy, user.energy + ticks * enRate);
    user.awake = Math.min(user.max_awake, user.awake + ticks * awRate);
    user.nerve = Math.min(user.max_nerve, user.nerve + ticks * nvRate);

    if (user.wanted_stars > 0 && gc !== 'Outlaw Gear' && gc !== 'OG Gear') {
      user.wanted_stars = Math.max(0, user.wanted_stars - ticks);
    }

    user.last_regen_at = user.last_regen_at + ticks * TICK_SEC;
    dirty = true;
  }

  const daySec = 86400;
  if ((now - user.last_rollover_at) >= daySec) {
    const days = Math.min(5, Math.floor((now - user.last_rollover_at) / daySec));
    const isRm = user.rm_until > now;
    let bankGain = 0;
    let cashGain = 0;
    const notes = [];

    if (user.has_bank && user.bank_cash > 0) {
      const rate = isRm ? 0.02 : 0.01;
      for (let i = 0; i < days; i++) {
        const interest = Math.min(500000, Math.floor(user.bank_cash * rate));
        user.bank_cash += interest;
        bankGain += interest;
      }
      if (bankGain > 0) {
        db.prepare('INSERT INTO bank_logs (user_id, type, amount, balance_after, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(user.id, 'interest', bankGain, user.bank_cash, now);
        notes.push(`Bank Interest: +$${bankGain.toLocaleString()}`);
      }
    }

    if (user.nightclubs_count > 0) {
      const perClub = user.active_gear_class === 'Kingpin Gear' ? 3000 : 1500;
      const clubIncome = user.nightclubs_count * perClub * days;
      if (user.has_bank) user.bank_cash += clubIncome;
      else user.cash += clubIncome;
      notes.push(`Nightclub Fronts (${user.nightclubs_count}): +$${clubIncome.toLocaleString()}`);
    }

    if (user.job_id) {
      const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(user.job_id);
      if (job) {
        const pay = job.daily_pay * days;
        cashGain += pay;
        db.prepare(`
          UPDATE user_stats
          SET strength = ROUND(strength + ?, 2), defense = ROUND(defense + ?, 2), speed = ROUND(speed + ?, 2)
          WHERE user_id = ?
        `).run(job.str_gain * days, job.def_gain * days, job.spd_gain * days, user.id);
        notes.push(`Job (${job.title}): +$${pay.toLocaleString()}`);
      }
    }

    const terrIncome = db.prepare('SELECT COALESCE(SUM(daily_income), 0) AS total FROM territories WHERE owner_user_id = ?').get(user.id).total;
    if (terrIncome > 0) {
      cashGain += terrIncome * days;
      notes.push(`Territories: +$${(terrIncome * days).toLocaleString()}`);
    }

    const labs = db.prepare('SELECT * FROM drug_labs WHERE user_id = ?').all(user.id);
    if (labs.length > 0 && isRm) {
      const labCash = labs.reduce((acc, l) => acc + l.level * 15000 * days, 0);
      cashGain += labCash;
      notes.push(`Synthetics Labs: +$${labCash.toLocaleString()}`);
    }

    user.cash += cashGain;
    user.cage_wins_today = 0;
    user.last_rollover_at = user.last_rollover_at + days * daySec;
    dirty = true;

    if (notes.length > 0) {
      addEvent(user.id, `Daily Rollover Payout: ${notes.join(' | ')}`);
    }
  }

  if (dirty) {
    db.prepare(`
      UPDATE users
      SET city_id = ?, hp = ?, energy = ?, awake = ?, nerve = ?, wanted_stars = ?,
          cash = ?, bank_cash = ?, cage_wins_today = ?,
          jail_until = ?, jail_reason = ?, hospital_until = ?, hospital_reason = ?,
          time_travel_until = ?, last_regen_at = ?, last_rollover_at = ?, last_active_at = ?
      WHERE id = ?
    `).run(
      user.city_id, user.hp, user.energy, user.awake, user.nerve, user.wanted_stars,
      user.cash, user.bank_cash, user.cage_wins_today,
      user.jail_until, user.jail_reason, user.hospital_until, user.hospital_reason,
      user.time_travel_until, user.last_regen_at, user.last_rollover_at, now,
      user.id
    );
  } else {
    db.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').run(now, user.id);
  }

  applyLevelUps(user);
  const full = getFullUser(userId);
  checkAchievements(full);
  return getFullUser(userId);
}

function getHourlyAwards() {
  const since = Math.floor(Date.now() / 1000) - 3600;

  const warLord = db.prepare(`
    SELECT u.id, u.username, g.tag AS gang_tag, COUNT(DISTINCT a.defender_id) AS cnt
    FROM attack_logs a
    JOIN users u ON u.id = a.winner_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    WHERE a.created_at >= ? AND a.fight_type = 'war' AND u.is_npc = 0
    GROUP BY u.id ORDER BY cnt DESC LIMIT 1
  `).get(since);

  const bountyHunter = db.prepare(`
    SELECT u.id, u.username, g.tag AS gang_tag, COUNT(*) AS cnt
    FROM bounties b
    JOIN users u ON u.id = b.claimed_by_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    WHERE b.claimed_at >= ? AND u.is_npc = 0
    GROUP BY u.id ORDER BY cnt DESC LIMIT 1
  `).get(since);

  const brawler = db.prepare(`
    SELECT u.id, u.username, g.tag AS gang_tag, COUNT(DISTINCT a.defender_id) AS cnt
    FROM attack_logs a
    JOIN users u ON u.id = a.winner_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    WHERE a.created_at >= ? AND a.fight_type = 'fist' AND u.is_npc = 0
    GROUP BY u.id ORDER BY cnt DESC LIMIT 1
  `).get(since);

  const thief = db.prepare(`
    SELECT u.id, u.username, g.tag AS gang_tag, COUNT(DISTINCT a.defender_id) AS cnt
    FROM attack_logs a
    JOIN users u ON u.id = a.winner_id
    LEFT JOIN gangs g ON g.id = u.gang_id
    WHERE a.created_at >= ? AND a.fight_type = 'mug' AND u.is_npc = 0
    GROUP BY u.id ORDER BY cnt DESC LIMIT 1
  `).get(since);

  return { warLord, bountyHunter, brawler, thief };
}

module.exports = {
  GEAR_CLASSES,
  ACADEMY_COURSES,
  GIFT_CATALOG,
  regenerateUser,
  getFullUser,
  applyLevelUps,
  addEvent,
  awardMedal,
  checkAchievements,
  getHourlyAwards,
};
