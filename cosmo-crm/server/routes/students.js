const { Router } = require('express');
const db = require('../db');
const r = Router();

r.get('/', (req, res) => {
  const { level, group_id, coach_id, payment_status, active } = req.query;
  let sql = `SELECT s.*, g.name as group_name, g.current_lesson_number as group_current_lesson, c.name as coach_name,
      (SELECT GROUP_CONCAT(eg.name, ', ') FROM student_groups sg JOIN groups eg ON eg.id = sg.group_id WHERE sg.student_id = s.id) AS extra_group_names,
      (SELECT GROUP_CONCAT(sg.group_id) FROM student_groups sg WHERE sg.student_id = s.id) AS extra_group_ids
    FROM students s
    LEFT JOIN groups g ON s.group_id = g.id
    LEFT JOIN coaches c ON s.coach_id = c.id WHERE 1=1`;
  const params = [];

  if (level) { sql += ' AND s.level = ?'; params.push(level); }
  if (group_id) { sql += ` AND ${db.IN_GROUP}`; params.push(group_id, group_id); }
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

// Current students who paid 3+ lessons late for 3+ months in a row.
// Registered before '/:id' for the same reason as '/former'.
r.get('/repeat-late', (req, res) => res.json(db.repeatLatePayers()));

// Students added in the last `days` days (90 by default), current and former,
// with what they have paid and attended so far.
r.get('/recent', (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 90, 1), 730);
  res.json(db.prepare(`
    SELECT s.*, g.name AS group_name, lg.name AS last_group_name,
      (SELECT COUNT(*) FROM payments p WHERE p.student_id = s.id) AS payment_count,
      (SELECT COALESCE(SUM(amount), 0) FROM payments p WHERE p.student_id = s.id) AS total_paid,
      (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id AND l.absent = 0) AS attended,
      (SELECT COUNT(*) FROM lessons l WHERE l.student_id = s.id AND l.absent = 1) AS absent_count
    FROM students s
    LEFT JOIN groups g ON g.id = s.group_id
    LEFT JOIN groups lg ON lg.id = s.last_group_id
    WHERE datetime(s.created_at) >= datetime('now', ?)
    ORDER BY datetime(s.created_at) DESC, s.id DESC`).all(`-${days} days`));
});

r.get('/:id', (req, res) => {
  const row = db.prepare(`SELECT s.*, g.name as group_name, c.name as coach_name
    FROM students s
    LEFT JOIN groups g ON s.group_id = g.id
    LEFT JOIN coaches c ON s.coach_id = c.id
    WHERE s.id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  row.extra_group_ids = db.extraGroupIds(row.id);
  row.cycle = db.cycleFor(row);
  res.json(row);
});

// Lessons per payment cycle: a positive whole number, or null for the default.
function parseCycle(value) {
  const n = parseInt(value, 10);
  return n > 0 && n <= 100 ? n : null;
}

// Normalizes a fide_rating input into a number or null. Empty string/undefined/null => null.
function parseFideRating(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

r.post('/', (req, res) => {
  const { name, surname, whatsapp_number, parent_whatsapp, level, fide_rating, coach_id, group_id, notes,
    birth_date, sector, chess_platform, chess_username, monthly_fee, chess_category, lessons_per_cycle, extra_group_ids } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required' });
  const fee = monthly_fee === '' || monthly_fee == null ? null : Number(monthly_fee);
  // The first month is paid on enrolment; without a fee that payment cannot
  // be recorded, which is how students ended up with no initial payment.
  if (fee == null || !Number.isFinite(fee) || fee < 0) return res.status(400).json({ error: 'Monthly fee is required' });
  const result = db.prepare(`INSERT INTO students (name, surname, whatsapp_number, parent_whatsapp, level, fide_rating, coach_id, group_id, notes, birth_date, sector, chess_platform, chess_username, monthly_fee, chess_category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(name, surname || '', whatsapp_number || null, parent_whatsapp || null, level || 'beginner', parseFideRating(fide_rating), coach_id || null, group_id || null, notes || '',
    birth_date || null, sector || null, chess_platform || null, chess_username || null, fee, chess_category || null);
  const perCycle = parseCycle(lessons_per_cycle);
  if (perCycle) db.prepare('UPDATE students SET lessons_per_cycle = ? WHERE id = ?').run(perCycle, result.lastInsertRowid);
  if (Array.isArray(extra_group_ids)) db.setExtraGroups(result.lastInsertRowid, extra_group_ids);
  db.recordInitialPayment(result.lastInsertRowid, fee);
  if (chess_platform && chess_username) {
    require('../services/chessRatings').updateRatingsFor('students', result.lastInsertRowid, chess_platform, chess_username).catch(() => {});
  }
  res.status(201).json({ id: result.lastInsertRowid });
});

// Record the enrolment payment for a student who has none (added before it
// was recorded automatically, or without a fee). It is dated when they joined,
// so it does not change which lessons count toward the next payment.
r.post('/:id/initial-payment', (req, res) => {
  const s = db.prepare('SELECT id, created_at, monthly_fee FROM students WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  if (db.prepare('SELECT 1 FROM payments WHERE student_id = ?').get(s.id)) return res.status(409).json({ error: 'This student already has a payment recorded' });
  const amount = Number(req.body.amount ?? s.monthly_fee);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Enter the amount paid' });
  db.transaction(() => {
    if (s.monthly_fee == null) db.prepare("UPDATE students SET monthly_fee = ?, updated_at = datetime('now') WHERE id = ?").run(amount, s.id);
    db.recordInitialPayment(s.id, amount, s.created_at);
    db.recomputeLessonsSincePayment(s.id);
  })();
  res.json({ ok: true });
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
  if (has('lessons_per_cycle')) add('lessons_per_cycle', parseCycle(body.lessons_per_cycle));
  if (has('active')) {
    add('active', body.active ? 1 : 0);
    // Keep the archive's stop date right whichever way a student is switched.
    if (body.active) add('deactivated_at', null);
    else sets.push("deactivated_at = COALESCE(deactivated_at, datetime('now'))");
  }

  if (Array.isArray(body.extra_group_ids)) {
    if (!db.prepare('SELECT 1 FROM students WHERE id = ?').get(req.params.id)) return res.status(404).json({ error: 'Not found' });
    // Applied after the main group changes below, so it is never listed twice.
    var extraGroups = body.extra_group_ids;
  }
  if (!sets.length) {
    if (extraGroups) db.setExtraGroups(Number(req.params.id), extraGroups);
    return res.json({ ok: true, updated: extraGroups ? 1 : 0 });
  }

  const before = db.prepare('SELECT chess_platform, chess_username FROM students WHERE id = ?').get(req.params.id);
  if (!before) return res.status(404).json({ error: 'Not found' });

  sets.push("updated_at = datetime('now')");
  params.push(req.params.id);
  const info = db.prepare(`UPDATE students SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  if (extraGroups) db.setExtraGroups(Number(req.params.id), extraGroups);
  // A changed cycle (e.g. once a week = 4 lessons) can change paid/due.
  if (has('lessons_per_cycle')) db.syncPaymentStatus(Number(req.params.id));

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
  db.prepare('DELETE FROM student_groups WHERE student_id = ?').run(req.params.id);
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
  const total = db.confirmPayment(req.params.id, req.body.amount, req.body.notes);
  if (total === null) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true });
});

module.exports = r;
