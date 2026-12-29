const { Router } = require('express');
const db = require('../db');
const r = Router();

// Academy-wide pauses: every lesson of every group stops between two dates.
r.get('/', (req, res) => {
  res.json(db.prepare(`SELECT p.*,
      (SELECT COUNT(*) FROM lesson_cancellations c WHERE c.pause_id = p.id) AS cancelled_days
    FROM pauses p ORDER BY p.start_date DESC`).all());
});

r.post('/', (req, res) => {
  const { start_date, end_date, reason } = req.body || {};
  try {
    const id = db.createPause(start_date, end_date, reason);
    res.status(201).json({ ok: true, id });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

r.delete('/:id', (req, res) => {
  if (!db.deletePause(Number(req.params.id))) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true });
});

module.exports = r;
