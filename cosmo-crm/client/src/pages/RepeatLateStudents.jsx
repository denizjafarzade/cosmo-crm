import React from 'react';
import { FiDollarSign } from 'react-icons/fi';
import { t, formatDate } from '../i18n';

// Current students who paid 3+ lessons late for 3+ months in a row. The rows come
// from the server; paying and noting a reason reuse the Students page's own modals.
export default function RepeatLateStudents({ rows, onPay, onReason, onHistory }) {
  return (
    <>
      <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)', margin: '0 0 1rem' }}>{t('late3.hint')}</p>
      <div className="card">
        {!rows ? (
          <div className="card-body">{t('ui.loading')}</div>
        ) : rows.length === 0 ? (
          <div className="card-body" style={{ color: 'var(--slate-400)' }}>{t('late3.empty')}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('ui.name')}</th>
                  <th>{t('ui.group')}</th>
                  <th>{t('late3.months')}</th>
                  <th>{t('late3.detail')}</th>
                  <th>{t('ui.reason')}</th>
                  <th>{t('students.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s, i) => (
                  <tr key={s.id}>
                    <td style={{ color: 'var(--slate-400)' }}>{i + 1}</td>
                    <td>
                      <button type="button" onClick={() => onHistory(s)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'var(--primary)' }}>
                        <strong>{s.name} {s.surname}</strong>
                      </button>
                      <br /><span style={{ fontSize: '0.75rem', color: 'var(--slate-400)' }}>{s.whatsapp_number || s.parent_whatsapp}</span>
                    </td>
                    <td>{s.group_name || '—'}</td>
                    <td><span className="badge red">{s.late_months.length}</span></td>
                    <td style={{ fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
                      {s.late_months.map((m, i) => (
                        <div key={i}>
                          {m.paid_at ? formatDate(m.paid_at) : <strong style={{ color: 'var(--red)' }}>{t('late3.unpaid')}</strong>}
                          {' · '}{m.late} {t('late3.lessons')}
                        </div>
                      ))}
                    </td>
                    <td style={{ fontSize: '0.82rem' }}>{s.payment_excuse_reason || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        <button className="btn btn-sm btn-green" onClick={() => onPay(s)}><FiDollarSign /> {t('late3.pay')}</button>
                        <button className="btn btn-sm btn-outline" onClick={() => onReason(s)}>
                          {s.payment_excuse_reason ? t('students.editReason') : t('students.addReason')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
