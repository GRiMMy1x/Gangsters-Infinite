const { db } = require('../db/database');
const { regenerateUser, getHourlyAwards, GEAR_CLASSES } = require('../engine/regen');
const { formatMoney, formatDuration } = require('../engine/formulas');
const icons = require('../engine/icons');
const { runWorldTick } = require('../engine/world');

function attachGlobals(req, res, next) {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;

  res.locals.formatMoney = formatMoney;
  res.locals.formatDuration = formatDuration;
  res.locals.icons = icons;
  res.locals.currentPath = req.path;
  res.locals.gearClasses = GEAR_CLASSES;
  res.locals.user = null;
  res.locals.unreadEvents = 0;
  res.locals.unreadMail = 0;
  res.locals.openBountiesCount = 0;
  res.locals.jailCount = 0;
  res.locals.invitesCount = 0;
  res.locals.activeDuel = null;
  res.locals.recentShouts = [];
  res.locals.hourlyAwards = null;
  res.locals.serverTimeStr = new Date().toLocaleString('en-US', {
    month: 'long', day: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
  });

  if (req.session.userId) {
    runWorldTick();
    const user = regenerateUser(req.session.userId);
    if (!user) {
      req.session.destroy(() => res.redirect('/login'));
      return;
    }
    const checkNow = Math.floor(Date.now() / 1000);
    if (user.is_banned) {
      if (user.banned_until > 0 && user.banned_until <= checkNow) {
        db.prepare("UPDATE users SET is_banned = 0, ban_reason = '', banned_until = 0 WHERE id = ?").run(user.id);
      } else {
        req.session.destroy(() => res.redirect('/login'));
        return;
      }
    }
    const now = Math.floor(Date.now() / 1000);
    res.locals.user = user;
    req.user = user;
    res.locals.unreadEvents = db.prepare('SELECT COUNT(*) AS c FROM events WHERE user_id = ? AND is_read = 0').get(user.id).c;
    res.locals.unreadMail = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE recipient_id = ? AND is_read = 0').get(user.id).c;
    res.locals.openBountiesCount = db.prepare('SELECT COUNT(*) AS c FROM bounties WHERE claimed_by_id IS NULL').get().c;
    res.locals.jailCount = db.prepare('SELECT COUNT(*) AS c FROM users WHERE jail_until > ?').get(now).c;
    res.locals.invitesCount = db.prepare('SELECT COUNT(*) AS c FROM gang_invites WHERE invited_user_id = ?').get(user.id).c;
    res.locals.activeDuel = db.prepare('SELECT id, defender_id FROM active_duels WHERE attacker_id = ?').get(user.id) || null;
    res.locals.recentShouts = db.prepare(`
      SELECT s.*, u.username, g.tag AS gang_tag
      FROM shoutbox s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN gangs g ON g.id = u.gang_id
      ORDER BY s.created_at DESC LIMIT 4
    `).all();
    res.locals.hourlyAwards = getHourlyAwards();
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.redirect('/login');
  }
  next();
}

function requireFree(req, res, next) {
  if (req.user.in_jail) {
    req.session.flash = { type: 'error', message: 'You cannot do that while locked up in Jail!' };
    return res.redirect('/jail');
  }
  if (req.user.in_hospital) {
    req.session.flash = { type: 'error', message: 'You cannot do that while recovering in the Hospital!' };
    return res.redirect('/hospital');
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || !req.user.is_admin) {
    req.session.flash = { type: 'error', message: 'Admin privileges required.' };
    return res.redirect('/');
  }
  next();
}

module.exports = {
  attachGlobals,
  requireAuth,
  requireFree,
  requireAdmin,
};
