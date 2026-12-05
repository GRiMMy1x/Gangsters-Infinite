const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db/database');
const { addEvent } = require('../engine/regen');

const router = express.Router();

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('auth/login', { title: 'Sign In' });
});

router.post('/login', (req, res) => {
  const username = (req.body.username || '').trim();
  const password = req.body.password || '';

  const user = db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) AND is_npc = 0').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    req.session.flash = { type: 'error', message: 'Invalid username or password.' };
    return res.redirect('/login');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (user.is_banned) {
    if (user.banned_until > 0 && user.banned_until <= nowSec) {
      db.prepare("UPDATE users SET is_banned = 0, ban_reason = '', banned_until = 0 WHERE id = ?").run(user.id);
    } else {
      const expStr = user.banned_until > 0 ? ` until ${new Date(user.banned_until * 1000).toLocaleString()}` : ' permanently';
      req.session.flash = { type: 'error', message: `Account BANNED${expStr}. Reason: ${user.ban_reason || 'Staff decision'}` };
      return res.redirect('/login');
    }
  }

  req.session.userId = user.id;
  req.session.flash = { type: 'success', message: `Welcome back to Gangsters Infinite, ${user.username}.` };
  res.redirect('/');
});

router.get('/register', (req, res) => {
  if (req.user) return res.redirect('/');
  const ref = (req.query.ref || '').trim().toUpperCase();
  res.render('auth/register', { title: 'Register Gangster', ref });
});

router.post('/register', (req, res) => {
  const username = (req.body.username || '').trim();
  const email = (req.body.email || '').trim().toLowerCase();
  const gender = req.body.gender === 'Female' ? 'Female' : 'Male';
  const password = req.body.password || '';
  const confirm = req.body.confirm_password || '';
  const refCode = (req.body.ref_code || '').trim().toUpperCase();

  if (!/^[a-zA-Z0-9_ ]{3,20}$/.test(username)) {
    req.session.flash = { type: 'error', message: 'Username must be 3–20 characters.' };
    return res.redirect('/register');
  }
  if (!email.includes('@') || email.length < 5) {
    req.session.flash = { type: 'error', message: 'Please enter a valid email address.' };
    return res.redirect('/register');
  }
  if (password.length < 6) {
    req.session.flash = { type: 'error', message: 'Password must be at least 6 characters.' };
    return res.redirect('/register');
  }
  if (password !== confirm) {
    req.session.flash = { type: 'error', message: 'Passwords do not match.' };
    return res.redirect('/register');
  }

  const existing = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)').get(username, email);
  if (existing) {
    req.session.flash = { type: 'error', message: 'That username or email is already taken.' };
    return res.redirect('/register');
  }

  const now = Math.floor(Date.now() / 1000);
  const hash = bcrypt.hashSync(password, 10);
  const myRefCode = (username.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'GANG') + Math.floor(100 + Math.random() * 900);

  const createTx = db.transaction(() => {
    let referrer = null;
    if (refCode) {
      referrer = db.prepare('SELECT id, username FROM users WHERE referral_code = ?').get(refCode);
    }

    const info = db.prepare(`
      INSERT INTO users (
        username, email, password_hash, gender, referral_code, referred_by_id,
        last_rollover_at, last_regen_at, last_active_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(username, email, hash, gender, myRefCode, referrer ? referrer.id : null, now, now, now, now);

    const newId = info.lastInsertRowid;
    db.prepare('INSERT INTO user_stats (user_id, strength, defense, speed) VALUES (?, 15, 15, 15)').run(newId);

    if (referrer) {
      db.prepare('UPDATE users SET referral_points = referral_points + 5, points = points + 10 WHERE id = ?').run(referrer.id);
      addEvent(referrer.id, `Referral Bonus: ${username} joined using your referral code! (+5 Referral Points, +10 Points)`);
    }

    addEvent(newId, 'Welcome to New York, NY! Claim your Daily Award at the top, run Syndicate Operations, buy a Racket Empire in Infinite Realty, and train with Points in the Gym.');
    return newId;
  });

  const newUserId = createTx();
  req.session.userId = newUserId;
  req.session.flash = { type: 'success', message: 'Account created! You started with $5,000 Cash and 100 Gym Points.' };
  res.redirect('/');
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

module.exports = router;
