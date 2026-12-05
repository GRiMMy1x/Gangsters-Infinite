const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { randomInt, formatMoney } = require('../engine/formulas');
const { applyLevelUps, awardMedal } = require('../engine/regen');

const router = express.Router();

router.get('/operations', requireAuth, requireFree, (req, res) => {
  const ops = db.prepare(`
    SELECT co.*, COALESCE(uom.mastery_pct, 0) AS mastery_pct, COALESCE(uom.completions, 0) AS completions
    FROM city_operations co
    LEFT JOIN user_operation_mastery uom ON uom.operation_id = co.id AND uom.user_id = ?
    WHERE co.city_id = ?
    ORDER BY co.tier ASC
  `).all(req.user.id, req.user.city_id);

  const cityMasteredCount = ops.filter((o) => o.mastery_pct >= 100).length;

  res.render('operations', {
    title: `${req.user.city_name} Syndicate Operations`,
    ops,
    cityMasteredCount,
  });
});

router.post('/operations/run', requireAuth, requireFree, (req, res) => {
  const opId = parseInt(req.body.operation_id, 10);
  const op = db.prepare('SELECT * FROM city_operations WHERE id = ? AND city_id = ?').get(opId, req.user.city_id);
  if (!op) {
    req.session.flash = { type: 'error', message: 'Operation not found in your current city.' };
    return res.redirect('/operations');
  }

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (u.energy < op.energy_cost) {
      throw new Error(`Requires ${op.energy_cost} Energy (you have ${u.energy}).`);
    }

    db.prepare('UPDATE users SET energy = energy - ? WHERE id = ?').run(op.energy_cost, u.id);

    const cashEarned = randomInt(op.min_cash, op.max_cash);
    const ptsEarned = Math.random() < 0.35 ? randomInt(1, 3) : 0;

    db.prepare(`
      UPDATE users
      SET cash = cash + ?, xp = xp + ?, points = points + ?, ops_completed = ops_completed + 1
      WHERE id = ?
    `).run(cashEarned, op.xp_reward, ptsEarned, u.id);

    const prev = db.prepare('SELECT mastery_pct, completions FROM user_operation_mastery WHERE user_id = ? AND operation_id = ?').get(u.id, op.id);
    const oldPct = prev ? prev.mastery_pct : 0;
    const newPct = Math.min(100, oldPct + op.mastery_step);

    db.prepare(`
      INSERT INTO user_operation_mastery (user_id, operation_id, mastery_pct, completions)
      VALUES (?, ?, ?, 1)
      ON CONFLICT(user_id, operation_id) DO UPDATE SET
        mastery_pct = excluded.mastery_pct,
        completions = completions + 1
    `).run(u.id, op.id, newPct);

    let lootMsg = '';
    if (op.drop_item_name && Math.random() < 0.30) {
      const item = db.prepare('SELECT id, name FROM items WHERE name = ?').get(op.drop_item_name);
      if (item) {
        db.prepare(`
          INSERT INTO user_inventory (user_id, item_id, quantity, item_xp) VALUES (?, ?, 1, 0)
          ON CONFLICT(user_id, item_id) DO UPDATE SET quantity = quantity + 1
        `).run(u.id, item.id);
        lootMsg = ` Loot Drop: [${item.name}]!`;
      }
    }

    let masteryBonusMsg = '';
    if (oldPct < 100 && newPct >= 100) {
      db.prepare('UPDATE users SET points = points + 10 WHERE id = ?').run(u.id);
      awardMedal(u.id, 'city_master', 'Syndicate Operations Master', `Reached 100% Mastery on ${op.name}`, 0);
      masteryBonusMsg = ' 100% OPERATION MASTERED (+10 Points & +1.5% Permanent Attribute Bonus)!';
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
    const lvlGain = applyLevelUps(updated);

    return `Completed "${op.name}": +${formatMoney(cashEarned)}, +${op.xp_reward} XP${ptsEarned ? ', +' + ptsEarned + ' Pts' : ''} (Mastery: ${newPct}%).${lootMsg}${masteryBonusMsg}${lvlGain > 0 ? ' LEVEL UP to Lv.' + updated.level + '!' : ''}`;
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/operations');
});

module.exports = router;
