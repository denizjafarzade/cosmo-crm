import React, { useState, useEffect } from 'react';
import { FiSearch, FiRotateCcw, FiX, FiCheck, FiClock } from 'react-icons/fi';
import { t, formatDate } from '../i18n';
import api from '../api';

// Archive of students who are no longer taught. Their rows were always kept
// (deactivation is a soft delete); this is the view that makes them readable:
// when they studied, how much they attended, what they paid, and a way back.

const levelLabel = (level) => t(`lvl.${level}`) || level;

function Summary({ label, value, color }) {
  return (
    <div style={{
      flex: '1 1 110px', minWidth: 0, padding: '0.6rem 0.75rem', borderRadius: 9,
      background: 'var(--slate-50)', border: '1px solid var(--slate-200)',
    }}>
      <div style={{ fontSize: '0.64rem', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 700, color: 'var(--slate-400)' }}>{label}</div>
      <div style={{ fontSize: '1.1rem', fontWeight: 700, color: color || 'var(--slate-700)', marginTop: 2 }}>{value}</div>
    </div>
  );
}

function HistoryModal({ studentId, onClose, onReactivated }) {
  const [h, setH] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.studentHistory(studentId).then(setH).catch(() => onClose()); }, [studentId]);

  const reactivate = async () => {
    if (!window.confirm(t('former.reactivateConfirm'))) return;
    setBusy(true);
    try { await api.reactivateStudent(studentId); onReactivated(); }
    catch (e) { alert(e.message); setBusy(false); }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 640 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{h ? `${h.student.name} ${h.student.surname || ''}` : '…'}</h3>
          <button className="modal-close" onClick={onClose}><FiX /></button>
        </div>
        <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          {!h ? t('ui.loading') : (
            <>
              <div style={{ fontSize: '0.84rem', color: 'var(--slate-500)', marginBottom: '0.9rem', lineHeight: 1.6 }}>
                {h.student.last_group_name && <div>{t('former.lastGroup')}: <strong>{h.student.last_group_name}</strong></div>}
                {h.student.level && <div>{t('ui.level')}: {levelLabel(h.student.level)}</div>}
                {(h.student.whatsapp_number || h.student.parent_whatsapp) && (
                  <div>📞 {h.student.whatsapp_number || '—'}{h.student.parent_whatsapp ? ` · ${t('former.parent')}: ${h.student.parent_whatsapp}` : ''}</div>
                )}
                <div>
                  {t('former.period')}: {h.summary.first_lesson ? formatDate(h.summary.first_lesson) : formatDate(h.summary.joined_at)}
                  {' → '}
                  {h.summary.left_at
                    ? formatDate(h.summary.left_at)
                    : h.summary.last_lesson
                      ? <>{formatDate(h.summary.last_lesson)} <span style={{ color: 'var(--slate-400)' }}>({t('former.lastLessonNote')})</span></>
                      : '—'}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: '1.1rem' }}>
                <Summary label={t('former.attended')} value={h.summary.attended} color="var(--green)" />
                <Summary label={t('former.absentExcused')} value={h.summary.absent_excused} color="var(--amber)" />
                <Summary label={t('former.absentUnexcused')} value={h.summary.absent_unexcused} color="var(--red)" />
                <Summary label={t('former.totalPaid')} value={`${h.summary.total_paid} AZN`} />
              </div>

              <h4 style={{ fontSize: '0.86rem', margin: '0 0 0.5rem' }}>{t('former.lessons')} ({h.lessons.length})</h4>
              {h.lessons.length === 0 ? (
                <p style={{ fontSize: '0.84rem', color: 'var(--slate-400)', marginTop: 0 }}>{t('former.noLessons')}</p>
              ) : (
                <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--slate-200)', borderRadius: 8, marginBottom: '1.1rem' }}>
                  {h.lessons.map(l => (
                    <div key={l.id} style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '0.45rem 0.75rem',
                      borderBottom: '1px solid var(--slate-100)', fontSize: '0.82rem',
                    }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                        background: !l.absent ? 'var(--green)' : l.is_excused ? 'var(--amber)' : 'var(--red)' }} />
                      <span style={{ flex: 1 }}>{formatDate(l.occurred_at)}{l.slot_time ? ` · ${l.slot_time}` : ''}</span>
                      <span style={{ color: 'var(--slate-400)' }}>{l.group_name || ''}{l.lesson_number ? ` #${l.lesson_number}` : ''}</span>
                      <span style={{ minWidth: 92, textAlign: 'right', color: !l.absent ? 'var(--green)' : l.is_excused ? 'var(--amber)' : 'var(--red)' }}>
                        {!l.absent ? t('dashboard.present') : l.is_excused ? t('dashboard.absentAllowed') : t('dashboard.notAllowed')}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <h4 style={{ fontSize: '0.86rem', margin: '0 0 0.5rem' }}>{t('former.payments')} ({h.payments.length})</h4>
              {h.payments.length === 0 ? (
                <p style={{ fontSize: '0.84rem', color: 'var(--slate-400)', marginTop: 0 }}>{t('former.noPayments')}</p>
              ) : (
                <div style={{ border: '1px solid var(--slate-200)', borderRadius: 8 }}>
                  {h.payments.map(p => (
                    <div key={p.id} style={{
                      display: 'flex', justifyContent: 'space-between', gap: 10, padding: '0.45rem 0.75rem',
                      borderBottom: '1px solid var(--slate-100)', fontSize: '0.82rem',
                    }}>
                      <span>{formatDate(p.confirmed_at)}</span>
                      <span style={{ color: 'var(--slate-400)', flex: 1, textAlign: 'center' }}>{p.notes || ''}</span>
                      <strong>{p.amount} AZN</strong>
                    </div>
                  ))}
                </div>
              )}

              {!h.student.active && (
                <div className="form-actions" style={{ marginTop: '1.25rem', marginBottom: 0 }}>
                  <button className="btn btn-primary" onClick={reactivate} disabled={busy}>
                    <FiRotateCcw /> {busy ? '…' : t('former.reactivate')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function FormerStudents({ onReactivated }) {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState(null);
  const [flash, setFlash] = useState('');

  const load = (query = q) => api.formerStudents(query).then(setRows).catch(() => setRows([]));
  useEffect(() => { load(''); }, []);
  // Debounced search: wait for a pause in typing before asking the server.
  useEffect(() => { const id = setTimeout(() => load(q), 250); return () => clearTimeout(id); }, [q]);

  const afterReactivate = () => {
    setOpenId(null);
    setFlash(t('former.reactivated'));
    setTimeout(() => setFlash(''), 3500);
    load();
    onReactivated && onReactivated();
  };

  return (
    <>
      <div className="filters-bar">
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360 }}>
          <FiSearch style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)' }} />
          <input className="form-input" style={{ paddingLeft: 32 }} value={q} onChange={e => setQ(e.target.value)}
            placeholder={t('former.search')} />
        </div>
        {rows && <span style={{ fontSize: '0.82rem', color: 'var(--slate-400)', alignSelf: 'center' }}>{rows.length} {t('former.count')}</span>}
      </div>

      {flash && (
        <div style={{ margin: '0 0 1rem', padding: '0.6rem 0.9rem', borderRadius: 8, background: 'var(--green-bg)', color: 'var(--green)', fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <FiCheck /> {flash}
        </div>
      )}

      <div className="card">
        {!rows ? (
          <div className="card-body">{t('ui.loading')}</div>
        ) : rows.length === 0 ? (
          <div className="card-body" style={{ color: 'var(--slate-400)' }}>{q ? t('former.noMatch') : t('former.empty')}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('ui.name')}</th>
                  <th>{t('former.lastGroup')}</th>
                  <th>{t('former.period')}</th>
                  <th style={{ textAlign: 'center' }}>{t('former.attended')}</th>
                  <th style={{ textAlign: 'center' }}>{t('former.absentShort')}</th>
                  <th style={{ textAlign: 'right' }}>{t('former.totalPaid')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s, i) => (
                  <tr key={s.id} onClick={() => setOpenId(s.id)} style={{ cursor: 'pointer' }}>
                    <td style={{ color: 'var(--slate-400)' }}>{i + 1}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{s.name} {s.surname || ''}</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--slate-400)' }}>{s.whatsapp_number || s.parent_whatsapp || ''}</div>
                    </td>
                    <td>{s.last_group_name || <span style={{ color: 'var(--slate-300)' }}>—</span>}</td>
                    <td style={{ fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
                      {s.first_lesson ? formatDate(s.first_lesson) : formatDate(s.created_at)}
                      {' → '}
                      {s.deactivated_at
                        ? formatDate(s.deactivated_at)
                        : s.last_lesson
                          ? <span title={t('former.lastLessonNote')}><FiClock style={{ verticalAlign: '-2px', marginRight: 3, opacity: 0.5 }} />{formatDate(s.last_lesson)}</span>
                          : '—'}
                    </td>
                    <td style={{ textAlign: 'center', fontWeight: 600, color: 'var(--green)' }}>{s.attended}</td>
                    <td style={{ textAlign: 'center', color: s.absent ? 'var(--red)' : 'var(--slate-300)' }}>{s.absent}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{s.total_paid ? `${s.total_paid} AZN` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {openId && <HistoryModal studentId={openId} onClose={() => setOpenId(null)} onReactivated={afterReactivate} />}
    </>
  );
}
