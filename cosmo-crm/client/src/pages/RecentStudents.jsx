import React, { useEffect, useState } from 'react';
import { FiDollarSign, FiAlertCircle } from 'react-icons/fi';
import api from '../api';
import { t, formatDate } from '../i18n';

// Students added in the last 3 months, newest first, current and former.
// Also where a missing enrolment payment shows up and can be recorded.
export default function RecentStudents({ onHistory, onChanged }) {
  const [rows, setRows] = useState(null);
  const [payFor, setPayFor] = useState(null);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');

  const load = () => api.recentStudents(90).then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, []);

  const savePayment = async () => {
    setError('');
    try {
      await api.recordInitialPayment(payFor.id, amount);
      setPayFor(null); load(); onChanged && onChanged();
    } catch (e) { setError(e.message); }
  };

  const missing = rows ? rows.filter(s => s.active && !s.payment_count).length : 0;

  return (
    <>
      <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)', margin: '0 0 1rem' }}>
        {t('recent.hint')}
        {missing > 0 && <> <strong style={{ color: 'var(--red)' }}>{missing} {t('recent.missingCount')}</strong></>}
      </p>
      <div className="card">
        {!rows ? <div className="card-body">{t('ui.loading')}</div>
          : rows.length === 0 ? <div className="card-body" style={{ color: 'var(--slate-400)' }}>{t('recent.empty')}</div>
          : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t('ui.name')}</th>
                    <th>{t('recent.joined')}</th>
                    <th>{t('ui.group')}</th>
                    <th>{t('students.fee')}</th>
                    <th>{t('recent.firstPayment')}</th>
                    <th style={{ textAlign: 'center' }}>{t('former.attended')}</th>
                    <th style={{ textAlign: 'center' }}>{t('former.absentShort')}</th>
                    <th style={{ textAlign: 'right' }}>{t('former.totalPaid')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s, i) => (
                    <tr key={s.id} style={!s.active ? { opacity: 0.6 } : undefined}>
                      <td style={{ color: 'var(--slate-400)' }}>{i + 1}</td>
                      <td>
                        <button type="button" onClick={() => onHistory(s)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'var(--primary)' }}>
                          <strong>{s.name} {s.surname}</strong>
                        </button>
                        {!s.active && <> <span className="badge slate">{t('recent.stopped')}</span></>}
                        <br /><span style={{ fontSize: '0.75rem', color: 'var(--slate-400)' }}>{s.whatsapp_number || s.parent_whatsapp}</span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDate(s.created_at)}</td>
                      <td>{s.group_name || s.last_group_name || <span className="badge amber">{t('students.queue')}</span>}</td>
                      <td>{s.monthly_fee != null ? `${s.monthly_fee} AZN` : '—'}</td>
                      <td>
                        {s.payment_count > 0
                          ? <span className="badge green">{t('ui.paid')}</span>
                          : (
                            <>
                              <span className="badge red"><FiAlertCircle /> {t('recent.notRecorded')}</span>
                              {s.active ? (
                                <><br /><button className="btn btn-sm btn-green" style={{ marginTop: 4, fontSize: '0.7rem' }}
                                  onClick={() => { setPayFor(s); setAmount(s.monthly_fee ?? ''); setError(''); }}>
                                  <FiDollarSign /> {t('recent.record')}
                                </button></>
                              ) : null}
                            </>
                          )}
                      </td>
                      <td style={{ textAlign: 'center', color: 'var(--green)', fontWeight: 600 }}>{s.attended}</td>
                      <td style={{ textAlign: 'center', color: s.absent_count ? 'var(--red)' : 'var(--slate-300)' }}>{s.absent_count}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{s.total_paid ? `${s.total_paid} AZN` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>

      {payFor && (
        <div className="modal-overlay" onClick={() => setPayFor(null)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><h3>{t('recent.record')} — {payFor.name} {payFor.surname}</h3></div>
            <div className="modal-body">
              <p style={{ fontSize: '0.84rem', color: 'var(--slate-500)', marginTop: 0 }}>{t('recent.recordHint')} {formatDate(payFor.created_at)}.</p>
              {error && <p style={{ color: 'var(--red)', fontSize: '0.84rem' }}>{error}</p>}
              <div className="form-group">
                <label>{t('ui.amount')} (AZN)</label>
                <input className="form-input" type="number" min="1" value={amount} onChange={e => setAmount(e.target.value)} autoFocus />
              </div>
              <div className="form-actions">
                <button className="btn btn-outline" onClick={() => setPayFor(null)}>{t('ui.cancel')}</button>
                <button className="btn btn-green" onClick={savePayment} disabled={!(Number(amount) > 0)}><FiDollarSign /> {t('ui.save')}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
