const { Router } = require('express');
const db = require('../db');
const r = Router();

r.get('/', (req, res) => {
  const { student_id } = req.query;
  let sql = `SELECT p.*, s.name || ' ' || s.surname as student_name
    FROM payments p LEFT JOIN students s ON p.student_id = s.id WHERE 1=1`;
  const params = [];
  if (student_id) { sql += ' AND p.student_id = ?'; params.push(student_id); }
  sql += ' ORDER BY datetime(p.confirmed_at) DESC, p.id DESC LIMIT 300';
  res.json(db.prepare(sql).all(...params));
});

// Income totals, straight from the payments table, so a deleted payment
// drops out of them immediately.
r.get('/totals', (req, res) => {
  const q = (where) => db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS cnt FROM payments ${where}`).get();
  res.json({
    all_time: q(''),
    this_month: q("WHERE datetime(confirmed_at) >= datetime('now', 'start of month')"),
    last_month: q("WHERE datetime(confirmed_at) >= datetime('now', 'start of month', '-1 month') AND datetime(confirmed_at) < datetime('now', 'start of month')"),
  });
});

// Remove a payment entered by mistake (e.g. saved twice).
r.delete('/:id', (req, res) => {
  const result = db.deletePayment(Number(req.params.id));
  if (!result) return res.status(404).json({ error: 'Payment not found' });
  res.json({ ok: true, ...result });
});

r.get('/summary', (req, res) => {
  const paid = db.prepare("SELECT COUNT(*) as cnt FROM students WHERE payment_status = 'paid' AND active = 1").get();
  const due = db.prepare("SELECT COUNT(*) as cnt FROM students WHERE payment_status = 'due' AND active = 1").get();
  const overdue = db.prepare("SELECT COUNT(*) as cnt FROM students WHERE payment_status = 'overdue' AND active = 1").get();
  res.json({ paid: paid.cnt, due: due.cnt, overdue: overdue.cnt });
});

r.get('/reminders', (req, res) => {
  const rows = db.prepare(`SELECT pr.*, s.name || ' ' || s.surname as student_name
    FROM payment_reminders pr LEFT JOIN students s ON pr.student_id = s.id ORDER BY pr.sent_at DESC LIMIT 50`).all();
  res.json(rows);
});

module.exports = r;
