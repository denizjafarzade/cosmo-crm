const { Router } = require('express');
const db = require('../db');
const r = Router();

r.get('/', (req, res) => {
  const groups = db.prepare(`SELECT g.*, c.name as coach_name,
    (SELECT COUNT(*) FROM students s WHERE s.group_id = g.id AND s.active = 1) as student_count
    FROM groups g LEFT JOIN coaches c ON g.coach_id = c.id ORDER BY g.name`).all();
  // Attach each group's weekly slots so the enrolment dialog can match them
  // against an applicant's preferred times.
  const slots = db.prepare('SELECT group_id, day_of_week, time FROM group_schedules ORDER BY day_of_week, time').all();
  const byGroup = new Map();
  for (const s of slots) {
    if (!byGroup.has(s.group_id)) byGroup.set(s.group_id, []);
    byGroup.get(s.group_id).push({ day_of_week: s.day_of_week, time: s.time });
  }
  for (const g of groups) g.schedules = byGroup.get(g.id) || [];
  res.json(groups);
});

r.get('/:id', (req, res) => {
  const group = db.prepare(`SELECT g.*, c.name as coach_name FROM groups g LEFT JOIN coaches c ON g.coach_id = c.id WHERE g.id = ?`).get(req.params.id);
  if (!group) return res.status(404).json({ error: 'Not found' });
  group.students = db.prepare(`
    SELECT s.*,
      l.absent AS current_lesson_absent,
      l.is_excused AS current_lesson_excused
    FROM students s
    LEFT JOIN lessons l ON l.student_id = s.id AND l.group_id = s.group_id AND l.lesson_number = ?
    WHERE s.group_id = ? AND s.active = 1 ORDER BY s.name
  `).all(group.current_lesson_number, req.params.id);
  group.schedules = db.prepare('SELECT * FROM group_schedules WHERE group_id = ? ORDER BY day_of_week, time').all(req.params.id);
  // This group's own homework queue (each group has its own, numbered from 1).
  const ownHw = db.prepare('SELECT * FROM homeworks WHERE group_id = ? ORDER BY homework_number').all(req.params.id);
  const sends = db.prepare('SELECT homework_id, sent_at FROM homework_sends WHERE group_id = ?').all(req.params.id);
  const sentMap = {};
  for (const s of sends) sentMap[s.homework_id] = s.sent_at;
  const nextHwNum = group.current_lesson_number + 1;
  group.homeworks = ownHw.map(hw => ({
    ...hw,
    sent_to_group: !!sentMap[hw.id],
    sent_at: sentMap[hw.id] || null,
    is_next: hw.homework_number === nextHwNum,
    group_lesson: hw.homework_number,
  }));
  res.json(group);
});

r.post('/', (req, res) => {
  const { name, whatsapp_group_id, whatsapp_group_name, coach_id, auto_increment_lessons, reminder_minutes_before, reminder_target, lesson_duration_minutes } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required' });
  const result = db.prepare(`INSERT INTO groups (name, whatsapp_group_id, whatsapp_group_name, coach_id, auto_increment_lessons, reminder_minutes_before, reminder_target, lesson_duration_minutes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(name, whatsapp_group_id || '', whatsapp_group_name || '', coach_id || null, auto_increment_lessons ? 1 : 0, reminder_minutes_before || 60, reminder_target || 'group', parseInt(lesson_duration_minutes) || 60);
  res.status(201).json({ id: result.lastInsertRowid });
});

r.put('/:id', (req, res) => {
  const { name, whatsapp_group_id, whatsapp_group_name, coach_id, auto_increment_lessons, reminder_minutes_before, reminder_target, current_lesson_number, homework_enabled, lesson_duration_minutes } = req.body;
  db.prepare(`UPDATE groups SET
    name = COALESCE(?, name),
    whatsapp_group_id = COALESCE(?, whatsapp_group_id),
    whatsapp_group_name = COALESCE(?, whatsapp_group_name),
    coach_id = COALESCE(?, coach_id),
    auto_increment_lessons = COALESCE(?, auto_increment_lessons),
    reminder_minutes_before = COALESCE(?, reminder_minutes_before),
    reminder_target = COALESCE(?, reminder_target),
    current_lesson_number = COALESCE(?, current_lesson_number),
    homework_enabled = COALESCE(?, homework_enabled),
    lesson_duration_minutes = COALESCE(?, lesson_duration_minutes),
    updated_at = datetime('now')
    WHERE id = ?`).run(name, whatsapp_group_id, whatsapp_group_name, coach_id,
      auto_increment_lessons !== undefined ? (auto_increment_lessons ? 1 : 0) : null,
      reminder_minutes_before, reminder_target, current_lesson_number,
      homework_enabled !== undefined ? (homework_enabled ? 1 : 0) : null,
      lesson_duration_minutes !== undefined ? (parseInt(lesson_duration_minutes) || 60) : null,
      req.params.id);
  res.json({ ok: true });
});

r.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM groups WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Schedules
r.put('/:id/schedules', (req, res) => {
  const { schedules } = req.body; // [{day_of_week, time}]
  const groupId = req.params.id;
  db.transaction(() => {
    db.prepare('DELETE FROM group_schedules WHERE group_id = ?').run(groupId);
    const stmt = db.prepare('INSERT INTO group_schedules (group_id, day_of_week, time) VALUES (?, ?, ?)');
    for (const s of (schedules || [])) {
      stmt.run(groupId, s.day_of_week, s.time);
    }
  })();
  res.json({ ok: true });
});

// Mark lesson done (manual)
r.post('/:id/lesson-done', (req, res) => {
  const groupId = req.params.id;
  // absentIds: array of student IDs who were absent (everyone else is present)
  const absentIds = new Set((req.body.absentIds || []).map(Number));

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  if (!group) return res.status(404).json({ error: 'Not found' });

  const newLesson = group.current_lesson_number + 1;
  const now = new Date().toISOString();
  const students = db.prepare('SELECT * FROM students WHERE group_id = ? AND active = 1').all(groupId);

  db.transaction(() => {
    db.prepare('UPDATE groups SET current_lesson_number = ?, updated_at = datetime(\'now\') WHERE id = ?').run(newLesson, groupId);
    const stmtLesson = db.prepare('INSERT INTO lessons (group_id, student_id, lesson_number, occurred_at, is_excused, counts_toward_payment, absent) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const s of students) {
      const suspended = s.suspended_until_lesson != null && newLesson <= s.suspended_until_lesson;
      const absent = absentIds.has(s.id);
      const excused = absent || suspended;
      stmtLesson.run(groupId, s.id, newLesson, now, excused ? 1 : 0, excused ? 0 : 1, absent || suspended ? 1 : 0);
    }
    for (const s of students) db.recomputeLessonsSincePayment(s.id);
    const cycleLessons = parseInt(db.prepare("SELECT value FROM settings WHERE key = 'payment_cycle_lessons'").get()?.value || '8', 10);
    db.prepare(`UPDATE students SET payment_status = 'due' WHERE group_id = ? AND active = 1 AND payment_status = 'paid' AND lessons_since_payment >= ?`)
      .run(groupId, cycleLessons);
  })();

  const { sendHomeworkForLesson, checkPaymentForGroup } = require('../services/scheduler');
  sendHomeworkForLesson(groupId, newLesson);
  checkPaymentForGroup(groupId);

  res.json({ ok: true, lesson_number: newLesson });
});

// Idempotent daily attendance. Body: { absences: [{ student_id, excused }] }.
// - If today's lesson doesn't exist yet, create it once (everyone present).
// - Then reconcile: the students in `absences` are marked absent (excused = does
//   not count toward payment; unexcused = counts), everyone else present.
// - Re-submitting the same day updates absences WITHOUT incrementing again.
r.post('/:id/attendance', (req, res) => {
  const groupId = Number(req.params.id);
  const absences = Array.isArray(req.body.absences) ? req.body.absences : [];
  const absenceMap = new Map(absences.map(a => [Number(a.student_id), a.excused !== false]));
  const slotTime = req.body.slot_time || null; // e.g. "16:00" — identifies the slot

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  if (!group) return res.status(404).json({ error: 'Group not found' });

  const students = db.prepare('SELECT * FROM students WHERE group_id = ? AND active = 1').all(groupId);
  const cycle = parseInt(db.prepare("SELECT value FROM settings WHERE key = 'payment_cycle_lessons'").get()?.value || '8', 10);

  // A slot is its own lesson: match today's lesson for THIS slot_time only.
  const todayRow = slotTime
    ? db.prepare("SELECT MAX(lesson_number) AS ln, COUNT(*) AS c FROM lessons WHERE group_id = ? AND date(occurred_at) = date('now') AND slot_time = ?").get(groupId, slotTime)
    : db.prepare("SELECT MAX(lesson_number) AS ln, COUNT(*) AS c FROM lessons WHERE group_id = ? AND date(occurred_at) = date('now') AND slot_time IS NULL").get(groupId);
  const alreadyToday = todayRow && todayRow.c > 0;
  let lessonNumber;
  let created = false;

  const run = db.transaction(() => {
    if (alreadyToday) {
      lessonNumber = todayRow.ln;
    } else {
      lessonNumber = group.current_lesson_number + 1;
      created = true;
      db.prepare("UPDATE groups SET current_lesson_number = ?, updated_at = datetime('now') WHERE id = ?").run(lessonNumber, groupId);
      const insertLesson = db.prepare('INSERT INTO lessons (group_id, student_id, lesson_number, occurred_at, is_excused, counts_toward_payment, absent, slot_time) VALUES (?, ?, ?, ?, 0, 1, 0, ?)');
      const now = new Date().toISOString();
      for (const s of students) insertLesson.run(groupId, s.id, lessonNumber, now, slotTime);
    }

    // Reconcile each student's row for this lesson to the desired present/absent state.
    const getRow = db.prepare('SELECT * FROM lessons WHERE group_id = ? AND student_id = ? AND lesson_number = ?');
    const updRow = db.prepare('UPDATE lessons SET absent = ?, is_excused = ?, counts_toward_payment = ? WHERE id = ?');
    const insRow = db.prepare('INSERT INTO lessons (group_id, student_id, lesson_number, occurred_at, is_excused, counts_toward_payment, absent, slot_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

    for (const s of students) {
      // A paused student must never accrue lessons while suspended, whether or
      // not the teacher separately marks them absent for this slot.
      const suspended = s.suspended_until_lesson != null && lessonNumber <= s.suspended_until_lesson;
      const isAbsent = absenceMap.has(s.id) || suspended;
      const excused = suspended || (absenceMap.has(s.id) ? absenceMap.get(s.id) : false);
      const desiredAbsent = isAbsent ? 1 : 0;
      const desiredExcused = isAbsent && excused ? 1 : 0;
      // An absent student is never charged for the lesson — allowed or not. The
      // allowed/not-allowed distinction drives warnings, not the lesson count.
      const desiredCounts = isAbsent ? 0 : 1;
      const row = getRow.get(groupId, s.id, lessonNumber);
      if (!row) {
        insRow.run(groupId, s.id, lessonNumber, new Date().toISOString(), desiredExcused, desiredCounts, desiredAbsent, slotTime);
        continue;
      }
      if (row.absent !== desiredAbsent || row.is_excused !== desiredExcused || row.counts_toward_payment !== desiredCounts) {
        updRow.run(desiredAbsent, desiredExcused, desiredCounts, row.id);
      }
    }

    // Derive each counter from the lesson rows rather than incrementing, so
    // re-confirming or editing this lesson can never inflate the count.
    for (const s of students) db.recomputeLessonsSincePayment(s.id);

    db.prepare("UPDATE students SET payment_status = 'due' WHERE group_id = ? AND active = 1 AND payment_status = 'paid' AND lessons_since_payment >= ?").run(groupId, cycle);
  });
  run();

  if (created) {
    const { sendHomeworkForLesson, checkPaymentForGroup } = require('../services/scheduler');
    try { sendHomeworkForLesson(groupId, lessonNumber); } catch (e) {}
    try { checkPaymentForGroup(groupId); } catch (e) {}
  }

  res.json({ ok: true, lesson_number: lessonNumber, created });
});

// Record (or clear) a student's absence for a lesson.
// Body: { student_id, excused (bool), lesson_number? , present? }
// - present:true  → clear any absence, mark present (counts toward payment)
// - present:false → mark absent; excused=true means "allowed" (does not count)
r.post('/:id/record-absence', (req, res) => {
  const groupId = Number(req.params.id);
  const { student_id, excused = true, present = false } = req.body;
  const lessonNumber = req.body.lesson_number != null
    ? Number(req.body.lesson_number)
    : null;

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  if (!group) return res.status(404).json({ error: 'Group not found' });
  if (!student_id) return res.status(400).json({ error: 'student_id required' });

  const ln = lessonNumber != null ? lessonNumber : group.current_lesson_number;
  if (!ln || ln < 1) return res.status(400).json({ error: 'No lesson to record against yet' });

  const existing = db.prepare(
    'SELECT * FROM lessons WHERE group_id = ? AND student_id = ? AND lesson_number = ?'
  ).get(groupId, student_id, ln);

  // An absence never counts toward payment, allowed or not — the same rule
  // as the dashboard attendance and the timetable.
  const nowCounts = present ? 1 : 0;
  const nowAbsent = present ? 0 : 1;
  const nowExcused = present ? 0 : (excused ? 1 : 0);

  db.transaction(() => {
    if (existing) {
      db.prepare(
        'UPDATE lessons SET absent = ?, is_excused = ?, counts_toward_payment = ? WHERE id = ?'
      ).run(nowAbsent, nowExcused, nowCounts, existing.id);
    } else {
      db.prepare(
        `INSERT INTO lessons (group_id, student_id, lesson_number, occurred_at, is_excused, counts_toward_payment, absent)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(groupId, student_id, ln, new Date().toISOString(), nowExcused, nowCounts, nowAbsent);
    }
    // Re-derive from the lesson rows rather than nudging the counter by ±1 —
    // deriving is idempotent (re-submitting the same edit twice can't double
    // count), where an increment/decrement can drift out of sync over time.
    db.recomputeLessonsSincePayment(student_id);
    db.syncPaymentStatus(student_id);
  })();

  res.json({ ok: true, lesson_number: ln, absent: nowAbsent === 1, excused: nowExcused === 1 });
});

// ─── Lesson cancellations ───────────────────────────────────────
// Body: { slot_time, date, reason }. Omitting slot_time cancels every slot of
// this group on that date.
r.post('/:id/cancel-lesson', (req, res) => {
  const groupId = Number(req.params.id);
  const date = req.body.date || new Date().toISOString().slice(0, 10);
  const slotTime = req.body.slot_time || null;
  const reason = (req.body.reason || '').trim();
  if (!db.prepare('SELECT 1 FROM groups WHERE id = ?').get(groupId)) return res.status(404).json({ error: 'Group not found' });

  const exists = slotTime
    ? db.prepare('SELECT id FROM lesson_cancellations WHERE group_id = ? AND date = ? AND slot_time = ?').get(groupId, date, slotTime)
    : db.prepare('SELECT id FROM lesson_cancellations WHERE group_id = ? AND date = ? AND slot_time IS NULL').get(groupId, date);
  if (!exists) {
    db.prepare('INSERT INTO lesson_cancellations (group_id, slot_time, date, reason) VALUES (?, ?, ?, ?)')
      .run(groupId, slotTime, date, reason);
  }
  res.json({ ok: true, group_id: groupId, date, slot_time: slotTime });
});

// Cancel every group's lessons for a date — "I'm ill today".
r.post('/cancel-day', (req, res) => {
  const date = req.body.date || new Date().toISOString().slice(0, 10);
  const reason = (req.body.reason || '').trim();
  const groups = db.prepare('SELECT id FROM groups').all();
  const ins = db.prepare('INSERT INTO lesson_cancellations (group_id, slot_time, date, reason) VALUES (?, NULL, ?, ?)');
  const check = db.prepare('SELECT id FROM lesson_cancellations WHERE group_id = ? AND date = ? AND slot_time IS NULL');
  db.transaction(() => {
    for (const g of groups) if (!check.get(g.id, date)) ins.run(g.id, date, reason);
  })();
  res.json({ ok: true, date, groups: groups.length });
});

// Undo a cancellation.
r.post('/:id/restore-lesson', (req, res) => {
  const groupId = Number(req.params.id);
  const date = req.body.date || new Date().toISOString().slice(0, 10);
  const slotTime = req.body.slot_time || null;
  // Clear the slot-specific row and any whole-day cancellation covering it.
  if (slotTime) {
    db.prepare('DELETE FROM lesson_cancellations WHERE group_id = ? AND date = ? AND slot_time = ?').run(groupId, date, slotTime);
  }
  db.prepare('DELETE FROM lesson_cancellations WHERE group_id = ? AND date = ? AND slot_time IS NULL').run(groupId, date);
  res.json({ ok: true });
});

// An "indefinite" pause has no known return date, so it's stored as a lesson
// number far beyond anything a group will ever reach instead of a real target
// — everywhere else that checks suspended_until_lesson keeps working as-is,
// and the student stays paused until someone resumes them manually.
const INDEFINITE_SUSPEND_LESSON = 999999999;

// Suspend a student for N lessons, or indefinitely (resumed manually)
r.post('/:id/suspend-student', (req, res) => {
  const groupId = req.params.id;
  const { student_id, lessons, indefinite } = req.body;
  if (!student_id) return res.status(400).json({ error: 'student_id required' });
  if (!indefinite && (!lessons || lessons < 1)) return res.status(400).json({ error: 'student_id and lessons (≥1) required' });

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  if (!group) return res.status(404).json({ error: 'Group not found' });

  const suspendUntil = indefinite ? INDEFINITE_SUSPEND_LESSON : group.current_lesson_number + Number(lessons);
  db.prepare(`UPDATE students SET suspended_until_lesson = ?, updated_at = datetime('now') WHERE id = ? AND group_id = ?`)
    .run(suspendUntil, student_id, groupId);

  res.json({ ok: true, suspended_until_lesson: suspendUntil });
});

// Unsuspend a student
r.post('/:id/unsuspend-student', (req, res) => {
  const { student_id } = req.body;
  if (!student_id) return res.status(400).json({ error: 'student_id required' });
  db.prepare(`UPDATE students SET suspended_until_lesson = NULL, updated_at = datetime('now') WHERE id = ? AND group_id = ?`)
    .run(student_id, req.params.id);
  res.json({ ok: true });
});

module.exports = r;
