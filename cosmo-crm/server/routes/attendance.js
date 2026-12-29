const { Router } = require('express');
const att = require('../services/attendance');
const r = Router();

// Wraps a handler so a thrown { status } becomes that HTTP status.
const handle = (fn) => (req, res) => {
  try { res.json(fn(req)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};

r.get('/day', handle(req => att.getDay(req.query.date || att.localDate())));
r.get('/month', handle(req => att.monthSummary(req.query.month || att.localDate().slice(0, 7))));
r.get('/matrix', handle(req => att.groupMatrix(Number(req.query.group_id), req.query.month || att.localDate().slice(0, 7))));

// Body: { group_id, date, slot_time, lesson_number?, marks: { id: state }, create? }
r.post('/slot', handle(req => {
  const b = req.body || {};
  const result = att.setSlot({ group_id: b.group_id, date: b.date, slot_time: b.slot_time, lesson_number: b.lesson_number, marks: b.marks, createIfMissing: !!b.create });
  // A lesson recorded for today behaves like one the timetable recorded:
  // homework and payment reminders follow. Older ones are bookkeeping only.
  if (result.mode === 'created' && b.date === att.localDate()) {
    const { sendHomeworkForLesson, checkPaymentForGroup } = require('../services/scheduler');
    try { sendHomeworkForLesson(Number(b.group_id), result.lesson_number); } catch (e) {}
    try { checkPaymentForGroup(Number(b.group_id)); } catch (e) {}
  }
  return { ok: true, ...result };
}));

r.get('/student/:id', handle(req => att.studentOptions(Number(req.params.id))));

// Body: { row_id, state } for a recorded lesson, or { date, slot_time, state }
// for one still to come.
r.post('/student/:id', handle(req => {
  const id = Number(req.params.id);
  const { row_id, date, slot_time, state, group_id } = req.body || {};
  if (row_id) return { ok: true, ...att.setRow(id, Number(row_id), state) };
  const s = require('../db').prepare('SELECT group_id FROM students WHERE id = ?').get(id);
  const gid = Number(group_id) || (s && s.group_id);
  if (!gid) { const e = new Error('Student is not in a group'); e.status = 400; throw e; }
  return { ok: true, ...att.setSlot({ group_id: gid, date, slot_time, marks: { [id]: state } }) };
}));

module.exports = r;
