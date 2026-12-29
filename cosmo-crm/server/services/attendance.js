// Attendance in one place: what happened (or will happen) in each timetable
// slot on a given day, and changing it. Used by the Attendance page, the
// dashboard calendar and the per-student "Absent" button.
//
// Rules shared with the rest of the CRM:
//  - everyone is present unless marked absent;
//  - an absence never counts toward payment, allowed or not;
//  - a paused student is recorded as an allowed absence;
//  - counters are always re-derived from lesson rows, never nudged.
//
// Dates here are calendar dates in the academy's timezone (Settings →
// timezone, Asia/Baku by default); lesson rows store UTC ISO timestamps.
const db = require('../db');

const tz = () => db.getSetting('timezone') || 'Asia/Baku';
const cycle = () => parseInt(db.getSetting('payment_cycle_lessons'), 10) || 8;

function toDate(value) {
  if (value instanceof Date) return value;
  const s = String(value);
  return new Date(!s.endsWith('Z') && s.includes(' ') ? s.replace(' ', 'T') + 'Z' : s);
}

// Local calendar parts of an instant in the academy's timezone.
function localParts(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(toDate(value));
  const get = (t) => parts.find(p => p.type === t)?.value;
  const hour = String(parseInt(get('hour'), 10) % 24).padStart(2, '0');
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${hour}:${get('minute')}` };
}
const localDate = (value) => localParts(value).date;

// The UTC instant of a local date + "HH:MM" in the academy's timezone.
function zonedToUtc(date, time = '00:00') {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = String(time).split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh || 0, mm || 0);
  // Read back what that guess looks like locally; the difference is the offset.
  const p = localParts(new Date(guess));
  const [ly, lm, ld] = p.date.split('-').map(Number);
  const [lh, lmin] = p.time.split(':').map(Number);
  const offset = Date.UTC(ly, lm - 1, ld, lh, lmin) - guess;
  return new Date(guess - offset);
}

function addDays(date, n) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dayOfWeek = (date) => new Date(date + 'T12:00:00Z').getUTCDay();
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

const stateOf = (row) => (!row.absent ? 'present' : row.is_excused ? 'excused' : 'unexcused');
function columnsFor(state) {
  if (state === 'excused') return { absent: 1, is_excused: 1, counts: 0 };
  if (state === 'unexcused') return { absent: 1, is_excused: 0, counts: 0 };
  return { absent: 0, is_excused: 0, counts: 1 };
}
const STATES = new Set(['present', 'excused', 'unexcused']);

// Lesson rows whose local date is `date` (the UTC window is widened by a day
// on each side, then filtered exactly).
function lessonRowsOn(date, groupId) {
  const from = zonedToUtc(addDays(date, -1)).toISOString();
  const to = zonedToUtc(addDays(date, 2)).toISOString();
  const rows = db.prepare(`SELECT l.*, s.name, s.surname, g.name AS group_name
    FROM lessons l LEFT JOIN students s ON s.id = l.student_id LEFT JOIN groups g ON g.id = l.group_id
    WHERE datetime(l.occurred_at) >= datetime(?) AND datetime(l.occurred_at) < datetime(?)
      ${groupId ? 'AND l.group_id = ?' : ''}
    ORDER BY s.name, s.surname`).all(...[from, to, ...(groupId ? [groupId] : [])]);
  return rows.filter(r => localDate(r.occurred_at) === date);
}

function isSuspended(student, lessonNumber) {
  return student.suspended_until_lesson != null && lessonNumber <= student.suspended_until_lesson;
}

// Every slot of a day: the timetable for that weekday, plus any lesson that
// was recorded outside it (a manual "lesson done", or a slot since moved).
function getDay(date) {
  const now = new Date();
  const schedule = db.prepare(`SELECT gs.group_id, gs.time, g.name AS group_name, g.current_lesson_number,
      g.lesson_duration_minutes AS duration, c.name AS coach_name
    FROM group_schedules gs JOIN groups g ON g.id = gs.group_id LEFT JOIN coaches c ON c.id = g.coach_id
    WHERE gs.day_of_week = ? ORDER BY gs.time, g.name`).all(dayOfWeek(date));
  const rows = lessonRowsOn(date);
  const cancels = db.prepare('SELECT * FROM lesson_cancellations WHERE date = ?').all(date);
  // Only students who had joined by the end of that day belong to its lessons.
  const dayEnd = zonedToUtc(addDays(date, 1)).toISOString();
  const studentsOf = { all: (gid, before) => db.groupMembers(gid, 'AND datetime(s.created_at) < datetime(?)', before) };

  // Recorded lessons keyed by group + lesson number.
  const recorded = new Map();
  for (const r of rows) {
    const key = `${r.group_id}#${r.lesson_number}`;
    if (!recorded.has(key)) recorded.set(key, { group_id: r.group_id, group_name: r.group_name, lesson_number: r.lesson_number, slot_time: r.slot_time, occurred_at: r.occurred_at, rows: [] });
    recorded.get(key).rows.push(r);
  }
  const used = new Set();
  const slots = [];
  const pushRecorded = (lesson, base) => {
    used.add(`${lesson.group_id}#${lesson.lesson_number}`);
    slots.push({
      ...base, group_id: lesson.group_id, group_name: base.group_name || lesson.group_name,
      time: base.time || lesson.slot_time || localParts(lesson.occurred_at).time,
      status: 'recorded', lesson_number: lesson.lesson_number, extra: !base.time,
      students: lesson.rows.map(r => ({ id: r.student_id, name: r.name, surname: r.surname, row_id: r.id, state: stateOf(r) })),
    });
  };

  for (const s of schedule) {
    const lesson = [...recorded.values()].find(l => l.group_id === s.group_id && l.slot_time === s.time && !used.has(`${l.group_id}#${l.lesson_number}`));
    const cancel = cancels.find(c => c.group_id === s.group_id && (c.slot_time == null || c.slot_time === s.time));
    const base = { group_name: s.group_name, time: s.time, duration: s.duration || 60, coach_name: s.coach_name };
    if (lesson) { pushRecorded(lesson, base); continue; }
    const start = zonedToUtc(date, s.time);
    const status = cancel ? 'cancelled' : now < start ? 'upcoming' : 'missed';
    const planned = db.plannedAbsences(s.group_id, date, s.time);
    const nextNumber = s.current_lesson_number + 1;
    slots.push({
      ...base, group_id: s.group_id, status, lesson_number: null,
      cancel_reason: cancel ? cancel.reason : null,
      students: studentsOf.all(s.group_id, dayEnd).map(st => ({
        id: st.id, name: st.name, surname: st.surname, row_id: null,
        state: planned.has(st.id) ? (planned.get(st.id) ? 'excused' : 'unexcused') : 'present',
        planned: planned.has(st.id),
        suspended: status === 'upcoming' ? isSuspended(st, nextNumber) : false,
      })),
    });
  }
  for (const lesson of recorded.values()) {
    if (!used.has(`${lesson.group_id}#${lesson.lesson_number}`)) pushRecorded(lesson, { duration: null });
  }
  slots.sort((a, b) => a.time.localeCompare(b.time) || a.group_name.localeCompare(b.group_name));
  return { date, today: localDate(now), slots };
}

// Change attendance for one slot. `marks` maps student id -> state; students
// not in it are left as they are. Depending on the slot this
//  - edits the recorded lesson,
//  - stores planned absences for a lesson still to come, or
//  - records a lesson that took place but was never entered (everyone else
//    present), when `createIfMissing` is set.
function setSlot({ group_id, date, slot_time, lesson_number, marks, createIfMissing = false }) {
  const groupId = Number(group_id);
  if (!isDate(date)) throw httpError(400, 'Invalid date');
  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  if (!group) throw httpError(404, 'Group not found');
  const entries = Object.entries(marks || {}).map(([id, st]) => [Number(id), st]);
  for (const [, st] of entries) if (!STATES.has(st)) throw httpError(400, `Unknown state "${st}"`);
  // Only this group's students can be marked (former members keep the rows
  // they already have, which the update below handles).
  const members = new Set(db.prepare(`SELECT s.id FROM students s WHERE ${db.IN_GROUP}`).all(groupId, groupId).map(r => r.id));

  const rows = lessonRowsOn(date, groupId).filter(r =>
    lesson_number != null ? r.lesson_number === Number(lesson_number) : r.slot_time === (slot_time || null));
  const touched = new Set();

  if (rows.length) {
    const ln = rows[0].lesson_number;
    db.transaction(() => {
      const upd = db.prepare('UPDATE lessons SET absent = ?, is_excused = ?, counts_toward_payment = ? WHERE id = ?');
      const ins = db.prepare('INSERT INTO lessons (group_id, student_id, lesson_number, occurred_at, is_excused, counts_toward_payment, absent, slot_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const [sid, st] of entries) {
        const c = columnsFor(st);
        const row = rows.find(r => r.student_id === sid);
        if (row) upd.run(c.absent, c.is_excused, c.counts, row.id);
        else if (!members.has(sid)) continue;
        else ins.run(groupId, sid, ln, rows[0].occurred_at, c.is_excused, c.counts, c.absent, rows[0].slot_time);
        touched.add(sid);
      }
      afterChange([...touched], groupId);
    })();
    return { mode: 'recorded', lesson_number: ln };
  }

  if (!slot_time) throw httpError(404, 'No lesson recorded for that slot');
  const cancelled = db.prepare('SELECT 1 FROM lesson_cancellations WHERE group_id = ? AND date = ? AND (slot_time IS NULL OR slot_time = ?)').get(groupId, date, slot_time);
  if (cancelled) throw httpError(409, 'That lesson was cancelled');
  const start = zonedToUtc(date, slot_time);
  const isScheduled = db.prepare('SELECT 1 FROM group_schedules WHERE group_id = ? AND day_of_week = ? AND time = ?').get(groupId, dayOfWeek(date), slot_time);
  if (!isScheduled) throw httpError(400, 'That group has no lesson at that time');
  if (entries.some(([sid]) => !members.has(sid))) throw httpError(400, 'That student is not in this group');

  if (new Date() < start) {
    db.transaction(() => {
      const del = db.prepare('DELETE FROM planned_absences WHERE student_id = ? AND group_id = ? AND date = ? AND slot_time = ?');
      const up = db.prepare(`INSERT INTO planned_absences (student_id, group_id, date, slot_time, excused) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(student_id, group_id, date, slot_time) DO UPDATE SET excused = excluded.excused`);
      for (const [sid, st] of entries) {
        if (st === 'present') del.run(sid, groupId, date, slot_time);
        else up.run(sid, groupId, date, slot_time, st === 'excused' ? 1 : 0);
      }
    })();
    return { mode: 'planned' };
  }

  if (!createIfMissing) throw httpError(409, 'No lesson was recorded that day — record it on the Attendance page first');
  const ln = recordLesson(group, { occurredAt: start.toISOString(), slotTime: slot_time, date, marks: new Map(entries) });
  return { mode: 'created', lesson_number: ln };
}

// Create one lesson for a group: everyone present unless marked or planned
// absent; paused students are allowed absences. Returns its number.
function recordLesson(group, { occurredAt, slotTime, date, marks = new Map() }) {
  const lessonNumber = group.current_lesson_number + 1;
  const planned = db.plannedAbsences(group.id, date || localDate(occurredAt), slotTime);
  // A lesson recorded late (for a past date) leaves out students who joined after it.
  const students = db.groupMembers(group.id, 'AND datetime(s.created_at) <= datetime(?)', occurredAt);
  db.transaction(() => {
    db.prepare("UPDATE groups SET current_lesson_number = ?, updated_at = datetime('now') WHERE id = ?").run(lessonNumber, group.id);
    const ins = db.prepare('INSERT INTO lessons (group_id, student_id, lesson_number, occurred_at, is_excused, counts_toward_payment, absent, slot_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const s of students) {
      let state = marks.get(s.id) || (planned.has(s.id) ? (planned.get(s.id) ? 'excused' : 'unexcused') : 'present');
      if (isSuspended(s, lessonNumber)) state = 'excused';
      const c = columnsFor(state);
      ins.run(group.id, s.id, lessonNumber, occurredAt, c.is_excused, c.counts, c.absent, slotTime || null);
    }
    if (slotTime) db.prepare('DELETE FROM planned_absences WHERE group_id = ? AND date = ? AND slot_time = ?').run(group.id, date || localDate(occurredAt), slotTime);
    afterChange(students.map(s => s.id), group.id);
  })();
  return lessonNumber;
}

function afterChange(studentIds, groupId) {
  for (const id of studentIds) {
    db.recomputeLessonsSincePayment(id);
    db.syncPaymentStatus(id);
  }
}

// One student's own row for a recorded lesson.
function setRow(studentId, rowId, state) {
  if (!STATES.has(state)) throw httpError(400, `Unknown state "${state}"`);
  const row = db.prepare('SELECT * FROM lessons WHERE id = ? AND student_id = ?').get(rowId, studentId);
  if (!row) throw httpError(404, 'Lesson not found for this student');
  const c = columnsFor(state);
  db.transaction(() => {
    db.prepare('UPDATE lessons SET absent = ?, is_excused = ?, counts_toward_payment = ? WHERE id = ?').run(c.absent, c.is_excused, c.counts, row.id);
    afterChange([studentId], row.group_id);
  })();
  return { mode: 'recorded', lesson_number: row.lesson_number };
}

// What the "Absent" button offers for one student: their last two recorded
// lessons, their next lesson, and everything the calendar needs.
function studentOptions(studentId) {
  const s = db.prepare(`SELECT s.*, g.name AS group_name FROM students s LEFT JOIN groups g ON g.id = s.group_id WHERE s.id = ?`).get(studentId);
  if (!s) throw httpError(404, 'Student not found');
  const lessons = db.prepare(`SELECT l.id, l.group_id, l.lesson_number, l.occurred_at, l.slot_time, l.absent, l.is_excused, g.name AS group_name
    FROM lessons l LEFT JOIN groups g ON g.id = l.group_id WHERE l.student_id = ? ORDER BY datetime(l.occurred_at) DESC, l.id DESC`).all(studentId)
    .map(l => ({ row_id: l.id, group_id: l.group_id, group_name: l.group_name, lesson_number: l.lesson_number,
      date: localDate(l.occurred_at), time: l.slot_time || localParts(l.occurred_at).time, state: stateOf(l) }));

  // Their main group and any extra group they also attend.
  const groupIds = [s.group_id, ...db.extraGroupIds(s.id)].filter(Boolean);
  const schedule = groupIds.length ? db.prepare(`SELECT gs.group_id, gs.day_of_week, gs.time, g.name AS group_name FROM group_schedules gs
    JOIN groups g ON g.id = gs.group_id WHERE gs.group_id IN (${groupIds.map(() => '?').join(',')}) ORDER BY gs.time`).all(...groupIds) : [];
  const today = localDate();
  const upcoming = [];
  // The next 60 days of this student's timetable, for the calendar and "next lesson".
  for (let i = 0; i <= 60 && schedule.length; i++) {
    const date = addDays(today, i);
    for (const sl of schedule.filter(x => x.day_of_week === dayOfWeek(date))) {
      if (zonedToUtc(date, sl.time) <= new Date()) continue;
      const cancelled = db.prepare('SELECT 1 FROM lesson_cancellations WHERE group_id = ? AND date = ? AND (slot_time IS NULL OR slot_time = ?)').get(sl.group_id, date, sl.time);
      if (cancelled) continue;
      const planned = db.plannedAbsences(sl.group_id, date, sl.time);
      upcoming.push({ group_id: sl.group_id, group_name: sl.group_name, date, time: sl.time,
        state: planned.has(s.id) ? (planned.get(s.id) ? 'excused' : 'unexcused') : 'present' });
    }
  }
  return {
    student: { id: s.id, name: s.name, surname: s.surname, group_id: s.group_id, group_name: s.group_name },
    last: lessons[0] || null,
    before_last: lessons[1] || null,
    next: upcoming[0] || null,
    lessons,
    upcoming,
  };
}

// Per-day counts for a month, for the calendars.
function monthSummary(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw httpError(400, 'month must be YYYY-MM');
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = `${month}-01`;
  const rows = db.prepare(`SELECT group_id, lesson_number, occurred_at, absent FROM lessons
    WHERE datetime(occurred_at) >= datetime(?) AND datetime(occurred_at) < datetime(?)`)
    .all(zonedToUtc(addDays(first, -1)).toISOString(), zonedToUtc(addDays(first, days + 1)).toISOString());
  // A group with nobody in it has nothing to record, so it never shows as missed.
  const schedule = db.prepare(`SELECT group_id, day_of_week, time FROM group_schedules gs
    WHERE EXISTS (SELECT 1 FROM students s WHERE s.group_id = gs.group_id AND s.active = 1)`).all();
  const cancels = db.prepare('SELECT group_id, date, slot_time FROM lesson_cancellations WHERE date BETWEEN ? AND ?').all(first, `${month}-${String(days).padStart(2, '0')}`);
  const today = localDate();
  const out = {};
  for (let d = 1; d <= days; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const lessons = new Set();
    let absences = 0;
    for (const r of rows) {
      if (localDate(r.occurred_at) !== date) continue;
      lessons.add(`${r.group_id}#${r.lesson_number}`);
      if (r.absent) absences++;
    }
    const scheduled = schedule.filter(s => s.day_of_week === dayOfWeek(date));
    const cancelled = scheduled.filter(s => cancels.some(c => c.group_id === s.group_id && c.date === date && (c.slot_time == null || c.slot_time === s.time))).length;
    out[date] = {
      scheduled: scheduled.length, recorded: lessons.size, cancelled, absences,
      missed: date < today ? Math.max(0, scheduled.length - cancelled - lessons.size) : 0,
    };
  }
  return { month, today, days: out };
}

// A group's month as a grid: students down, lessons across.
function groupMatrix(groupId, month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw httpError(400, 'month must be YYYY-MM');
  const group = db.prepare('SELECT id, name FROM groups WHERE id = ?').get(groupId);
  if (!group) throw httpError(404, 'Group not found');
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = `${month}-01`;
  const rows = db.prepare(`SELECT l.*, s.name, s.surname FROM lessons l LEFT JOIN students s ON s.id = l.student_id
    WHERE l.group_id = ? AND datetime(l.occurred_at) >= datetime(?) AND datetime(l.occurred_at) < datetime(?)`)
    .all(groupId, zonedToUtc(addDays(first, -1)).toISOString(), zonedToUtc(addDays(first, days + 1)).toISOString())
    .filter(r => localDate(r.occurred_at).startsWith(month));
  const lessons = new Map();
  for (const r of rows) {
    if (!lessons.has(r.lesson_number)) lessons.set(r.lesson_number, { lesson_number: r.lesson_number, date: localDate(r.occurred_at), time: r.slot_time || localParts(r.occurred_at).time });
  }
  const students = new Map();
  for (const s of db.groupMembers(groupId)) students.set(s.id, { id: s.id, name: s.name, surname: s.surname, cells: {} });
  for (const r of rows) {
    if (!students.has(r.student_id)) students.set(r.student_id, { id: r.student_id, name: r.name, surname: r.surname, left: true, cells: {} });
    students.get(r.student_id).cells[r.lesson_number] = { row_id: r.id, state: stateOf(r) };
  }
  const list = [...students.values()].map(s => {
    const cells = Object.values(s.cells);
    const present = cells.filter(c => c.state === 'present').length;
    return { ...s, present, excused: cells.filter(c => c.state === 'excused').length,
      unexcused: cells.filter(c => c.state === 'unexcused').length,
      rate: cells.length ? Math.round((present / cells.length) * 100) : null };
  }).sort((a, b) => `${a.name} ${a.surname}`.localeCompare(`${b.name} ${b.surname}`));
  return { group, month, lessons: [...lessons.values()].sort((a, b) => a.lesson_number - b.lesson_number), students: list };
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

module.exports = {
  localDate, localParts, zonedToUtc, addDays, dayOfWeek,
  getDay, setSlot, setRow, recordLesson, studentOptions, monthSummary, groupMatrix, cycle,
};
