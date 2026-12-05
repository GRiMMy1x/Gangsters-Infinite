const { db } = require('../db/database');
const { randomInt } = require('./formulas');
const { addEvent } = require('./regen');

function getWorldInt(key, fallback = 0) {
  const row = db.prepare('SELECT val_int FROM world_state WHERE key = ?').get(key);
  return row ? row.val_int : fallback;
}

function setWorldInt(key, val) {
  db.prepare(`
    INSERT INTO world_state (key, val_int, val_text) VALUES (?, ?, '')
    ON CONFLICT(key) DO UPDATE SET val_int = excluded.val_int
  `).run(key, val);
}

function runWorldTick() {
  const now = Math.floor(Date.now() / 1000);
  const lastTick = getWorldInt('last_world_tick', 0);
  if ((now - lastTick) < 45) return;

  const tx = db.transaction(() => {
    setWorldInt('last_world_tick', now);

    db.prepare("UPDATE users SET jail_until = 0, jail_reason = '' WHERE is_npc = 1 AND jail_until > 0 AND jail_until <= ?").run(now);
    db.prepare("UPDATE users SET hospital_until = 0, hospital_reason = '', hp = max_hp WHERE is_npc = 1 AND hospital_until > 0 AND hospital_until <= ?").run(now);
    db.prepare('UPDATE users SET cash = MAX(cash, level * 850 + 1500), hp = max_hp WHERE is_npc = 1 AND hospital_until <= ?').run(now);

    const currentInmates = db.prepare('SELECT COUNT(*) AS c FROM users WHERE jail_until > ?').get(now).c;
    if (currentInmates < 3) {
      const freeBots = db.prepare(`
        SELECT id FROM users
        WHERE is_npc = 1 AND bot_type = 'street_mob' AND jail_until <= ? AND hospital_until <= ?
          AND city_id != (SELECT id FROM cities WHERE code = 'BL')
        ORDER BY RANDOM() LIMIT ?
      `).all(now, now, 3 - currentInmates);

      const charges = [
        'Caught hotwiring a Muscle Coupe',
        'Busted running untaxed whiskey',
        'Caught cracking a jewelry safe',
        'Busted during an armored car heist',
      ];
      for (const b of freeBots) {
        db.prepare('UPDATE users SET jail_until = ?, jail_cell = ?, jail_reason = ? WHERE id = ?')
          .run(now + randomInt(180, 420), randomInt(1, 8), charges[randomInt(0, charges.length - 1)], b.id);
      }
    }

    const wantedCount = db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_npc = 1 AND wanted_stars >= 10 AND jail_until <= ?').get(now).c;
    if (wantedCount < 2) {
      const candidates = db.prepare(`
        SELECT id FROM users
        WHERE is_npc = 1 AND bot_type = 'street_mob' AND jail_until <= ? AND wanted_stars < 10
        ORDER BY RANDOM() LIMIT 2
      `).all(now);
      for (const c of candidates) {
        db.prepare('UPDATE users SET wanted_stars = ? WHERE id = ?').run(randomInt(10, 12), c.id);
      }
    }

    const openCh = db.prepare("SELECT COUNT(*) AS c FROM challenges WHERE status = 'open'").get().c;
    if (openCh < 3) {
      const challengers = db.prepare("SELECT id FROM users WHERE is_npc = 1 AND bot_type = 'street_mob' ORDER BY RANDOM() LIMIT 2").all();
      for (const ch of challengers) {
        const isPts = Math.random() < 0.45;
        const amt = isPts ? randomInt(5, 25) : randomInt(1500, 15000);
        db.prepare("INSERT INTO challenges (challenger_id, opponent_id, wager_type, wager_amount, status, created_at) VALUES (?, NULL, ?, ?, 'open', ?)")
          .run(ch.id, isPts ? 'points' : 'cash', amt, now);
      }
    }

    const openListings = db.prepare('SELECT COUNT(*) AS c FROM market_listings').get().c;
    if (openListings < 3) {
      const seller = db.prepare("SELECT id FROM users WHERE is_npc = 1 AND bot_type = 'street_mob' ORDER BY RANDOM() LIMIT 1").get();
      if (seller) {
        if (Math.random() < 0.5) {
          db.prepare("INSERT INTO market_listings (seller_id, listing_type, item_id, quantity, price_each, created_at) VALUES (?, 'points', NULL, ?, ?, ?)")
            .run(seller.id, randomInt(10, 40), randomInt(350, 650), now);
        } else {
          const rareItem = db.prepare("SELECT id, buy_price FROM items WHERE category IN ('weapon','armor','vehicle','drug') ORDER BY RANDOM() LIMIT 1").get();
          if (rareItem) {
            db.prepare("INSERT INTO market_listings (seller_id, listing_type, item_id, quantity, price_each, created_at) VALUES (?, 'item', ?, 1, ?, ?)")
              .run(seller.id, rareItem.id, Math.max(500, Math.round(rareItem.buy_price * 0.85)), now);
          }
        }
      }
    }

    const kidnappedCount = db.prepare('SELECT COUNT(*) AS c FROM kids WHERE kidnapped_by_id IS NOT NULL').get().c;
    if (kidnappedCount === 0) {
      const freeKid = db.prepare('SELECT id FROM kids WHERE kidnapped_by_id IS NULL ORDER BY RANDOM() LIMIT 1').get();
      const kidnapper = db.prepare("SELECT id FROM users WHERE is_npc = 1 AND bot_type = 'street_mob' ORDER BY RANDOM() LIMIT 1").get();
      if (freeKid && kidnapper) {
        db.prepare('UPDATE kids SET kidnapped_by_id = ?, last_kidnapped_at = ? WHERE id = ?').run(kidnapper.id, now, freeKid.id);
      }
    }

    const lastHourAward = getWorldInt('last_hourly_award_at', now);
    if ((now - lastHourAward) >= 3600) {
      setWorldInt('last_hourly_award_at', now);
      const since = now - 3600;

      const awardRows = [
        {
          col: 'ha_war_lord',
          label: 'War Lord of the Hour',
          row: db.prepare("SELECT winner_id AS uid, COUNT(DISTINCT defender_id) AS cnt FROM attack_logs WHERE created_at >= ? AND fight_type = 'war' GROUP BY winner_id ORDER BY cnt DESC LIMIT 1").get(since),
        },
        {
          col: 'ha_brawler',
          label: 'Brawler of the Hour',
          row: db.prepare("SELECT winner_id AS uid, COUNT(DISTINCT defender_id) AS cnt FROM attack_logs WHERE created_at >= ? AND fight_type = 'fist' GROUP BY winner_id ORDER BY cnt DESC LIMIT 1").get(since),
        },
        {
          col: 'ha_bounty_hunter',
          label: 'Bounty Hunter of the Hour',
          row: db.prepare('SELECT claimed_by_id AS uid, COUNT(*) AS cnt FROM bounties WHERE claimed_at >= ? GROUP BY claimed_by_id ORDER BY cnt DESC LIMIT 1').get(since),
        },
        {
          col: 'ha_thief',
          label: 'Thief of the Hour',
          row: db.prepare("SELECT winner_id AS uid, COUNT(DISTINCT defender_id) AS cnt FROM attack_logs WHERE created_at >= ? AND fight_type = 'mug' GROUP BY winner_id ORDER BY cnt DESC LIMIT 1").get(since),
        },
      ];

      for (const a of awardRows) {
        if (a.row && a.row.uid) {
          db.prepare(`UPDATE users SET ${a.col} = ${a.col} + 1, points = points + 25 WHERE id = ?`).run(a.row.uid);
          addEvent(a.row.uid, `Hourly Award Won: ${a.label}! (+25 Points & Profile Plaque)`);
        }
      }
    }
  });

  try {
    tx();
  } catch (_) {}
}

module.exports = { runWorldTick };
