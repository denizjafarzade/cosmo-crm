const { Router } = require('express');
const db = require('../db');
const r = Router();

r.get('/', (req, res) => {
  const { level, group_id, coach_id, payment_status, active } = req.query;
  let sql = `SELECT s.*, g.name as group_name, g.current_lesson_number as group_current_lesson, c.name as coach_name
    FROM students s
    LEFT JOIN groups g ON s.group_id = g.id
    LEFT JOIN coaches c ON s.coach_id = c.id WHERE 1=1`;
  const params = [];

  if (level) { sql += ' AND s.level = ?'; params.push(level); }
  if (group_id) { sql += ' AND s.group_id = ?'; params.push(group_id); }
  if (coach_id) { sql += ' AND s.coach_id = ?'; params.push(coach_id); }
  if (payment_status) { sql += ' AND s.payment_status = ?'; params.push(payment_status); }
  if (active !== undefined) { sql += ' AND s.active = ?'; params.push(active === 'true' ? 1 : 0); }
  else { sql += ' AND s.active = 1'; }

  sql += ' ORDER BY s.name, s.surname';
  res.json(db.prepare(sql).all(...params));
});

// Former students with their totals in one query, for the archive list.
// Registered before '/:id' so "former" is not read as a student id.
r.get('/former', (req, res) => {
  const q = String(req.query.q || '').trim();
  const params = [];
  let where = 's.active = 0';
  if (q) { where += ' AND (s.name LIKE ? OR s.surname LIKE ? OR s.whatsapp_number LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const rows = db.prepare(`
    SELECT s.id, s.name, s.surname, s.whatsapp_number, s.parent_whatsapp, s.level,
           s.created_at, s.deactivated_at, lg.name AS last_group_name,
           (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id AND l.absent = 0) AS attended,
           (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id AND l.absent = 1) AS absent,
           (SELECT MIN(occurred_at) FROM lessons l WHERE l.student_id = s.id) AS first_lesson,
           (SELECT MAX(occurred_at) FROM lessons l WHERE l.student_id = s.id) AS last_lesson,
           (SELECT COALESCE(SUM(amount), 0) FROM payments p WHERE p.student_id = s.id) AS total_paid
    FROM students s
    LEFT JOIN groups lg ON lg.id = s.last_group_id
    WHERE ${where}
    ORDER BY COALESCE(s.deactivated_at, last_lesson, s.updated_at) DESC`).all(...params);
  res.json(rows);
});

// Current students who owe at least LONG_OVERDUE_MONTHS whole months in a row.
// A "month" is one payment cycle: a payment clears exactly one cycle and the
// rest rolls over, so whole unpaid cycles are always consecutive.
// Registered before '/:id' for the same reason as '/former'.
const LONG_OVERDUE_MONTHS = 3;
r.get('/long-overdue', (req, res) => {
  const cycle = parseInt(db.getSetting('payment_cycle_lessons'), 10) || 8;
  const rows = db.prepare(`
    SELECT s.*, g.name AS group_name,
           CAST(s.lessons_since_payment / ? AS INTEGER) AS unpaid_months,
           (SELECT MAX(confirmed_at) FROM payments p WHERE p.student_id = s.id) AS last_payment_at
    FROM students s
    LEFT JOIN groups g ON g.id = s.group_id
    WHERE s.active = 1 AND s.lessons_since_payment >= ?
    ORDER BY s.lessons_since_payment DESC, s.name, s.surname`).all(cycle, cycle * LONG_OVERDUE_MONTHS);
  res.json(rows);
});

r.get('/:id', (req, res) => {
  const row = db.prepare(`SELECT s.*, g.name as group_name, c.name as coach_name
    FROM students s
    LEFT JOIN groups g ON s.group_id = g.id
    LEFT JOIN coaches c ON s.coach_id = c.id
    WHERE s.id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(row);
});

// Normalizes a fide_rating input into a number or null. Empty string/undefined/null => null.
function parseFideRating(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

r.post('/', (req, res) => {
  const { name, surname, whatsapp_number, parent_whatsapp, level, fide_rating, coach_id, group_id, notes,
    birth_date, sector, chess_platform, chess_username, monthly_fee, chess_category } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required' });
  const fee = monthly_fee === '' || monthly_fee == null ? null : Number(monthly_fee);
  const result = db.prepare(`INSERT INTO students (name, surname, whatsapp_number, parent_whatsapp, level, fide_rating, coach_id, group_id, notes, birth_date, sector, chess_platform, chess_username, monthly_fee, chess_category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(name, surname || '', whatsapp_number || null, parent_whatsapp || null, level || 'beginner', parseFideRating(fide_rating), coach_id || null, group_id || null, notes || '',
    birth_date || null, sector || null, chess_platform || null, chess_username || null, fee, chess_category || null);
  db.recordInitialPayment(result.lastInsertRowid, fee);
  if (chess_platform && chess_username) {
    require('../services/chessRatings').updateRatingsFor('students', result.lastInsertRowid, chess_platform, chess_username).catch(() => {});
  }
  res.status(201).json({ id: result.lastInsertRowid });
});

// Re-fetch a student's online ratings on demand.
r.post('/:id/refresh-ratings', async (req, res) => {
  const s = db.prepare('SELECT chess_platform, chess_username FROM students WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  if (!s.chess_username) return res.status(400).json({ error: 'No chess account linked for this student' });
  const r2 = await require('../services/chessRatings').updateRatingsFor('students', req.params.id, s.chess_platform, s.chess_username);
  if (!r2) return res.status(404).json({ error: `Account "${s.chess_username}" not found on ${s.chess_platform}` });
  res.json({ ok: true, ...r2 });
});

// Adopt a registration's details (including fetched ratings) onto a student.
r.get('/:id/ratings', (req, res) => {
  const s = db.prepare('SELECT chess_platform, chess_username, blitz_rating, rapid_rating, blitz_games, rapid_games, ratings_updated_at FROM students WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  res.json(s);
});

// Only the fields actually present in the body are updated. This matters
// because COALESCE cannot distinguish "not sent" from "set to null" — which
// previously made it impossible to clear group_id (i.e. remove a student from a
// group) or coach_id.
const NULLABLE_TEXT = ['whatsapp_number', 'parent_whatsapp', 'notes', 'birth_date', 'sector', 'chess_platform', 'chess_username', 'chess_category'];
const PLAIN_TEXT = ['name', 'surname', 'level'];
const NULLABLE_IDS = ['coach_id', 'group_id'];

r.put('/:id', (req, res) => {
  const body = req.body || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const sets = [];
  const params = [];
  const add = (col, val) => { sets.push(`${col} = ?`); params.push(val); };

  for (const k of PLAIN_TEXT) if (has(k) && body[k] != null) add(k, body[k]);
  for (const k of NULLABLE_TEXT) if (has(k)) add(k, body[k] === '' || body[k] == null ? null : body[k]);
  // An empty string or null here means "unassign".
  for (const k of NULLABLE_IDS) if (has(k)) add(k, body[k] === '' || body[k] == null ? null : Number(body[k]));
  if (has('fide_rating')) add('fide_rating', parseFideRating(body.fide_rating));
  if (has('monthly_fee')) add('monthly_fee', body.monthly_fee === '' || body.monthly_fee == null ? null : Number(body.monthly_fee));
  if (has('active')) add('active', body.active ? 1 : 0);

  if (!sets.length) return res.json({ ok: true, updated: 0 });

  const before = db.prepare('SELECT chess_platform, chess_username FROM students WHERE id = ?').get(req.params.id);
  if (!before) return res.status(404).json({ error: 'Not found' });

  sets.push("updated_at = datetime('now')");
  params.push(req.params.id);
  const info = db.prepare(`UPDATE students SET ${sets.join(', ')} WHERE id = ?`).run(...params);

  // Re-fetch ratings when the linked account changed.
  const newUser = has('chess_username') ? body.chess_username : before.chess_username;
  const newPlatform = has('chess_platform') ? body.chess_platform : before.chess_platform;
  if (newUser && (newUser !== before.chess_username || newPlatform !== before.chess_platform)) {
    require('../services/chessRatings').updateRatingsFor('students', req.params.id, newPlatform, newUser).catch(() => {});
  }
  res.json({ ok: true, updated: info.changes });
});

// Soft-delete: keeps the student's record (name, contact, payment/lesson
// history) but detaches them from any group and pause state, so they never
// factor into future lessons, payments, or reminders again.
r.delete('/:id', (req, res) => {
  // Remember which group they left and when, so the archive can still answer
  // "who did they study with, and until when" after group_id is cleared.
  db.prepare(`UPDATE students SET active = 0,
    last_group_id = COALESCE(group_id, last_group_id),
    deactivated_at = datetime('now'),
    group_id = NULL, coach_id = NULL,
    suspended_until_lesson = NULL, updated_at = datetime('now') WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// Bring a former student back: they return unassigned, so the coach picks the
// group explicitly rather than silently landing in whichever one they left.
r.post('/:id/reactivate', (req, res) => {
  const s = db.prepare('SELECT id, active FROM students WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Student not found' });
  if (s.active) return res.status(409).json({ error: 'Student is already active' });
  db.prepare(`UPDATE students SET active = 1, deactivated_at = NULL,
    updated_at = datetime('now') WHERE id = ?`).run(req.params.id);
  res.json({ ok: true, id: s.id });
});

// Everything on record for one student, active or former: the period they
// were taught, attendance, payments and which group they were in.
r.get('/:id/history', (req, res) => {
  const s = db.prepare(`SELECT s.*, g.name AS group_name, lg.name AS last_group_name, c.name AS coach_name
    FROM students s
    LEFT JOIN groups g ON g.id = s.group_id
    LEFT JOIN groups lg ON lg.id = s.last_group_id
    LEFT JOIN coaches c ON c.id = s.coach_id
    WHERE s.id = ?`).get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Student not found' });

  const lessons = db.prepare(`SELECT l.id, l.occurred_at, l.lesson_number, l.slot_time,
      l.absent, l.is_excused, l.counts_toward_payment, g.name AS group_name
    FROM lessons l LEFT JOIN groups g ON g.id = l.group_id
    WHERE l.student_id = ? ORDER BY l.occurred_at DESC`).all(req.params.id);

  const payments = db.prepare(
    'SELECT id, amount, lessons_covered, confirmed_at, notes FROM payments WHERE student_id = ? ORDER BY confirmed_at DESC'
  ).all(req.params.id);

  const span = db.prepare(`SELECT MIN(occurred_at) AS first_lesson, MAX(occurred_at) AS last_lesson
    FROM lessons WHERE student_id = ?`).get(req.params.id);

  res.json({
    student: s,
    summary: {
      attended: lessons.filter(l => !l.absent).length,
      absent_excused: lessons.filter(l => l.absent && l.is_excused).length,
      absent_unexcused: lessons.filter(l => l.absent && !l.is_excused).length,
      total_paid: payments.reduce((sum, p) => sum + (p.amount || 0), 0),
      payment_count: payments.length,
      first_lesson: span.first_lesson,
      last_lesson: span.last_lesson,
      joined_at: s.created_at,
      left_at: s.deactivated_at,
    },
    lessons,
    payments,
  });
});

// Mark excused absence
r.post('/:id/excuse', (req, res) => {
  const { lesson_id } = req.body;
  const studentId = req.params.id;
  const limitStr = db.prepare("SELECT value FROM settings WHERE key = 'excused_absence_limit_per_month'").get();
  const limit = parseInt(limitStr?.value || '1', 10);

  // Count excused absences this month for this student
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const count = db.prepare(`SELECT COUNT(*) as cnt FROM lessons WHERE student_id = ? AND is_excused = 1 AND counts_toward_payment = 0 AND occurred_at >= ?`)
    .get(studentId, monthStart.toISOString());

  if (count.cnt >= limit) {
    return res.json({ ok: true, warning: 'Monthly excuse limit reached. This absence counts toward payment.' });
  }

  if (lesson_id) {
    db.prepare('UPDATE lessons SET is_excused = 1, counts_toward_payment = 0, absent = 1 WHERE id = ? AND student_id = ?').run(lesson_id, studentId);
    db.recomputeLessonsSincePayment(studentId);
  }

  res.json({ ok: true });
});

// Manually nudge a student's lesson count. Stored as an adjustment on top of
// the counted lessons so a later recompute keeps it.
r.post('/:id/adjust-lessons', (req, res) => {
  const delta = Number(req.body.delta);
  if (!Number.isFinite(delta) || delta === 0) return res.status(400).json({ error: 'delta must be a non-zero number' });
  const s = db.prepare('SELECT lessons_since_payment, COALESCE(lessons_adjustment, 0) AS adj FROM students WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  // Never let the visible count go below zero.
  const applied = s.lessons_since_payment + delta < 0 ? -s.lessons_since_payment : delta;
  db.prepare("UPDATE students SET lessons_adjustment = ?, updated_at = datetime('now') WHERE id = ?")
    .run(s.adj + applied, req.params.id);
  const total = db.recomputeLessonsSincePayment(req.params.id);
  res.json({ ok: true, lessons_since_payment: total });
});

// Record (or clear) a reason for a late payment. A reason stops the student
// being escalated to red and suppresses the automatic warning message.
r.post('/:id/payment-reason', (req, res) => {
  const { reason } = req.body;
  const text = (reason || '').trim();
  db.prepare("UPDATE students SET payment_excuse_reason = ?, updated_at = datetime('now') WHERE id = ?")
    .run(text || null, req.params.id);
  res.json({ ok: true, payment_excuse_reason: text || null });
});

// Confirm payment
r.post('/:id/pay', (req, res) => {
  const { amount, notes } = req.body;
  const studentId = req.params.id;
  const student = db.prepare('SELECT lessons_since_payment FROM students WHERE id = ?').get(studentId);
  if (!student) return res.status(404).json({ error: 'Not found' });

  const cycle = parseInt(db.prepare("SELECT value FROM settings WHERE key = 'payment_cycle_lessons'").get()?.value || '8', 10);
  const total = student.lessons_since_payment;
  const lessonsCovered = Math.min(total, cycle);
  // A payment covers exactly one cycle. Anything beyond that (a late
  // payment, or lessons already attended into the new month) rolls into
  // the next cycle as a manual adjustment rather than being wiped for
  // free — this works whether the extra lessons came from real attendance
  // rows or from the manual +/- adjustment, since it's computed from the
  // total either way instead of trying to locate a specific lesson row.
  const remainder = Math.max(0, total - cycle);
  const confirmedAt = new Date().toISOString();

  db.transaction(() => {
    db.prepare(`INSERT INTO payments (student_id, amount, lessons_covered, confirmed_at, notes) VALUES (?, ?, ?, ?, ?)`)
      .run(studentId, amount || 0, lessonsCovered, confirmedAt, notes || '');
    db.prepare(`UPDATE students SET lessons_adjustment = ?, payment_status = 'paid', payment_excuse_reason = NULL, overdue_warned_at_lessons = NULL, updated_at = datetime('now') WHERE id = ?`)
      .run(remainder, studentId);
    db.recomputeLessonsSincePayment(studentId);
  })();
  // Clear pending reminders
  db.prepare('DELETE FROM payment_reminders WHERE student_id = ?').run(studentId);

  res.json({ ok: true });
});

module.exports = r;
