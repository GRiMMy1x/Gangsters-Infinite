const crypto = require('crypto');

function csrfMiddleware(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
    const token = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
    if (!token || token !== req.session.csrfToken) {
      req.session.flash = { type: 'error', message: 'Invalid or expired security token. Please try again.' };
      return res.redirect(req.get('Referrer') || '/');
    }
  }
  next();
}

module.exports = csrfMiddleware;
