import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  FiDollarSign, FiTrendingUp, FiTrendingDown, FiUserMinus, FiUserPlus, FiAlertCircle,
  FiClock, FiPause, FiPercent, FiCalendar, FiTarget,
} from 'react-icons/fi';
import api from '../api';
import { t, formatDate, getLang } from '../i18n';
import MonthCalendar, { todayLocal } from './MonthCalendar';

const azn = (n) => `${Math.round(n || 0).toLocaleString('en-US').replace(/,/g, ' ')} AZN`;
const monthShort = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(getLang() === 'ru' ? 'ru-RU' : 'en-GB', { month: 'short' });
};

function Kpi({ icon, label, value, sub, tone }) {
  return (
    <div className={`stat-card ${tone || ''}`}>
      <div className="stat-label">{icon && <span style={{ marginRight: 4, verticalAlign: '-2px' }}>{icon}</span>}{label}</div>
      <div className="stat-value" style={{ fontSize: '1.45rem' }}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

// Six months of income, one series: one colour, no legend, hover for values.
function RevenueBars({ months }) {
  const [hover, setHover] = useState(null);
  const W = 460, H = 190, padL = 8, padB = 26, padT = 22;
  const max = Math.max(1, ...months.map(m => m.total));
  const slot = (W - padL * 2) / months.length;
  const barW = Math.min(46, slot - 14);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t('fin.revenueChart')}>
        <line x1={padL} x2={W - padL} y1={H - padB} y2={H - padB} stroke="var(--slate-200)" strokeWidth="1" />
        {months.map((m, i) => {
          const x = padL + slot * i + (slot - barW) / 2;
          const top = y(m.total);
          const h = Math.max(0, H - padB - top);
          const isLast = i === months.length - 1;
          const r = Math.min(4, h);
          return (
            <g key={m.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + slot * i} y={padT - 10} width={slot} height={H - padT + 10} fill="transparent" />
              {h > 0 && (
                <path d={`M${x},${H - padB} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${H - padB} Z`}
                  fill="var(--primary)" opacity={hover == null || hover === i ? 1 : 0.45} />
              )}
              {(isLast || hover === i) && (
                <text x={x + barW / 2} y={top - 6} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--slate-700)">{Math.round(m.total)}</text>
              )}
              <text x={x + barW / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--slate-500)">{monthShort(m.month)}</text>
            </g>
          );
        })}
      </svg>
      {hover != null && (
        <div style={{ position: 'absolute', top: 0, right: 0, background: 'var(--slate-800)', color: '#fff', fontSize: '0.75rem', padding: '0.3rem 0.55rem', borderRadius: 6 }}>
          {monthShort(months[hover].month)} {months[hover].month.slice(0, 4)}: <strong>{azn(months[hover].total)}</strong> · {months[hover].count} {t('dash.paymentsCount')}
        </div>
      )}
    </div>
  );
}

export function LessonsCalendarCard() {
  const navigate = useNavigate();
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const [summary, setSummary] = useState(null);
  useEffect(() => { api.attendanceMonth(month).then(setSummary).catch(() => setSummary(null)); }, [month]);
  const describe = (d) => {
    const s = summary && summary.days[d];
    if (!s || (!s.scheduled && !s.recorded)) return {};
    const label = s.recorded || s.scheduled - s.cancelled || undefined;
    if (s.missed) return { tone: 'red', label, title: `${s.missed} ${t('att.missed').toLowerCase()}` };
    if (s.recorded) return { tone: s.absences ? 'amber' : 'green', label, title: `${s.recorded} ${t('att.recorded').toLowerCase()} · ${s.absences} ${t('dashboard.absentCount')}` };
    if (s.cancelled === s.scheduled) return { tone: 'slate', title: t('dashboard.cancelled') };
    return { tone: d > summary.today ? 'blue' : null, label };
  };
  return (
    <div className="card">
      <div className="card-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><FiCalendar style={{ color: 'var(--primary)' }} /><h2>{t('fin.lessonsCalendar')}</h2></div>
        <Link to="/attendance" className="btn btn-sm btn-outline">{t('att.title')}</Link>
      </div>
      <div className="card-body">
        <MonthCalendar compact month={month} onMonthChange={setMonth} describe={describe} onSelect={(d) => navigate(`/attendance?date=${d}`)} />
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: '0.7rem', color: 'var(--slate-500)', marginTop: 10 }}>
          <span><span className="badge green">●</span> {t('att.legendAll')}</span>
          <span><span className="badge amber">●</span> {t('att.legendAbsences')}</span>
          <span><span className="badge red">●</span> {t('att.legendMissed')}</span>
          <span><span className="badge blue">●</span> {t('att.upcoming')}</span>
        </div>
      </div>
    </div>
  );
}

export default function FinancePanel() {
  const [f, setF] = useState(null);
  useEffect(() => { api.getFinance().then(setF).catch(() => setF(false)); }, []);
  if (f === false) return null;
  if (!f) return <div className="card" style={{ marginBottom: '1.25rem' }}><div className="card-body">{t('ui.loading')}</div></div>;

  const change = f.revenue.last_month > 0 ? Math.round(((f.revenue.this_month - f.revenue.last_month) / f.revenue.last_month) * 100) : null;
  const net = f.net_monthly_change.last_month;

  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0.25rem 0 0.75rem' }}>
        <FiDollarSign style={{ color: 'var(--green)' }} />
        <h2 style={{ fontSize: '1.05rem', margin: 0 }}>{t('fin.title')}</h2>
      </div>

      <div className="stats-grid">
        <Kpi tone="primary" icon={<FiDollarSign />} label={t('dash.revenueThisMonth')} value={azn(f.revenue.this_month)}
          sub={<>{f.revenue.this_month_count} {t('dash.paymentsCount')}{change != null && <> · {change >= 0 ? '▲' : '▼'} {Math.abs(change)}% {t('dash.vsLastMonth')}</>}</>} />
        <Kpi icon={<FiTarget />} label={t('fin.expected')} value={azn(f.expected_monthly)}
          sub={f.collection_rate != null ? `${f.collection_rate}% ${t('fin.collected')}` : t('fin.noFees')} />
        <Kpi tone="red" icon={<FiAlertCircle />} label={t('fin.outstanding')} value={azn(f.outstanding.total)}
          sub={`${f.outstanding.students} ${t('fin.studentsOwe')}`} />
        <Kpi tone="red" icon={<FiUserMinus />} label={t('fin.stoppedThis')} value={f.stopped.this_month.count}
          sub={`−${azn(f.stopped.this_month.lost_monthly)} ${t('fin.perMonth')} · ${t('fin.lastMonthShort')}: ${f.stopped.last_month.count} (−${azn(f.stopped.last_month.lost_monthly)})`} />
        <Kpi tone="green" icon={<FiUserPlus />} label={t('fin.joinedThis')} value={f.joined.this_month.count}
          sub={`+${azn(f.joined.this_month.gained_monthly)} ${t('fin.perMonth')} · ${t('fin.lastMonthShort')}: ${f.joined.last_month.count}`} />
        <Kpi tone={net >= 0 ? 'green' : 'red'} icon={net >= 0 ? <FiTrendingUp /> : <FiTrendingDown />} label={t('fin.netChange')}
          value={`${net >= 0 ? '+' : '−'}${azn(Math.abs(net))}`} sub={t('fin.netChangeHint')} />
        <Kpi tone="amber" icon={<FiPercent />} label={t('fin.churn')} value={f.stopped.churn_rate_last_month != null ? `${f.stopped.churn_rate_last_month}%` : '—'} sub={t('fin.churnHint')} />
        <Kpi tone="green" icon={<FiClock />} label={t('fin.onTime')} value={f.on_time.rate != null ? `${f.on_time.rate}%` : '—'}
          sub={f.on_time.payments ? `${f.on_time.payments} ${t('dash.paymentsCount')} · ${t('fin.avgLate')} ${f.on_time.avg_lessons_late}` : t('fin.noData')} />
        <Kpi tone="blue" icon={<FiCalendar />} label={t('fin.dueSoon')} value={azn(f.due_soon.amount)} sub={`${f.due_soon.count} ${t('fin.dueSoonHint')}`} />
        <Kpi icon={<FiPause />} label={t('fin.paused')} value={f.paused.count} sub={`${azn(f.paused.monthly_fee)} ${t('fin.perMonth')} ${t('fin.onHold')}`} />
        <Kpi icon={<FiDollarSign />} label={t('fin.avgFee')} value={azn(f.avg_fee)} sub={`${t('fin.perStudentLast')}: ${azn(f.revenue_per_student_last_month)}`} />
        <Kpi icon={<FiUserMinus />} label={t('fin.formerAvg')} value={f.former.avg_months_stayed != null ? `${f.former.avg_months_stayed} ${t('fin.monthsShort')}` : '—'}
          sub={f.former.avg_total_paid != null ? `${t('fin.avgPaid')} ${azn(f.former.avg_total_paid)}` : t('fin.noData')} />
      </div>

      {(f.no_initial_payment > 0 || f.students_without_fee > 0) && (
        <div style={{ margin: '0 0 1rem', padding: '0.6rem 0.9rem', borderRadius: 8, background: 'var(--amber-bg)', color: 'var(--amber)', fontSize: '0.84rem', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <FiAlertCircle />
          {f.no_initial_payment > 0 && <span>{f.no_initial_payment} {t('fin.noInitial')}</span>}
          {f.students_without_fee > 0 && <span>· {f.students_without_fee} {t('fin.noFee')}</span>}
          <Link to="/students" style={{ marginLeft: 'auto', color: 'inherit', fontWeight: 700 }}>{t('nav.students')} →</Link>
        </div>
      )}

      <div className="dash-grid">
        <div className="card">
          <div className="card-header"><h2>{t('fin.revenueChart')}</h2><span className="badge slate">{t('fin.allTime')}: {azn(f.revenue.all_time)}</span></div>
          <div className="card-body"><RevenueBars months={f.revenue.months} /></div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div className="card">
            <div className="card-header"><h2>{t('fin.stoppedList')}</h2><span className="badge red">−{azn(f.stopped.last_month.lost_monthly + f.stopped.this_month.lost_monthly)} {t('fin.perMonth')}</span></div>
            <div style={{ padding: '0.25rem 0' }}>
              {[...f.stopped.this_month.students, ...f.stopped.last_month.students].length === 0
                ? <div className="card-body" style={{ color: 'var(--slate-400)', fontSize: '0.85rem' }}>{t('fin.noneStopped')}</div>
                : [...f.stopped.this_month.students, ...f.stopped.last_month.students].map((s, i) => (
                  <div key={s.id} style={{ display: 'flex', gap: 10, padding: '0.45rem 1.25rem', borderBottom: '1px solid var(--slate-100)', fontSize: '0.84rem' }}>
                    <span style={{ color: 'var(--slate-400)', width: 18 }}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: 600 }}>{s.name} {s.surname}</span>
                    <span style={{ color: 'var(--slate-400)' }}>{formatDate(s.deactivated_at)}</span>
                    <span style={{ color: 'var(--red)', fontWeight: 600, minWidth: 70, textAlign: 'right' }}>{s.monthly_fee ? `−${azn(s.monthly_fee)}` : '—'}</span>
                  </div>
                ))}
            </div>
          </div>
          <div className="card">
            <div className="card-header"><h2>{t('fin.topDebtors')}</h2><Link to="/students" className="btn btn-sm btn-outline">{t('ui.view_all')}</Link></div>
            <div style={{ padding: '0.25rem 0' }}>
              {f.outstanding.top.length === 0
                ? <div className="card-body" style={{ color: 'var(--slate-400)', fontSize: '0.85rem' }}>{t('fin.noDebt')}</div>
                : f.outstanding.top.map((d, i) => (
                  <div key={d.id} style={{ display: 'flex', gap: 10, padding: '0.45rem 1.25rem', borderBottom: '1px solid var(--slate-100)', fontSize: '0.84rem' }}>
                    <span style={{ color: 'var(--slate-400)', width: 18 }}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: 600 }}>{d.name} {d.surname}</span>
                    <span style={{ color: 'var(--slate-400)' }}>{d.months} {t('fin.monthsShort')} · {d.lessons} {t('students.lessons').toLowerCase()}</span>
                    <span style={{ color: 'var(--red)', fontWeight: 700, minWidth: 70, textAlign: 'right' }}>{azn(d.owed)}</span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
