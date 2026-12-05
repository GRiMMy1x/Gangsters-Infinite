const { db } = require('../db/database');
const { getFullUser, regenerateUser, addEvent, applyLevelUps, awardMedal } = require('./regen');
const { randomInt, formatMoney } = require('./formulas');

const KINGPIN_DROPS = {
  'Sal "Two-Tone" Rizzo': { item: null, medalKey: 'kingpin_slayer', medalName: 'Brooklyn Enforcer', desc: 'Took out Sal "Two-Tone" Rizzo off the Hit List' },
  'Vinnie "Crowbar" Castellano': { item: 'Crow Bar', medalKey: 'crowbar_breaker', medalName: 'Iron Breaker', desc: 'Took out Vinnie "Crowbar" Castellano off the Hit List' },
  'Dante "Ghost" Moretti': { item: 'Thief Mask', medalKey: 'ghost_hunter', medalName: 'Ghost Hunter', desc: 'Took out Dante "Ghost" Moretti off the Hit List' },
  'Elena "Deadeye" Vance': { item: 'Sniper Rifle', medalKey: 'deadeye_shot', medalName: 'Deadeye Marksman', desc: 'Took out Elena "Deadeye" Vance off the Hit List' },
  'Kenji "Kuro" Takahashi': { item: 'Katana', medalKey: 'shadow_blade', medalName: 'Shadow Blade', desc: 'Took out Kenji "Kuro" Takahashi off the Hit List' },
  'Carmela "Viper" Russo': { item: 'Venom Stiletto', medalKey: 'viper_venom', medalName: 'Viper Venom', desc: 'Took out Carmela "Viper" Russo off the Hit List' },
  'Marcus "Wrench" Kowalski': { item: 'Twin-Turbo Kit', medalKey: 'turbo_king', medalName: 'Motor City King', desc: 'Took out Marcus "Wrench" Kowalski off the Hit List' },
  'Tasha "Harbor" Brooks': { item: 'Tear Gas', medalKey: 'harbor_watch', medalName: 'Harbor Watch', desc: 'Took out Tasha "Harbor" Brooks off the Hit List' },
  'Viktor "Iron" Volkov': { item: 'Frag Grenade', medalKey: 'iron_curtain', medalName: 'Iron Curtain', desc: 'Took out Viktor "Iron" Volkov off the Hit List' },
  'Hector "El Lobo" Salazar': { item: 'Gold Plated 1911', medalKey: 'cartel_bane', medalName: 'Cartel Bane', desc: 'Took out Hector "El Lobo" Salazar off the Hit List' },
  'Silas "The Reaper" Graves': { item: 'Flame Thrower', medalKey: 'reaper_bane', medalName: 'Badlands Reaper', desc: 'Took out Silas "The Reaper" Graves off the Hit List' },
  'Don Lorenzo Bellini': { item: 'Mini-Gun', medalKey: 'architect_fall', medalName: 'Architect\'s Fall', desc: 'Took out Don Lorenzo Bellini off the Hit List' },
};

function awardItemXp(userId, itemId, xpAdd) {
  if (!itemId) return;
  db.prepare('UPDATE user_inventory SET item_xp = item_xp + ? WHERE user_id = ? AND item_id = ?').run(xpAdd, userId, itemId);
}

function resolveCombat(attackerId, defenderId, mode = 'war', throneRole = null) {
  const now = Math.floor(Date.now() / 1000);
  if (attackerId === defenderId) {
    return { error: 'You cannot attack yourself.' };
  }

  const attacker = regenerateUser(attackerId);
  const defender = regenerateUser(defenderId);
  if (!defender) return { error: 'Target gangster not found.' };

  if (attacker.in_jail) return { error: 'You are locked in Jail!' };
  if (attacker.in_hospital) return { error: 'You are recovering in the Hospital!' };
  if (defender.in_jail) return { error: `${defender.username} is currently in Jail.` };
  if (defender.in_hospital) return { error: `${defender.username} is protected in the Hospital.` };

  const gc = attacker.active_gear_class;
  const isSniperRemote = gc === 'Sniper Gear' && (mode === 'war' || mode === 'hitlist') && defender.city_code !== 'BL';
  if (attacker.city_id !== defender.city_id && !isSniperRemote) {
    return { error: `${defender.username} is in ${defender.city_name}. Travel there first (or equip Sniper Gear).` };
  }

  let energyCost = 0;
  let nerveCost = 0;
  if (mode === 'mug') {
    nerveCost = gc === 'Thief Gear' ? Math.max(5, Math.round(attacker.max_nerve * 0.15)) : 10;
    if (attacker.nerve < nerveCost) return { error: `Mugging requires ${nerveCost} Nerve (you have ${attacker.nerve}).` };
  } else if (mode !== 'throne') {
    energyCost = ['Sniper Gear', 'Ninja Gear', 'Thief Gear'].includes(gc)
      ? Math.max(10, Math.round(attacker.max_energy * 0.15))
      : Math.max(15, Math.round(attacker.max_energy * 0.10));
    if (attacker.energy < energyCost) return { error: `Requires ${energyCost} Energy (you have ${attacker.energy}).` };
  }

  const aStr = mode === 'fist' ? (attacker.strength + attacker.academy_str) : attacker.eff_strength;
  const aDef = mode === 'fist' ? (attacker.defense + attacker.academy_def) : attacker.eff_defense;
  const aSpd = mode === 'fist' ? (attacker.speed + attacker.academy_spd) : attacker.eff_speed;

  const dStr = mode === 'fist' ? (defender.strength + defender.academy_str) : defender.eff_strength;
  const dDef = mode === 'fist' ? (defender.defense + defender.academy_def) : defender.eff_defense;
  const dSpd = mode === 'fist' ? (defender.speed + defender.academy_spd) : defender.eff_speed;

  const floorHp = (mode === 'hitlist' || mode === 'throne') ? 0 : 9;

  let aHp = attacker.hp;
  let dHp = defender.hp;
  const rounds = [];

  let c4Triggered = false;
  if (defender.c4_planted && mode !== 'fist') {
    c4Triggered = true;
    const blast = Math.max(40, Math.round(aHp * 0.28));
    aHp = Math.max(floorHp + 1, aHp - blast);
    rounds.push(`KABOOM! ${defender.username}'s rigged C4 on their ${defender.vehicle_name || 'vehicle'} detonated for ${blast} explosive damage!`);
  }

  let attackerTurn = aSpd >= dSpd;
  rounds.push(
    attackerTurn
      ? `Your Speed (${Math.round(aSpd)}) outpaces ${defender.username} (${Math.round(dSpd)}) — you strike first!`
      : `${defender.username}'s Speed (${Math.round(dSpd)}) outpaces yours (${Math.round(aSpd)}) — they strike first!`
  );

  let turns = 0;
  while (aHp > floorHp && dHp > floorHp && turns < 40) {
    turns += 1;
    if (attackerTurn) {
      const ratio = aStr / Math.max(1, dDef);
      const baseDmg = ratio >= 1
        ? (aStr * 0.32) * (0.9 + Math.random() * 0.25)
        : (aStr * 0.14) * Math.max(0.35, ratio) * (0.85 + Math.random() * 0.3);
      const dmg = Math.max(4, Math.round(baseDmg));
      dHp = Math.max(floorHp, dHp - dmg);
      rounds.push(`Turn ${turns}: You hit ${defender.username} for ${dmg} damage (${dHp} HP left).`);
    } else {
      const ratio = dStr / Math.max(1, aDef);
      const baseDmg = ratio >= 1
        ? (dStr * 0.32) * (0.9 + Math.random() * 0.25)
        : (dStr * 0.14) * Math.max(0.35, ratio) * (0.85 + Math.random() * 0.3);
      const dmg = Math.max(4, Math.round(baseDmg));
      aHp = Math.max(floorHp, aHp - dmg);
      rounds.push(`Turn ${turns}: ${defender.username} hits you for ${dmg} damage (${aHp} HP left).`);
    }
    attackerTurn = !attackerTurn;
  }

  const attackerWon = dHp <= floorHp && aHp > floorHp;
  const stealth = (gc === 'Ninja Gear' && defender.active_gear_class !== 'Ninja Gear') ? 1 : 0;

  let summary = '';
  let cashStolen = 0;
  let bountyClaimed = 0;
  let xpGained = 0;
  let itemXpEarned = 0;

  const tx = db.transaction(() => {
    if (c4Triggered) {
      db.prepare('UPDATE users SET c4_planted = 0 WHERE id = ?').run(defender.id);
    }
    if (energyCost > 0) db.prepare('UPDATE users SET energy = MAX(0, energy - ?) WHERE id = ?').run(energyCost, attacker.id);
    if (nerveCost > 0) db.prepare('UPDATE users SET nerve = MAX(0, nerve - ?) WHERE id = ?').run(nerveCost, attacker.id);

    if (attackerWon) {
      const baseXp = Math.max(35, Math.round(defender.level * 40 * (gc === 'OG Gear' ? 1.2 : 1.0)));
      xpGained = baseXp;

      if (['war', 'throne', 'hitlist'].includes(mode)) {
        itemXpEarned = 2;
        awardItemXp(attacker.id, attacker.primary_weapon_id, 2);
        awardItemXp(attacker.id, attacker.armor_id, 2);
        awardItemXp(attacker.id, attacker.vehicle_id, 2);
        awardItemXp(attacker.id, attacker.secondary_weapon_id, 1);
        awardItemXp(attacker.id, attacker.backup_armor_id, 1);
        awardItemXp(attacker.id, attacker.backup_vehicle_id, 1);
      }

      if (mode === 'mug') {
        const freshDef = db.prepare('SELECT cash FROM users WHERE id = ?').get(defender.id);
        const mult = gc === 'Thief Gear' ? 2.0 : 1.0;
        const pct = (0.08 + Math.random() * 0.08) * mult;
        cashStolen = Math.min(freshDef.cash, Math.floor(freshDef.cash * pct));
        if (cashStolen > 0) {
          db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(cashStolen, defender.id);
          db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(cashStolen, attacker.id);
        }
        db.prepare('UPDATE users SET mugged_count = mugged_count + 1 WHERE id = ?').run(defender.id);
        db.prepare('UPDATE users SET mugs_count = mugs_count + 1, xp = xp + ?, hp = ?, wanted_stars = MIN(12, wanted_stars + 2) WHERE id = ?')
          .run(xpGained, Math.max(1, aHp), attacker.id);
        summary = `You mugged ${defender.username} for ${formatMoney(cashStolen)} and gained ${xpGained} XP!`;
      } else if (mode === 'fist') {
        db.prepare('UPDATE users SET fist_fights_won = fist_fights_won + 1, xp = xp + ?, hp = ? WHERE id = ?')
          .run(xpGained, Math.max(1, aHp), attacker.id);
        summary = `You knocked out ${defender.username} in a Fist Fight and earned ${xpGained} XP!`;
      } else if (mode === 'punk') {
        db.prepare('UPDATE users SET xp = xp + ?, hp = ? WHERE id = ?').run(Math.round(xpGained * 0.6), Math.max(1, aHp), attacker.id);
        summary = `You punked ${defender.username} with a knuckle sandwich (+${Math.round(xpGained * 0.6)} XP)!`;
      } else if (mode === 'throne') {
        const role = throneRole === 'queen' ? 'queen' : 'king';
        db.prepare(`
          INSERT INTO city_thrones (city_id, role, user_id, crowned_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(city_id, role) DO UPDATE SET user_id = excluded.user_id, crowned_at = excluded.crowned_at
        `).run(attacker.city_id, role, attacker.id, now);
        db.prepare('UPDATE users SET kills_count = kills_count + 1, xp = xp + ?, hp = ? WHERE id = ?')
          .run(xpGained * 2, Math.max(1, aHp), attacker.id);
        db.prepare(`
          INSERT INTO newspaper (author_id, category, headline, body, created_at)
          VALUES (?, 'Throne', ?, ?, ?)
        `).run(
          attacker.id,
          `New ${role.toUpperCase()} of ${attacker.city_name}: ${attacker.username}!`,
          `${attacker.username} dethroned ${defender.username} in a fight to the death to claim the ${role.toUpperCase()} Throne of ${attacker.city_name}!`,
          now
        );
        summary = `VICTORY! You defeated ${defender.username} and claimed the ${role.toUpperCase()} Throne of ${attacker.city_name}!`;
      } else if (mode === 'hitlist') {
        const openBounties = db.prepare('SELECT id, amount, placed_by_id FROM bounties WHERE target_id = ? AND claimed_by_id IS NULL').all(defender.id);
        for (const b of openBounties) {
          if (b.placed_by_id === attacker.id && !defender.is_npc) continue;
          bountyClaimed += b.amount;
          db.prepare('UPDATE bounties SET claimed_by_id = ?, claimed_at = ? WHERE id = ?').run(attacker.id, now, b.id);
        }
        if (bountyClaimed > 0) {
          db.prepare('UPDATE users SET cash = cash + ?, bounties_collected = bounties_collected + 1 WHERE id = ?')
            .run(bountyClaimed, attacker.id);
        }
        const isPast = attacker.city_code === 'PAST';
        db.prepare(`
          UPDATE users
          SET kills_count = kills_count + 1,
              past_kills_count = past_kills_count + ?,
              xp = xp + ?, hp = ?,
              wanted_stars = MIN(12, wanted_stars + 2)
          WHERE id = ?
        `).run(isPast ? 1 : 0, xpGained, Math.max(1, aHp), attacker.id);

        let botBonusText = '';
        if (defender.bot_type === 'hitlist_bot') {
          db.prepare('UPDATE users SET points = points + 25 WHERE id = ?').run(attacker.id);
          botBonusText = ' +25 Hitlist Kingpin Points!';
          const dropInfo = KINGPIN_DROPS[defender.username];
          if (dropInfo) {
            awardMedal(attacker.id, dropInfo.medalKey, dropInfo.medalName, dropInfo.desc, 0);
            if (dropInfo.item) {
              const dropItem = db.prepare('SELECT id, name FROM items WHERE name = ?').get(dropInfo.item);
              if (dropItem) {
                db.prepare(`
                  INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, 1, 0)
                  ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + 1
                `).run(attacker.id, dropItem.id);
                botBonusText += ` Dropped [${dropItem.name}] into your Inventory!`;
              }
            }
          }
          const placerRow = db.prepare('SELECT id FROM users WHERE is_npc = 0 ORDER BY id ASC LIMIT 1').get();
          const placerId = placerRow ? placerRow.id : attacker.id;
          const newBounty = Math.max(5000, defender.level * 5000);
          db.prepare('INSERT INTO bounties (target_id, placed_by_id, amount, anonymous, reason, created_at) VALUES (?, ?, ?, 1, ?, ?)')
            .run(defender.id, placerId, newBounty, 'Most Wanted Kingpin Contract', now);
        }

        summary = `HIT EXECUTED! You took out ${defender.username} off the Hit List for ${formatMoney(bountyClaimed)} + ${xpGained} XP!${botBonusText}`;
      } else {
        const isPast = attacker.city_code === 'PAST';
        const execBonus = gc === 'Cartel Gear' ? ' (Cartel Execution!)' : '';
        db.prepare(`
          UPDATE users
          SET wars_won = wars_won + 1,
              kills_count = kills_count + ?,
              past_kills_count = past_kills_count + ?,
              xp = xp + ?, hp = ?,
              wanted_stars = MIN(12, wanted_stars + 2)
          WHERE id = ?
        `).run(gc === 'Cartel Gear' ? 1 : 0, isPast ? 1 : 0, xpGained, Math.max(1, aHp), attacker.id);

        if (attacker.gang_id) {
          db.prepare('UPDATE gangs SET respect = respect + 2 WHERE id = ?').run(attacker.gang_id);
        }
        summary = `You won the War against ${defender.username}${execBonus} and earned ${xpGained} XP!`;
      }

      if (defender.bot_type === 'hitlist_bot') {
        db.prepare('UPDATE users SET hp = max_hp WHERE id = ?').run(defender.id);
      } else {
        const hospSec = gc === 'Cartel Gear' && mode === 'war' ? 7200 : 1800;
        db.prepare('UPDATE users SET hp = 1, hospital_until = ?, hospital_reason = ?, attacks_lost = attacks_lost + 1, deaths_count = deaths_count + 1 WHERE id = ?')
          .run(now + hospSec, `${mode.toUpperCase()} loss to ${stealth ? 'an unknown Ninja' : attacker.username}`, defender.id);
      }

      if (!stealth) {
        addEvent(defender.id, `${attacker.username} defeated you in a ${mode.toUpperCase()}!`);
      }

      db.prepare(`
        INSERT INTO attack_logs (attacker_id, defender_id, fight_type, winner_id, cash_stolen, bounty_claimed, xp_gained, stealth, summary, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(attacker.id, defender.id, mode, attacker.id, cashStolen, bountyClaimed, xpGained, stealth, summary, now);

      const updatedAttacker = db.prepare('SELECT * FROM users WHERE id = ?').get(attacker.id);
      applyLevelUps(updatedAttacker);
    } else {
      const hospSec = 1800;
      db.prepare('UPDATE users SET hp = 1, hospital_until = ?, hospital_reason = ?, attacks_lost = attacks_lost + 1, deaths_count = deaths_count + 1 WHERE id = ?')
        .run(now + hospSec, `Defeated while attacking ${defender.username}`, attacker.id);
      db.prepare('UPDATE users SET hp = ?, wars_won = wars_won + 1 WHERE id = ?').run(Math.max(1, dHp), defender.id);

      summary = `You were beaten down by ${defender.username} and rushed to the Hospital!`;
      if (!stealth) {
        addEvent(defender.id, `${attacker.username} attacked you, and you sent them to the Hospital!`);
      }

      db.prepare(`
        INSERT INTO attack_logs (attacker_id, defender_id, fight_type, winner_id, cash_stolen, bounty_claimed, xp_gained, stealth, summary, created_at)
        VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?, ?)
      `).run(attacker.id, defender.id, mode, defender.id, stealth, summary, now);
    }
  });

  tx();
  return {
    won: attackerWon,
    mode,
    summary,
    rounds,
    cashStolen,
    bountyClaimed,
    xpGained,
    itemXpEarned,
    attackerSnap: {
      id: attacker.id,
      username: attacker.username,
      avatar_url: attacker.avatar_url,
      level: attacker.level,
      str: Math.round(aStr),
      def: Math.round(aDef),
      spd: Math.round(aSpd),
      weapon: mode === 'fist' ? 'Fists' : (attacker.primary_weapon_name || 'Fists'),
      armor: mode === 'fist' ? 'None' : (attacker.armor_name || 'None'),
      vehicle: mode === 'fist' ? 'None' : (attacker.vehicle_name || 'On Foot'),
      hpEnd: Math.max(0, aHp),
      hpMax: attacker.effective_max_hp,
    },
    defenderSnap: {
      id: defender.id,
      username: defender.username,
      avatar_url: defender.avatar_url,
      level: defender.level,
      str: Math.round(dStr),
      def: Math.round(dDef),
      spd: Math.round(dSpd),
      weapon: mode === 'fist' ? 'Fists' : (defender.primary_weapon_name || 'Fists'),
      armor: mode === 'fist' ? 'None' : (defender.armor_name || 'None'),
      vehicle: mode === 'fist' ? 'None' : (defender.vehicle_name || 'On Foot'),
      hpEnd: Math.max(0, dHp),
      hpMax: defender.effective_max_hp,
    },
  };
}

function startTacticalDuel(attackerId, defenderId) {
  const now = Math.floor(Date.now() / 1000);
  if (attackerId === defenderId) return { error: 'You cannot duel yourself.' };

  const attacker = regenerateUser(attackerId);
  const defender = regenerateUser(defenderId);
  if (!defender) return { error: 'Target gangster not found.' };
  if (attacker.in_jail || attacker.in_hospital) return { error: 'You must be out of Jail and Hospital to start a Duel.' };
  if (defender.in_jail || defender.in_hospital) return { error: `${defender.username} is currently unavailable.` };
  if (attacker.city_id !== defender.city_id && attacker.active_gear_class !== 'Sniper Gear') {
    return { error: `Travel to ${defender.city_name} first to challenge ${defender.username}.` };
  }

  const existing = db.prepare('SELECT * FROM active_duels WHERE attacker_id = ?').get(attackerId);
  if (existing) return { duel: existing };

  if (attacker.energy < 15) return { error: 'Starting a Tactical Duel requires 15 Energy.' };

  db.transaction(() => {
    db.prepare('UPDATE users SET energy = energy - 15 WHERE id = ?').run(attackerId);
    const logs = [`Tactical Duel engaged against ${defender.username} in ${attacker.city_name}! Select your weapon or move.`];
    db.prepare(`
      INSERT INTO active_duels (attacker_id, defender_id, attacker_hp, defender_hp, status, turn_count, log_json, created_at)
      VALUES (?, ?, ?, ?, 'ongoing', 0, ?, ?)
    `).run(attackerId, defenderId, attacker.hp, defender.hp, JSON.stringify(logs), now);
  })();

  return { duel: db.prepare('SELECT * FROM active_duels WHERE attacker_id = ?').get(attackerId) };
}

function stepTacticalDuel(attackerId, move = 'primary') {
  const now = Math.floor(Date.now() / 1000);
  const duel = db.prepare('SELECT * FROM active_duels WHERE attacker_id = ?').get(attackerId);
  if (!duel || duel.status !== 'ongoing') return { error: 'No active duel in progress.' };

  const attacker = getFullUser(duel.attacker_id);
  const defender = getFullUser(duel.defender_id);
  const logs = JSON.parse(duel.log_json || '[]');
  const turn = duel.turn_count + 1;

  let aHp = duel.attacker_hp;
  let dHp = duel.defender_hp;

  let mult = 1.0;
  let weaponLabel = attacker.primary_weapon_name || 'Fists';
  if (move === 'secondary') {
    mult = 0.85;
    weaponLabel = attacker.secondary_weapon_name || 'Backup Sidearm';
  } else if (move === 'gadget') {
    mult = 1.15;
    weaponLabel = attacker.gadget_name || 'Tactical Strike';
  } else if (move === 'fists') {
    mult = 0.65;
    weaponLabel = 'Bare Knuckles';
  }

  const aRatio = (attacker.eff_strength * mult) / Math.max(1, defender.eff_defense);
  const aDmg = Math.max(6, Math.round(attacker.eff_strength * mult * (aRatio >= 1 ? 0.34 : 0.18) * (0.9 + Math.random() * 0.25)));
  dHp = Math.max(0, dHp - aDmg);
  logs.push(`[Round ${turn}] You struck ${defender.username} with ${weaponLabel} for ${aDmg} damage (${dHp} HP left).`);

  let status = 'ongoing';
  if (dHp <= 0) {
    status = 'won';
    logs.push(`${defender.username} is down! Choose your finisher: Leave, Mug, or Hospitalize.`);
  } else {
    const dRatio = defender.eff_strength / Math.max(1, attacker.eff_defense);
    const dDmg = Math.max(5, Math.round(defender.eff_strength * (dRatio >= 1 ? 0.30 : 0.15) * (0.85 + Math.random() * 0.3)));
    aHp = Math.max(0, aHp - dDmg);
    logs.push(`[Round ${turn}] ${defender.username} countered with ${defender.primary_weapon_name || 'Fists'} for ${dDmg} damage (${aHp} HP left).`);

    if (aHp <= 0) {
      status = 'lost';
      logs.push(`You collapsed! ${defender.username} won the duel.`);
    }
  }

  db.transaction(() => {
    db.prepare('UPDATE active_duels SET attacker_hp = ?, defender_hp = ?, status = ?, turn_count = ?, log_json = ? WHERE id = ?')
      .run(aHp, dHp, status, turn, JSON.stringify(logs), duel.id);
    db.prepare('UPDATE users SET hp = ? WHERE id = ?').run(Math.max(1, aHp), attacker.id);

    if (status === 'lost') {
      db.prepare("UPDATE users SET hp = 1, hospital_until = ?, hospital_reason = ?, attacks_lost = attacks_lost + 1, deaths_count = deaths_count + 1 WHERE id = ?")
        .run(now + 1800, `Lost a Tactical Duel to ${defender.username}`, attacker.id);
      db.prepare('DELETE FROM active_duels WHERE id = ?').run(duel.id);
    }
  })();

  return { duel: db.prepare('SELECT * FROM active_duels WHERE id = ?').get(duel.id) || { status: 'lost' } };
}

function finishTacticalDuel(attackerId, finisher = 'leave') {
  const now = Math.floor(Date.now() / 1000);
  const duel = db.prepare('SELECT * FROM active_duels WHERE attacker_id = ?').get(attackerId);
  if (!duel || duel.status !== 'won') return { error: 'No won duel ready to finish.' };

  const attacker = getFullUser(duel.attacker_id);
  const defender = getFullUser(duel.defender_id);
  const baseXp = Math.max(40, defender.level * 45);

  let cashStolen = 0;
  let bountyClaimed = 0;
  let xpGained = baseXp;
  let summary = '';

  db.transaction(() => {
    awardItemXp(attacker.id, attacker.primary_weapon_id, 2);
    awardItemXp(attacker.id, attacker.armor_id, 2);
    awardItemXp(attacker.id, attacker.vehicle_id, 2);

    if (finisher === 'mug') {
      xpGained = Math.round(baseXp * 0.8);
      const freshDef = db.prepare('SELECT cash FROM users WHERE id = ?').get(defender.id);
      cashStolen = Math.floor(freshDef.cash * 0.14);
      if (cashStolen > 0) {
        db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(cashStolen, defender.id);
        db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(cashStolen, attacker.id);
      }
      db.prepare('UPDATE users SET mugs_count = mugs_count + 1, wars_won = wars_won + 1, xp = xp + ? WHERE id = ?')
        .run(xpGained, attacker.id);
      summary = `Duel Finished: Mugged ${defender.username} for ${formatMoney(cashStolen)} and gained ${xpGained} XP!`;
    } else if (finisher === 'hospitalize') {
      const openBounties = db.prepare('SELECT id, amount FROM bounties WHERE target_id = ? AND claimed_by_id IS NULL').all(defender.id);
      for (const b of openBounties) {
        bountyClaimed += b.amount;
        db.prepare('UPDATE bounties SET claimed_by_id = ?, claimed_at = ? WHERE id = ?').run(attacker.id, now, b.id);
      }
      if (bountyClaimed > 0) {
        db.prepare('UPDATE users SET cash = cash + ?, bounties_collected = bounties_collected + 1 WHERE id = ?')
          .run(bountyClaimed, attacker.id);
      }
      db.prepare('UPDATE users SET kills_count = kills_count + 1, wars_won = wars_won + 1, xp = xp + ? WHERE id = ?')
        .run(xpGained, attacker.id);
      summary = `Duel Finished: Hospitalized ${defender.username} (+${xpGained} XP)${bountyClaimed > 0 ? ' and claimed ' + formatMoney(bountyClaimed) + ' in bounties!' : '!'}`;
    } else {
      xpGained = Math.round(baseXp * 1.4);
      db.prepare('UPDATE users SET wars_won = wars_won + 1, xp = xp + ? WHERE id = ?').run(xpGained, attacker.id);
      summary = `Duel Finished: Left ${defender.username} on the curb for ${xpGained} XP!`;
    }

    if (defender.bot_type !== 'hitlist_bot') {
      db.prepare('UPDATE users SET hp = 1, hospital_until = ?, hospital_reason = ? WHERE id = ?')
        .run(now + (finisher === 'hospitalize' ? 3600 : 1200), `Defeated in Tactical Duel by ${attacker.username}`, defender.id);
    } else {
      db.prepare('UPDATE users SET hp = max_hp WHERE id = ?').run(defender.id);
    }

    db.prepare(`
      INSERT INTO attack_logs (attacker_id, defender_id, fight_type, winner_id, cash_stolen, bounty_claimed, xp_gained, stealth, summary, created_at)
      VALUES (?, ?, 'war', ?, ?, ?, ?, 0, ?, ?)
    `).run(attacker.id, defender.id, attacker.id, cashStolen, bountyClaimed, xpGained, summary, now);

    db.prepare('DELETE FROM active_duels WHERE id = ?').run(duel.id);
    const updatedAttacker = db.prepare('SELECT * FROM users WHERE id = ?').get(attacker.id);
    applyLevelUps(updatedAttacker);
  })();

  return { summary };
}

module.exports = {
  resolveCombat,
  startTacticalDuel,
  stepTacticalDuel,
  finishTacticalDuel,
};
