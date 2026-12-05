const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { calcCrimeSuccessChance, randomInt, formatMoney } = require('../engine/formulas');
const { applyLevelUps } = require('../engine/regen');

const router = express.Router();

function runCrime(userId, crime) {
  const now = Math.floor(Date.now() / 1000);
  return db.transaction(() => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const s = db.prepare('SELECT * FROM user_stats WHERE user_id = ?').get(userId);

    if (u.level < crime.min_level) {
      throw new Error(`Requires Level ${crime.min_level} for "${crime.name}".`);
    }
    if (u.nerve < crime.nerve_cost) {
      throw new Error(`Not enough Nerve! "${crime.name}" costs ${crime.nerve_cost} Nerve (you have ${u.nerve}).`);
    }

    db.prepare('UPDATE users SET nerve = nerve - ? WHERE id = ?').run(crime.nerve_cost, u.id);

    const chance = calcCrimeSuccessChance(s.speed, u.level, crime);
    if (Math.random() * 100 <= chance) {
      const cashEarned = randomInt(crime.min_cash, crime.max_cash);
      const ptsEarned = Math.random() < 0.55 ? randomInt(1, Math.max(2, Math.ceil(crime.nerve_cost / 10))) : 0;

      db.prepare(`
        UPDATE users
        SET cash = cash + ?, xp = xp + ?, points = points + ?, crimes_succeeded = crimes_succeeded + 1
        WHERE id = ?
      `).run(cashEarned, crime.xp_reward, ptsEarned, u.id);

      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
      const lvlGain = applyLevelUps(updated);

      return {
        outcome: 'success',
        message: `Success (${crime.name}): Scored ${formatMoney(cashEarned)} + ${crime.xp_reward} XP` +
          (ptsEarned > 0 ? ` + ${ptsEarned} Points!` : '!') +
          (lvlGain > 0 ? ` LEVEL UP to Lv.${updated.level}!` : ''),
      };
    } else {
      db.prepare('UPDATE users SET crimes_failed = crimes_failed + 1 WHERE id = ?').run(u.id);
      const blCity = db.prepare("SELECT id FROM cities WHERE code = 'BL'").get();
      const inBadlands = blCity && u.city_id === blCity.id;
      if (!inBadlands && Math.random() < crime.jail_chance) {
        const cell = randomInt(1, 8);
        db.prepare('UPDATE users SET jail_until = ?, jail_cell = ?, jail_reason = ?, jailed_count = jailed_count + 1 WHERE id = ?')
          .run(now + 300, cell, `Busted on ${crime.name}`, u.id);
        return {
          outcome: 'jailed',
          message: `Busted! Police threw you in Jail Cell #${cell} for 5 minutes after failing "${crime.name}".`,
        };
      }
      return {
        outcome: 'fail',
        message: `Failed "${crime.name}", but you slipped away before the cops arrived.`,
      };
    }
  })();
}

router.get('/crimes', requireAuth, requireFree, (req, res) => {
  const crimes = db.prepare('SELECT * FROM crimes ORDER BY nerve_cost ASC').all();
  const enriched = crimes.map((c) => ({
    ...c,
    chance: calcCrimeSuccessChance(req.user.eff_speed, req.user.level, c),
  }));
  res.render('crimes', { title: 'Crime Jobs', crimes: enriched });
});

router.post('/crimes/do', requireAuth, requireFree, (req, res) => {
  const crimeId = parseInt(req.body.crime_id, 10);
  const crime = db.prepare('SELECT * FROM crimes WHERE id = ?').get(crimeId);
  if (!crime) return res.redirect('/crimes');

  try {
    const r = runCrime(req.user.id, crime);
    req.session.flash = { type: r.outcome === 'success' ? 'success' : 'error', message: r.message };
    if (r.outcome === 'jailed') return res.redirect('/jail');
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/crimes');
});

router.post('/crimes/quick/:nerve', requireAuth, requireFree, (req, res) => {
  const nerve = parseInt(req.params.nerve, 10);
  const back = req.get('Referrer') || '/crimes';
  const crime = db.prepare('SELECT * FROM crimes WHERE nerve_cost = ?').get(nerve);
  if (!crime) {
    req.session.flash = { type: 'error', message: `No ${nerve}nv crime configured.` };
    return res.redirect(back);
  }

  try {
    const r = runCrime(req.user.id, crime);
    req.session.flash = { type: r.outcome === 'success' ? 'success' : 'error', message: r.message };
    if (r.outcome === 'jailed') return res.redirect('/jail');
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect(back);
});

module.exports = router;
