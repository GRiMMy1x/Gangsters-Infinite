const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireFree } = require('../middleware/auth');
const { randomInt, formatMoney } = require('../engine/formulas');
const { addEvent } = require('../engine/regen');

const router = express.Router();

router.get('/gambling/5050-cash', requireAuth, requireFree, (req, res) => {
  res.render('gambling_5050', { title: '50/50 Cash', mode: 'cash' });
});
router.get('/gambling/5050-points', requireAuth, requireFree, (req, res) => {
  res.render('gambling_5050', { title: '50/50 Points', mode: 'points' });
});

router.post('/gambling/5050', requireAuth, requireFree, (req, res) => {
  const mode = req.body.mode === 'points' ? 'points' : 'cash';
  const bet = parseInt(req.body.bet, 10);
  if (!Number.isInteger(bet) || bet < 1) {
    req.session.flash = { type: 'error', message: 'Enter a valid bet.' };
    return res.redirect(`/gambling/5050-${mode}`);
  }

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT cash, points FROM users WHERE id = ?').get(req.user.id);
    if (mode === 'cash' && u.cash < bet) throw new Error('Not enough cash on hand.');
    if (mode === 'points' && u.points < bet) throw new Error('Not enough Points.');

    const won = Math.random() < 0.5;
    const delta = won ? bet : -bet;
    if (mode === 'cash') {
      db.prepare(`UPDATE users SET cash = cash + ?, ${won ? 'fifty_cash_won' : 'fifty_cash_lost'} = ${won ? 'fifty_cash_won' : 'fifty_cash_lost'} + 1 WHERE id = ?`).run(delta, req.user.id);
      return { won, msg: won ? `WIN! You doubled your bet and won ${formatMoney(bet)}!` : `LOST! You lost ${formatMoney(bet)}.` };
    } else {
      db.prepare(`UPDATE users SET points = points + ?, ${won ? 'fifty_pts_won' : 'fifty_pts_lost'} = ${won ? 'fifty_pts_won' : 'fifty_pts_lost'} + 1 WHERE id = ?`).run(delta, req.user.id);
      return { won, msg: won ? `WIN! You doubled your wager and won +${bet} Points!` : `LOST! You lost ${bet} Points.` };
    }
  });

  try {
    const r = tx();
    req.session.flash = { type: r.won ? 'success' : 'error', message: r.msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect(`/gambling/5050-${mode}`);
});

router.get('/gambling/cash-lottery', requireAuth, requireFree, (req, res) => {
  const entries = db.prepare(`
    SELECT lt.*, u.username FROM lottery_tickets lt JOIN users u ON u.id = lt.user_id
    WHERE lt.pool_type = 'cash'
  `).all();
  const totalTickets = entries.reduce((a, b) => a + b.tickets, 0);
  res.render('gambling_lottery', { title: 'Cash Lottery', mode: 'cash', entries, totalTickets, ticketPrice: 1000 });
});

router.get('/gambling/point-lottery', requireAuth, requireFree, (req, res) => {
  const entries = db.prepare(`
    SELECT lt.*, u.username FROM lottery_tickets lt JOIN users u ON u.id = lt.user_id
    WHERE lt.pool_type = 'points'
  `).all();
  const totalTickets = entries.reduce((a, b) => a + b.tickets, 0);
  res.render('gambling_lottery', { title: 'Point Lottery', mode: 'points', entries, totalTickets, ticketPrice: 2 });
});

router.post('/gambling/lottery/buy', requireAuth, requireFree, (req, res) => {
  const mode = req.body.mode === 'points' ? 'points' : 'cash';
  const qty = Math.max(1, Math.min(100, parseInt(req.body.tickets, 10) || 1));
  const unitCost = mode === 'cash' ? 1000 : 2;

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT cash, points FROM users WHERE id = ?').get(req.user.id);
    const totalCost = qty * unitCost;
    if (mode === 'cash') {
      if (u.cash < totalCost) throw new Error(`Requires ${formatMoney(totalCost)}.`);
      db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(totalCost, req.user.id);
    } else {
      if (u.points < totalCost) throw new Error(`Requires ${totalCost} Points.`);
      db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(totalCost, req.user.id);
    }

    const existing = db.prepare('SELECT id FROM lottery_tickets WHERE pool_type = ? AND user_id = ?').get(mode, req.user.id);
    if (existing) db.prepare('UPDATE lottery_tickets SET tickets = tickets + ? WHERE id = ?').run(qty, existing.id);
    else db.prepare('INSERT INTO lottery_tickets (pool_type, user_id, tickets) VALUES (?, ?, ?)').run(mode, req.user.id, qty);

    const pool = db.prepare('SELECT * FROM lottery_tickets WHERE pool_type = ?').all(mode);
    const totalTix = pool.reduce((a, b) => a + b.tickets, 0);
    if (totalTix >= 15) {
      let roll = randomInt(1, totalTix);
      let winnerId = pool[0].user_id;
      for (const p of pool) {
        roll -= p.tickets;
        if (roll <= 0) {
          winnerId = p.user_id;
          break;
        }
      }
      const jackpot = totalTix * unitCost;
      if (mode === 'cash') db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(jackpot, winnerId);
      else db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(jackpot, winnerId);

      db.prepare('DELETE FROM lottery_tickets WHERE pool_type = ?').run(mode);
      const winUser = db.prepare('SELECT username FROM users WHERE id = ?').get(winnerId);
      addEvent(winnerId, `LOTTERY JACKPOT! You won the ${mode === 'cash' ? formatMoney(jackpot) : jackpot + ' Points'} ${mode.toUpperCase()} Lottery!`);
      return `Bought ${qty} tickets — POOL REACHED 15! ${winUser.username} won the ${mode === 'cash' ? formatMoney(jackpot) : jackpot + ' Points'} jackpot!`;
    }
    return `Purchased ${qty} Lottery ticket${qty === 1 ? '' : 's'}! (${totalTix}/15 tickets until draw)`;
  });

  try {
    const msg = tx();
    req.session.flash = { type: 'success', message: msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect(`/gambling/${mode === 'cash' ? 'cash-lottery' : 'point-lottery'}`);
});

router.get('/gambling/slots', requireAuth, requireFree, (req, res) => {
  const dayKey = new Date().toISOString().slice(0, 10);
  const spinsUsed = req.user.slots_day_key === dayKey ? req.user.slots_spins_today : 0;
  res.render('gambling_slots', { title: 'Slot Machine', spinsUsed, maxSpins: 200, reels: req.session.lastSlots || ['7', '7', '7'] });
});

router.post('/gambling/slots/spin', requireAuth, requireFree, (req, res) => {
  const bet = Math.max(100, parseInt(req.body.bet, 10) || 500);
  const dayKey = new Date().toISOString().slice(0, 10);

  const tx = db.transaction(() => {
    const u = db.prepare('SELECT cash, slots_spins_today, slots_day_key FROM users WHERE id = ?').get(req.user.id);
    const used = u.slots_day_key === dayKey ? u.slots_spins_today : 0;
    if (used >= 200) throw new Error('You reached the 200 daily Slot Machine pull limit!');
    if (u.cash < bet) throw new Error(`Not enough cash for a ${formatMoney(bet)} spin.`);

    const symbols = ['🍒', '🍋', '🔔', '💎', '7️⃣', '💀'];
    const r = [symbols[randomInt(0, 5)], symbols[randomInt(0, 5)], symbols[randomInt(0, 5)]];
    req.session.lastSlots = r;

    let mult = 0;
    if (r[0] === r[1] && r[1] === r[2]) {
      mult = r[0] === '7️⃣' ? 12 : r[0] === '💎' ? 8 : 5;
    } else if (r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) {
      mult = 2;
    }

    const payout = bet * mult;
    const net = payout - bet;
    db.prepare('UPDATE users SET cash = cash + ?, slots_spins_today = ?, slots_day_key = ? WHERE id = ?')
      .run(net, used + 1, dayKey, req.user.id);

    return {
      won: mult > 0,
      msg: mult > 0
        ? `[ ${r.join(' | ')} ] — WINNER (${mult}x)! Won ${formatMoney(payout)}!`
        : `[ ${r.join(' | ')} ] — No match. Lost ${formatMoney(bet)}.`,
    };
  });

  try {
    const resObj = tx();
    req.session.flash = { type: resObj.won ? 'success' : 'error', message: resObj.msg };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.message };
  }
  res.redirect('/gambling/slots');
});

router.get('/gambling/blackjack', requireAuth, requireFree, (req, res) => {
  res.render('gambling_blackjack', { title: 'BlackJack', game: req.session.bjGame || null });
});

function drawCard() {
  const vals = [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10, 11];
  return vals[randomInt(0, vals.length - 1)];
}
function handTotal(cards) {
  let sum = cards.reduce((a, b) => a + b, 0);
  let aces = cards.filter((c) => c === 11).length;
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  return sum;
}

router.post('/gambling/blackjack/deal', requireAuth, requireFree, (req, res) => {
  const bet = Math.max(100, parseInt(req.body.bet, 10) || 1000);
  if (req.user.cash < bet) {
    req.session.flash = { type: 'error', message: 'Not enough cash to bet.' };
    return res.redirect('/gambling/blackjack');
  }
  db.prepare('UPDATE users SET cash = cash - ? WHERE id = ?').run(bet, req.user.id);
  req.session.bjGame = { bet, player: [drawCard(), drawCard()], dealer: [drawCard(), drawCard()] };
  res.redirect('/gambling/blackjack');
});

router.post('/gambling/blackjack/hit', requireAuth, requireFree, (req, res) => {
  const g = req.session.bjGame;
  if (!g) return res.redirect('/gambling/blackjack');
  g.player.push(drawCard());
  if (handTotal(g.player) > 21) {
    req.session.flash = { type: 'error', message: `BUST (${handTotal(g.player)})! Dealer wins ${formatMoney(g.bet)}.` };
    req.session.bjGame = null;
  }
  res.redirect('/gambling/blackjack');
});

router.post('/gambling/blackjack/stand', requireAuth, requireFree, (req, res) => {
  const g = req.session.bjGame;
  if (!g) return res.redirect('/gambling/blackjack');
  while (handTotal(g.dealer) < 17) {
    g.dealer.push(drawCard());
  }
  const pTot = handTotal(g.player);
  const dTot = handTotal(g.dealer);
  req.session.bjGame = null;

  if (dTot > 21 || pTot > dTot) {
    const payout = g.bet * 2;
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(payout, req.user.id);
    req.session.flash = { type: 'success', message: `You (${pTot}) beat Dealer (${dTot})! Won ${formatMoney(payout)}!` };
  } else if (pTot === dTot) {
    db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(g.bet, req.user.id);
    req.session.flash = { type: 'info', message: `Push (${pTot} vs ${dTot}). Your ${formatMoney(g.bet)} bet was returned.` };
  } else {
    req.session.flash = { type: 'error', message: `Dealer (${dTot}) beats You (${pTot}). Lost ${formatMoney(g.bet)}.` };
  }
  res.redirect('/gambling/blackjack');
});

router.get('/gambling/craps', requireAuth, requireFree, (req, res) => {
  res.render('gambling_craps', { title: 'Street Craps' });
});

router.post('/gambling/craps/roll', requireAuth, requireFree, (req, res) => {
  const bet = Math.max(100, parseInt(req.body.bet, 10) || 1000);
  const pick = req.body.pick === 'dont' ? 'dont' : 'pass';
  if (req.user.cash < bet) {
    req.session.flash = { type: 'error', message: 'Not enough cash.' };
    return res.redirect('/gambling/craps');
  }
  const d1 = randomInt(1, 6);
  const d2 = randomInt(1, 6);
  const sum = d1 + d2;
  const passWin = [7, 11].includes(sum) || (sum >= 4 && sum <= 10 && sum !== 7 && Math.random() < 0.48);
  const won = pick === 'pass' ? passWin : !passWin;

  db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(won ? bet : -bet, req.user.id);
  req.session.flash = {
    type: won ? 'success' : 'error',
    message: `Rolled [${d1} + ${d2} = ${sum}] — ${won ? 'YOU WON ' + formatMoney(bet) : 'YOU LOST ' + formatMoney(bet)}!`,
  };
  res.redirect('/gambling/craps');
});

module.exports = router;
