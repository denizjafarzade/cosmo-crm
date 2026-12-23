const { Router } = require('express');
const db = require('../db');
const r = Router();

r.get('/', (req, res) => {
  const { group_id, student_id, limit } = req.query;
  let sql = `SELECT l.*, s.name || ' ' || s.surname as student_name, g.name as group_name
    FROM lessons l
    LEFT JOIN students s ON l.student_id = s.id
    LEFT JOIN groups g ON l.group_id = g.id WHERE 1=1`;
  const params = [];
  if (group_id) { sql += ' AND l.group_id = ?'; params.push(group_id); }
  if (student_id) { sql += ' AND l.student_id = ?'; params.push(student_id); }
  sql += ' ORDER BY datetime(l.occurred_at) DESC, l.id DESC';
  if (limit) { sql += ' LIMIT ?'; params.push(parseInt(limit)); }
  res.json(db.prepare(sql).all(...params));
});

r.get('/stats', (req, res) => {
  // The separator matters: without it lesson 1 of group 12 and lesson 11 of
  // group 2 were both "112" and counted once.
  const totalLessons = db.prepare("SELECT COUNT(DISTINCT group_id || '-' || lesson_number) as cnt FROM lessons").get();
  const thisWeek = db.prepare(`SELECT COUNT(DISTINCT group_id || '-' || lesson_number) as cnt FROM lessons WHERE datetime(occurred_at) >= datetime('now', '-7 days')`).get();
  const excusedThisWeek = db.prepare(`SELECT COUNT(*) as cnt FROM lessons WHERE absent = 1 AND is_excused = 1 AND datetime(occurred_at) >= datetime('now', '-7 days')`).get();
  res.json({
    total: totalLessons.cnt,
    this_week: thisWeek.cnt,
    excused_this_week: excusedThisWeek.cnt,
  });
});

module.exports = r;
