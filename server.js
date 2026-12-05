require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');

const { db, initDatabase } = require('./src/db/database');
const SQLiteSessionStore = require('./src/db/sessionStore');
const csrfMiddleware = require('./src/middleware/csrf');
const { attachGlobals } = require('./src/middleware/auth');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  store: new SQLiteSessionStore(db),
  secret: process.env.SESSION_SECRET || 'gangsters-infinite-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
}));

app.use(csrfMiddleware);
app.use(attachGlobals);

app.use(require('./src/routes/auth'));
app.use(require('./src/routes/city'));
app.use(require('./src/routes/operations'));
app.use(require('./src/routes/gym'));
app.use(require('./src/routes/crimes'));
app.use(require('./src/routes/combat'));
app.use(require('./src/routes/marketplace'));
app.use(require('./src/routes/gambling'));
app.use(require('./src/routes/downtown'));
app.use(require('./src/routes/realty'));
app.use(require('./src/routes/townhall'));
app.use(require('./src/routes/account'));

app.use((req, res) => {
  res.status(404).send('<h1>404 — Wrong Alley</h1><p><a href="/">Back to Home Headquarters</a></p>');
});

app.use((err, req, res, next) => {
  console.error('Server error:', err);
  if (req.session) {
    req.session.flash = { type: 'error', message: err.message || 'Something went wrong.' };
    return res.redirect(req.get('Referrer') || '/');
  }
  res.status(500).send('<h1>Server Error</h1><p><a href="/">Back to Home</a></p>');
});

initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Gangsters Infinite running at http://localhost:${PORT}`);
      console.log('Logins: GRiMMy / grimmy123  OR  admin / admin123');
    });
  })
  .catch((err) => {
    console.error('Database startup error:', err);
    process.exit(1);
  });
