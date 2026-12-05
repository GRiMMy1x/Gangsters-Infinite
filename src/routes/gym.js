const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { calcGymGain, calcSuperGymGain, formatMoney } = require('../engine/formulas');
const { ACADEMY_COURSES } = require('../engine/regen');

const router = express.Router();

router.get('/gym', requireAuth, requireFree, (req, res) => {
  const hardCore = req.query.mode === 'hardcore';
  const defaultEnergy = Math.max(0, req.user.energy);
  const predictedGain = calcGymGain(defaultEnergy, req.user.awake, req.user.max_awake, req.user.gym_multiplier, hardCore);
  const superGymGain = calcSuperGymGain(req.user.max_energy, req.user.gym_multiplier);

  res.render('gym', {
    title: 'Infinite Gym',
    hardCore,
    predictedGain,
    superGymGain,
  });
});

router.post('/gym/train', requireAuth, requireFree, (req, res) => {
  const stat = req.body.stat;
  const hardCore = req.body.hard_core === '1';
  const energyToSpend = parseInt(req.body.amount, 10);
  const backUrl = hardCore ? '/gym?mode=hardcore' : '/gym';

  if (!['strength', 'defense', 'speed'].includes(stat)) {
    req.session.flash = { type: 'error', message: 'Invalid stat selected.' };
    return res.redirect(backUrl);
  }
  if (!Number.isInteger(energyToSpend) || energyToSpend < 1) {
    req.session.flash = { type: 'error', message: 'Enter a valid amount of Energy to train.' };
    return res.redirect(backUrl);
  }

  const trainTx = db.transaction(() => {
    const u = db.prepare('SELECT energy, points, awake, max_awake, city_id FROM users WHERE id = ?').get(req.user.id);
    const city = db.prepare('SELECT gym_multiplier FROM cities WHERE id = ?').get(u.city_id);

    if (u.awake <= 0) {
      throw new Error('You have 0 Awake! Without Awake, you gain NO stat points. Rest or pop No-Doze first.');
    }
    if (u.energy < energyToSpend) {
      throw new Error(`Not enough Energy! You only have ${u.energy} energy.`);
    }
    if (hardCore && u.points < 5) {
      throw new Error('Hard Core Training requires 5 Points per session in addition to Energy!');
    }

    const gain = calcGymGain(energyToSpend, u.awake, u.max_awake, city.gym_multiplier, hardCore);
    const awakeDrain = Math.min(u.awake, Math.max(1, Math.ceil(energyToSpend * (hardCore ? 0.65 : 0.45))));
    const ptsDrain = hardCore ? 5 : 0;

    db.prepare('UPDATE users SET energy = energy - ?, points = points - ?, awake = awake - ? WHERE id = ?')
      .run(energyToSpend, ptsDrain, awakeDrain, req.user.id);
    db.prepare(`UPDATE user_stats SET ${stat} = ROUND(${stat} + ?, 2) WHERE user_id = ?`).run(gain, req.user.id);

    return { gain, awakeDrain };
  });

  try {
    const { gain, awakeDrain } = trainTx();
    const label = stat.charAt(0).toUpperCase() + stat.slice(1);
    req.session.flash = {
      type: 'success',
      message: `${hardCore ? '[Hard Core] ' : ''}Trained ${label} with ${energyToSpend} energy: gained +${gain.toLocaleString()} ${label} (-${awakeDrain} awake).`,
    };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect(backUrl);
});

router.post('/gym/super-train', requireAuth, requireFree, (req, res) => {
  const stat = req.body.stat;
  if (!['strength', 'defense', 'speed'].includes(stat)) {
    req.session.flash = { type: 'error', message: 'Invalid stat selected.' };
    return res.redirect('/gym');
  }

  const ptsCost = 100;
  const bankCost = 2500000;

  const superTx = db.transaction(() => {
    const u = db.prepare('SELECT points, bank_cash, max_energy, city_id FROM users WHERE id = ?').get(req.user.id);
    const city = db.prepare('SELECT gym_multiplier FROM cities WHERE id = ?').get(u.city_id);

    if (u.points < ptsCost) {
      throw new Error(`Super Gym requires ${ptsCost} Points (you have ${u.points}).`);
    }
    if (u.bank_cash < bankCost) {
      throw new Error(`Super Gym requires ${formatMoney(bankCost)} in the Bank (you have ${formatMoney(u.bank_cash)}).`);
    }

    const gain = calcSuperGymGain(u.max_energy, city.gym_multiplier);
    db.prepare('UPDATE users SET points = points - ?, bank_cash = bank_cash - ? WHERE id = ?')
      .run(ptsCost, bankCost, req.user.id);
    db.prepare(`UPDATE user_stats SET ${stat} = ROUND(${stat} + ?, 2) WHERE user_id = ?`)
      .run(gain, req.user.id);

    return gain;
  });

  try {
    const gain = superTx();
    const label = stat.charAt(0).toUpperCase() + stat.slice(1);
    req.session.flash = {
      type: 'success',
      message: `SUPER GYM: Fast-trained ${label} for +${gain.toLocaleString()} points (0 Energy & 0 Awake spent)!`,
    };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/gym');
});

router.post('/gym/rest', requireAuth, requireFree, (req, res) => {
  const cost = 500;
  const restTx = db.transaction(() => {
    const u = db.prepare('SELECT cash, awake, max_awake FROM users WHERE id = ?').get(req.user.id);
    if (u.awake >= u.max_awake) throw new Error('You are already at full awake.');
    if (u.cash < cost) throw new Error(`Safehouse rest costs ${formatMoney(cost)} cash.`);
    db.prepare('UPDATE users SET cash = cash - ?, awake = max_awake WHERE id = ?').run(cost, req.user.id);
  });

  try {
    restTx();
    req.session.flash = { type: 'success', message: 'Rested at the Safehouse ($500) — You are back at full awake. Hammer Time!' };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/gym');
});

router.get('/academy', requireAuth, requireFree, (req, res) => {
  const completedRows = db.prepare('SELECT course_key FROM user_academy_courses WHERE user_id = ?').all(req.user.id);
  const completedSet = new Set(completedRows.map((r) => r.course_key));
  res.render('academy', { title: 'Gangsters Infinite Academy', courses: ACADEMY_COURSES, completedSet });
});

router.post('/academy/enroll', requireAuth, requireFree, (req, res) => {
  const courseKey = req.body.course_key;
  if (req.user.level < 10) {
    req.session.flash = { type: 'error', message: 'Gangsters Infinite Academy unlocks at Level 10!' };
    return res.redirect('/academy');
  }

  let found = null;
  let statCol = null;
  for (const [branch, list] of Object.entries(ACADEMY_COURSES)) {
    const hit = list.find((c) => c.key === courseKey);
    if (hit) {
      found = hit;
      statCol = branch === 'Offense' ? 'academy_str' : branch === 'Speed' ? 'academy_spd' : 'academy_def';
      break;
    }
  }
  if (!found) return res.redirect('/academy');

  const now = Math.floor(Date.now() / 1000);
  const tx = db.transaction(() => {
    const already = db.prepare('SELECT id FROM user_academy_courses WHERE user_id = ? AND course_key = ?').get(req.user.id, found.key);
    if (already) throw new Error('You already completed that Academy course!');
    const u = db.prepare('SELECT cash FROM users WHERE id = ?').get(req.user.id);
    if (u.cash < found.cost) throw new Error(`Tuition costs ${formatMoney(found.cost)} cash.`);

    db.prepare('INSERT INTO user_academy_courses (user_id, course_key, completed_at) VALUES (?, ?, ?)').run(req.user.id, found.key, now);
    db.prepare(`UPDATE users SET cash = cash - ?, ${statCol} = ${statCol} + ? WHERE id = ?`)
      .run(found.cost, found.bonus, req.user.id);
  });

  try {
    tx();
    req.session.flash = { type: 'success', message: `Graduated "${found.name}"! Permanently gained +${found.bonus} mastery stat bonus.` };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/academy');
});

module.exports = router;
