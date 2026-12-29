const { Router } = require('express');
const db = require('../db');
const r = Router();

r.get('/weekly', (req, res) => {
  const rows = db.prepare('SELECT * FROM weekly_reports ORDER BY created_at DESC LIMIT 10').all();
  res.json(rows.map(r => ({ ...r, report: JSON.parse(r.report_json) })));
});

// Revenue per calendar month, oldest first, so the CRM can chart/compare
// income month over month rather than just this-month-vs-last-month.
r.get('/revenue-monthly', (req, res) => {
  const months = Math.min(parseInt(req.query.months, 10) || 12, 36);
  const rows = db.prepare(`
    SELECT strftime('%Y-%m', datetime(confirmed_at)) as month, COALESCE(SUM(amount), 0) as total, COUNT(*) as cnt
    FROM payments
    WHERE datetime(confirmed_at) >= datetime('now', 'start of month', '-' || ? || ' months')
    GROUP BY month
    ORDER BY month ASC
  `).all(months - 1);

  // Fill in any month with no payments as a 0 bar, so gaps don't look like
  // missing data on the chart.
  const byMonth = new Map(rows.map(r => [r.month, r]));
  const out = [];
  const cursor = new Date();
  cursor.setDate(1);
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(cursor.getFullYear(), cursor.getMonth() - i, 1);
    const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    const row = byMonth.get(key);
    out.push({ month: key, total: row ? row.total : 0, count: row ? row.cnt : 0 });
  }
  res.json(out);
});

r.get('/dashboard', (req, res) => {
  const totalStudents = db.prepare("SELECT COUNT(*) as cnt FROM students WHERE active = 1").get().cnt;
  const paymentSummary = {
    paid: db.prepare("SELECT COUNT(*) as cnt FROM students WHERE payment_status = 'paid' AND active = 1").get().cnt,
    due: db.prepare("SELECT COUNT(*) as cnt FROM students WHERE payment_status = 'due' AND active = 1").get().cnt,
    overdue: db.prepare("SELECT COUNT(*) as cnt FROM students WHERE payment_status = 'overdue' AND active = 1").get().cnt,
  };
  const totalGroups = db.prepare("SELECT COUNT(*) as cnt FROM groups").get().cnt;
  // A lesson is one row per student; count group lessons, not rows.
  const lessonsThisWeek = db.prepare(`SELECT COUNT(DISTINCT group_id || '-' || lesson_number) as cnt FROM lessons WHERE datetime(occurred_at) >= datetime('now', '-7 days')`).get().cnt;
  const lessonsThisMonth = db.prepare(`SELECT COUNT(DISTINCT group_id || '-' || lesson_number) as cnt FROM lessons WHERE datetime(occurred_at) >= datetime('now', 'start of month')`).get().cnt;
  const recentSends = db.prepare("SELECT * FROM send_log ORDER BY created_at DESC LIMIT 15").all();
  const newStudentsThisWeek = db.prepare(`SELECT COUNT(*) as cnt FROM students WHERE datetime(created_at) >= datetime('now', '-7 days')`).get().cnt;
  const newStudentsThisMonth = db.prepare(`SELECT COUNT(*) as cnt FROM students WHERE datetime(created_at) >= datetime('now', 'start of month')`).get().cnt;
  const homeworksSentThisWeek = db.prepare(`SELECT COUNT(*) as cnt FROM send_log WHERE type = 'homework' AND status = 'success' AND created_at >= datetime('now', '-7 days')`).get().cnt;
  const newRegistrations = db.prepare("SELECT COUNT(*) as cnt FROM registrations WHERE status = 'new'").get().cnt;

  // Revenue actually collected this month (confirmed payments, not what's
  // merely "due"), plus last month's total so the dashboard can show whether
  // it's tracking up or down.
  const revenueThisMonth = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) as total, COUNT(*) as cnt FROM payments WHERE datetime(confirmed_at) >= datetime('now', 'start of month')`
  ).get();
  const revenueLastMonth = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) as total FROM payments
     WHERE datetime(confirmed_at) >= datetime('now', 'start of month', '-1 month') AND datetime(confirmed_at) < datetime('now', 'start of month')`
  ).get();

  // Attendance stats (last 30 days)
  // Present means not absent: an unexcused absence is still an absence.
  const attendanceTotal = db.prepare(`SELECT COUNT(*) as cnt FROM lessons WHERE datetime(occurred_at) >= datetime('now', '-30 days')`).get().cnt;
  const attendancePresent = db.prepare(`SELECT COUNT(*) as cnt FROM lessons WHERE datetime(occurred_at) >= datetime('now', '-30 days') AND absent = 0`).get().cnt;
  const attendanceRate = attendanceTotal > 0 ? Math.round((attendancePresent / attendanceTotal) * 100) : 0;

  // Top groups by lesson count
  const topGroups = db.prepare(`
    SELECT g.name, g.current_lesson_number,
           (SELECT COUNT(*) FROM students s WHERE s.group_id = g.id AND s.active = 1) as student_count
    FROM groups g
    ORDER BY g.current_lesson_number DESC
    LIMIT 5
  `).all();

  // Full weekly timetable (all days). "Today" is the academy's day (Baku).
  const att = require('../services/attendance');
  const today = att.localDate();
  const dayFrom = att.zonedToUtc(today).toISOString(), dayTo = att.zonedToUtc(att.addDays(today, 1)).toISOString();
  const todaySchedule = db.prepare(`
    SELECT gs.time, gs.day_of_week, g.id as group_id, g.name as group_name,
           g.current_lesson_number, g.auto_increment_lessons, g.lesson_duration_minutes as duration,
           (SELECT COUNT(*) FROM students s WHERE s.active = 1 AND (s.group_id = g.id OR s.id IN (SELECT student_id FROM student_groups sg WHERE sg.group_id = g.id))) as student_count,
           (SELECT COUNT(*) FROM lessons l WHERE l.group_id = g.id AND datetime(l.occurred_at) >= datetime(@from) AND datetime(l.occurred_at) < datetime(@to) AND l.slot_time = gs.time) > 0 as marked_today,
           -- The lesson number actually recorded for THIS slot today. Without it
           -- every slot of a group would display the same "next" number.
           (SELECT MAX(l.lesson_number) FROM lessons l WHERE l.group_id = g.id AND datetime(l.occurred_at) >= datetime(@from) AND datetime(l.occurred_at) < datetime(@to) AND l.slot_time = gs.time) as slot_lesson_number,
           (SELECT COUNT(*) FROM lesson_cancellations c WHERE c.group_id = g.id AND c.date = @today AND (c.slot_time IS NULL OR c.slot_time = gs.time)) > 0 as cancelled_today,
           (SELECT c.reason FROM lesson_cancellations c WHERE c.group_id = g.id AND c.date = @today AND (c.slot_time IS NULL OR c.slot_time = gs.time) LIMIT 1) as cancel_reason,
           c.name as coach_name
    FROM group_schedules gs
    JOIN groups g ON gs.group_id = g.id
    LEFT JOIN coaches c ON g.coach_id = c.id
    ORDER BY gs.day_of_week, gs.time
  `).all({ from: dayFrom, to: dayTo, today });

  res.json({
    total_students: totalStudents,
    total_groups: totalGroups,
    payment: paymentSummary,
    lessons_this_week: lessonsThisWeek,
    lessons_this_month: lessonsThisMonth,
    new_students_this_week: newStudentsThisWeek,
    new_students_this_month: newStudentsThisMonth,
    homeworks_sent_this_week: homeworksSentThisWeek,
    new_registrations: newRegistrations,
    revenue_this_month: revenueThisMonth.total,
    payments_this_month: revenueThisMonth.cnt,
    revenue_last_month: revenueLastMonth.total,
    attendance_rate: attendanceRate,
    top_groups: topGroups,
    recent_activity: recentSends,
    today_schedule: todaySchedule,
  });
});

// Money in one view for the dashboard. Months are calendar months (UTC, as
// stored). "Lost" income is the monthly fee of students who stopped.
r.get('/finance', (req, res) => {
  const cycle = parseInt(db.getSetting('payment_cycle_lessons'), 10) || 8;
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const monthRange = (offset) => [
    `datetime('now', 'start of month', '${offset} months')`,
    `datetime('now', 'start of month', '${offset + 1} months')`,
  ];
  const revenueIn = (offset) => {
    const [a, b] = monthRange(offset);
    return one(`SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS cnt FROM payments
      WHERE datetime(confirmed_at) >= ${a} AND datetime(confirmed_at) < ${b}`);
  };
  const stoppedIn = (offset) => {
    const [a, b] = monthRange(offset);
    return all(`SELECT id, name, surname, monthly_fee, deactivated_at FROM students
      WHERE active = 0 AND deactivated_at IS NOT NULL
        AND datetime(deactivated_at) >= ${a} AND datetime(deactivated_at) < ${b}
      ORDER BY datetime(deactivated_at) DESC`);
  };
  const joinedIn = (offset) => {
    const [a, b] = monthRange(offset);
    return all(`SELECT id, monthly_fee FROM students WHERE datetime(created_at) >= ${a} AND datetime(created_at) < ${b}`);
  };
  const feeSum = (rows) => rows.reduce((s, r) => s + (r.monthly_fee || 0), 0);

  const active = all(`SELECT s.id, s.name, s.surname, s.monthly_fee, s.lessons_since_payment, s.suspended_until_lesson, s.lessons_per_cycle,
      g.current_lesson_number FROM students s LEFT JOIN groups g ON g.id = s.group_id WHERE s.active = 1`);
  const withFee = active.filter(s => s.monthly_fee > 0);
  const expectedMonthly = feeSum(withFee);

  const thisMonth = revenueIn(0), lastMonth = revenueIn(-1);
  const stoppedThis = stoppedIn(0), stoppedLast = stoppedIn(-1);
  const joinedThis = joinedIn(0), joinedLast = joinedIn(-1);

  // Students on the books at the start of last month, for the churn rate.
  const atStartOfLast = one(`SELECT COUNT(*) AS c FROM students
    WHERE datetime(created_at) < datetime('now', 'start of month', '-1 months')
      AND (active = 1 OR (deactivated_at IS NOT NULL AND datetime(deactivated_at) >= datetime('now', 'start of month', '-1 months')))`).c;

  const debtors = withFee
    .map(s => ({ id: s.id, name: s.name, surname: s.surname, months: Math.floor(s.lessons_since_payment / db.cycleFor(s)), lessons: s.lessons_since_payment, fee: s.monthly_fee }))
    .filter(s => s.months > 0)
    .map(s => ({ ...s, owed: s.months * s.fee }))
    .sort((a, b) => b.owed - a.owed);

  const dueSoon = withFee.filter(s => { const c = db.cycleFor(s); return s.lessons_since_payment >= c - 2 && s.lessons_since_payment < c; });
  const paused = active.filter(s => s.suspended_until_lesson != null && s.current_lesson_number != null && s.current_lesson_number < s.suspended_until_lesson);

  const recentPays = all(`SELECT lessons_late FROM payments WHERE lessons_late IS NOT NULL AND datetime(confirmed_at) >= datetime('now', '-90 days')`);
  const onTime = recentPays.filter(p => p.lessons_late === 0).length;

  const formerStays = all(`SELECT julianday(deactivated_at) - julianday(created_at) AS days,
      (SELECT COALESCE(SUM(amount), 0) FROM payments p WHERE p.student_id = s.id) AS paid
    FROM students s WHERE active = 0 AND deactivated_at IS NOT NULL`);

  const months = [];
  for (let i = -5; i <= 0; i++) {
    const rv = revenueIn(i);
    const label = one(`SELECT strftime('%Y-%m', datetime('now', 'start of month', '${i} months')) AS m`).m;
    months.push({ month: label, total: rv.total, count: rv.cnt });
  }

  res.json({
    cycle,
    revenue: { this_month: thisMonth.total, this_month_count: thisMonth.cnt, last_month: lastMonth.total, last_month_count: lastMonth.cnt,
      all_time: one('SELECT COALESCE(SUM(amount), 0) AS t FROM payments').t, months },
    expected_monthly: expectedMonthly,
    collection_rate: expectedMonthly > 0 ? Math.round((thisMonth.total / expectedMonthly) * 100) : null,
    avg_fee: withFee.length ? Math.round(expectedMonthly / withFee.length) : 0,
    revenue_per_student_last_month: active.length ? Math.round(lastMonth.total / active.length) : 0,
    students_without_fee: active.length - withFee.length,
    stopped: {
      this_month: { count: stoppedThis.length, lost_monthly: feeSum(stoppedThis), students: stoppedThis },
      last_month: { count: stoppedLast.length, lost_monthly: feeSum(stoppedLast), students: stoppedLast },
      churn_rate_last_month: atStartOfLast > 0 ? Math.round((stoppedLast.length / atStartOfLast) * 1000) / 10 : null,
    },
    joined: {
      this_month: { count: joinedThis.length, gained_monthly: feeSum(joinedThis) },
      last_month: { count: joinedLast.length, gained_monthly: feeSum(joinedLast) },
    },
    net_monthly_change: {
      this_month: feeSum(joinedThis) - feeSum(stoppedThis),
      last_month: feeSum(joinedLast) - feeSum(stoppedLast),
    },
    outstanding: { total: debtors.reduce((s, d) => s + d.owed, 0), students: debtors.length, top: debtors.slice(0, 5) },
    due_soon: { count: dueSoon.length, amount: feeSum(dueSoon) },
    paused: { count: paused.length, monthly_fee: feeSum(paused) },
    on_time: { rate: recentPays.length ? Math.round((onTime / recentPays.length) * 100) : null, payments: recentPays.length,
      avg_lessons_late: recentPays.length ? Math.round((recentPays.reduce((s, p) => s + p.lessons_late, 0) / recentPays.length) * 10) / 10 : null },
    former: {
      count: formerStays.length,
      avg_months_stayed: formerStays.length ? Math.round((formerStays.reduce((s, f) => s + Math.max(0, f.days || 0), 0) / formerStays.length / 30.4) * 10) / 10 : null,
      avg_total_paid: formerStays.length ? Math.round(formerStays.reduce((s, f) => s + f.paid, 0) / formerStays.length) : null,
    },
    no_initial_payment: one(`SELECT COUNT(*) AS c FROM students s WHERE active = 1 AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.student_id = s.id)`).c,
  });
});

module.exports = r;
