const session = require('express-session');

class SQLiteSessionStore extends session.Store {
  constructor(db, options = {}) {
    super();
    this.db = db;
    this.ttl = options.ttl || 86400 * 7;
    this.cleanupInterval = setInterval(() => this.cleanup(), 15 * 60 * 1000);
    if (this.cleanupInterval.unref) this.cleanupInterval.unref();
  }

  cleanup() {
    try {
      const now = Math.floor(Date.now() / 1000);
      this.db.prepare('DELETE FROM sessions WHERE expired < ?').run(now);
    } catch (_) {}
  }

  get(sid, callback) {
    try {
      const now = Math.floor(Date.now() / 1000);
      const row = this.db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expired >= ?').get(sid, now);
      if (!row) return callback(null, null);
      return callback(null, JSON.parse(row.sess));
    } catch (err) {
      return callback(err);
    }
  }

  set(sid, sess, callback) {
    try {
      const maxAge = sess?.cookie?.maxAge ? Math.floor(sess.cookie.maxAge / 1000) : this.ttl;
      const expired = Math.floor(Date.now() / 1000) + maxAge;
      this.db.prepare(`
        INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired
      `).run(sid, JSON.stringify(sess), expired);
      return callback && callback(null);
    } catch (err) {
      return callback && callback(err);
    }
  }

  destroy(sid, callback) {
    try {
      this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      return callback && callback(null);
    } catch (err) {
      return callback && callback(err);
    }
  }

  touch(sid, sess, callback) {
    return this.set(sid, sess, callback);
  }
}

module.exports = SQLiteSessionStore;
