import React, { useState, useEffect } from 'react';
import { FiDollarSign, FiTrash2, FiX, FiAlertTriangle, FiSearch } from 'react-icons/fi';
import { formatDate, formatTime, t } from '../i18n';
import api from '../api';

const toMs = (v) => new Date(String(v).includes(' ') && !String(v).endsWith('Z') ? String(v).replace(' ', 'T') + 'Z' : v).getTime();

// Two payments for the same student and amount within 30 minutes are almost
// always one payment saved twice; flag the later one.
function findDuplicates(payments) {
  const dup = new Set();
  const sorted = [...payments].sort((a, b) => toMs(a.confirmed_at) - toMs(b.confirmed_at));
  for (let i = 1; i < sorted.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      const gap = toMs(sorted[i].confirmed_at) - toMs(sorted[j].confirmed_at);
      if (gap > 30 * 60 * 1000) break;
      if (sorted[j].student_id === sorted[i].student_id && (sorted[j].amount || 0) === (sorted[i].amount || 0)) { dup.add(sorted[i].id); break; }
    }
  }
  return dup;
}

export default function Payments() {
  const [summary, setSummary] = useState({ paid: 0, due: 0, overdue: 0 });
  const [totals, setTotals] = useState(null);
  const [payments, setPayments] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [tab, setTab] = useState('history');
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState('');

  const load = () => {
    api.getPaymentSummary().then(setSummary);
    api.getPaymentTotals().then(setTotals);
    api.getPayments({}).then(setPayments);
    api.getPaymentReminders().then(setReminders);
  };
  useEffect(load, []);

  const duplicates = findDuplicates(payments);
  const q = search.trim().toLowerCase();
  const visible = q ? payments.filter(p => (p.student_name || '').toLowerCase().includes(q)) : payments;

  const confirmDelete = async () => {
    setBusy(true);
    try {
      await api.deletePayment(deleting.id);
      setFlash(`${t('pay.deleted')}: ${deleting.student_name} — ${deleting.amount || 0} AZN`);
      setTimeout(() => setFlash(''), 4000);
      setDeleting(null);
      load();
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  return (
    <>
      <div className="page-header"><h1>{t('payments.title')}</h1></div>
      <div className="page-body">
        <div className="stats-grid">
          <div className="stat-card primary">
            <div className="stat-label">{t('pay.incomeAll')}</div>
            <div className="stat-value">{totals ? totals.all_time.total : '…'} AZN</div>
            <div className="stat-sub">{totals ? totals.all_time.cnt : 0} {t('dash.paymentsCount')}</div>
          </div>
          <div className="stat-card green">
            <div className="stat-label">{t('dash.revenueThisMonth')}</div>
            <div className="stat-value">{totals ? totals.this_month.total : '…'} AZN</div>
            <div className="stat-sub">{totals ? totals.this_month.cnt : 0} {t('dash.paymentsCount')}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">{t('pay.lastMonth')}</div>
            <div className="stat-value">{totals ? totals.last_month.total : '…'} AZN</div>
            <div className="stat-sub">{totals ? totals.last_month.cnt : 0} {t('dash.paymentsCount')}</div>
          </div>
          <div className="stat-card green"><div className="stat-label">{t('ui.paid')}</div><div className="stat-value">{summary.paid}</div><div className="stat-sub">{t('students.count')}</div></div>
          <div className="stat-card amber"><div className="stat-label">{t('students.due')}</div><div className="stat-value">{summary.due}</div><div className="stat-sub">{t('students.count')}</div></div>
          <div className="stat-card red"><div className="stat-label">{t('ui.overdue')}</div><div className="stat-value">{summary.overdue}</div><div className="stat-sub">{t('students.count')}</div></div>
        </div>

        {flash && <div style={{ margin: '0 0 1rem', padding: '0.6rem 0.9rem', borderRadius: 8, background: 'var(--green-bg)', color: 'var(--green)', fontSize: '0.86rem' }}>{flash}</div>}
        {tab === 'history' && duplicates.size > 0 && (
          <div style={{ margin: '0 0 1rem', padding: '0.6rem 0.9rem', borderRadius: 8, background: 'var(--amber-bg)', color: 'var(--amber)', fontSize: '0.86rem', display: 'flex', gap: 8, alignItems: 'center' }}>
            <FiAlertTriangle /> {duplicates.size} {t('pay.dupWarning')}
          </div>
        )}

        <div className="filters-bar">
          <button className={`btn btn-sm ${tab === 'history' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('history')}>{t('ui.payment_history')}</button>
          <button className={`btn btn-sm ${tab === 'reminders' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('reminders')}>{t('ui.reminders_sent')}</button>
          {tab === 'history' && (
            <div style={{ position: 'relative', flex: '1 1 200px', maxWidth: 280 }}>
              <FiSearch style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)' }} />
              <input className="form-input" style={{ paddingLeft: 32, width: '100%' }} value={search} onChange={e => setSearch(e.target.value)} placeholder={t('students.search')} />
            </div>
          )}
        </div>

        <div className="card">
          <div className="table-wrap">
            {tab === 'history' ? (
              <table>
                <thead><tr><th>#</th><th>{t('ui.date')}</th><th>{t('ui.student')}</th><th>{t('ui.lessons')}</th><th>{t('ui.amount')}</th><th>{t('ui.notes')}</th><th></th></tr></thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr><td colSpan={7}><div className="empty-state"><FiDollarSign /><p>{t('ui.no_payment_history')}</p></div></td></tr>
                  ) : visible.map((p, i) => (
                    <tr key={p.id} style={duplicates.has(p.id) ? { background: 'var(--amber-bg)' } : undefined}>
                      <td style={{ color: 'var(--slate-400)' }}>{i + 1}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDate(p.confirmed_at)} <span style={{ color: 'var(--slate-400)', fontSize: '0.78rem' }}>{formatTime(p.confirmed_at)}</span></td>
                      <td>{p.student_name}{duplicates.has(p.id) && <> <span className="badge amber"><FiAlertTriangle /> {t('pay.possibleDup')}</span></>}</td>
                      <td>{p.lessons_covered}</td>
                      <td><strong>{p.amount || '—'}</strong></td>
                      <td>{p.notes || '—'}</td>
                      <td>
                        <button className="btn btn-sm btn-outline btn-icon" style={{ color: 'var(--red)' }} title={t('pay.delete')} onClick={() => setDeleting(p)}><FiTrash2 /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table>
                <thead><tr><th>{t('ui.date')}</th><th>{t('ui.student')}</th><th>{t('ui.reminder')}</th></tr></thead>
                <tbody>
                  {reminders.length === 0 ? (
                    <tr><td colSpan={3}><div className="empty-state"><p>{t('ui.no_reminders_sent')}</p></div></td></tr>
                  ) : reminders.map(r => (
                    <tr key={r.id}>
                      <td>{formatDate(r.sent_at)}</td>
                      <td>{r.student_name}</td>
                      <td><span className="badge amber">#{r.reminder_number}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {deleting && (
        <div className="modal-overlay" onClick={() => setDeleting(null)}>
          <div className="modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><h3>{t('pay.delete')}?</h3><button className="modal-close" onClick={() => setDeleting(null)}><FiX /></button></div>
            <div className="modal-body">
              <p><strong>{deleting.student_name}</strong> — {deleting.amount || 0} AZN, {formatDate(deleting.confirmed_at)} {formatTime(deleting.confirmed_at)}</p>
              <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>{t('pay.deleteHint')}</p>
              <div className="form-actions">
                <button className="btn btn-outline" onClick={() => setDeleting(null)}>{t('ui.cancel')}</button>
                <button className="btn btn-red" onClick={confirmDelete} disabled={busy}><FiTrash2 /> {busy ? '…' : t('pay.delete')}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
