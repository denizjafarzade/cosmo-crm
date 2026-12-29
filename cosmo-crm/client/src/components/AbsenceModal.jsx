import React, { useEffect, useState } from 'react';
import { FiX, FiCheck, FiCalendar } from 'react-icons/fi';
import api from '../api';
import { t, formatDate } from '../i18n';
import MonthCalendar, { todayLocal } from './MonthCalendar';

// "Absent" for one student: pick the lesson (last, the one before it, the
// next one, or any date on a calendar), then say whether the absence was
// allowed. A lesson still to come stores the absence and applies it when
// the lesson is recorded.

const STATE_TONE = { present: 'green', excused: 'amber', unexcused: 'red' };

function StateBadge({ state, planned }) {
  const cls = { present: 'green', excused: 'amber', unexcused: 'red' }[state];
  const label = { present: t('dashboard.present'), excused: t('dashboard.absentAllowed'), unexcused: t('dashboard.notAllowed') }[state];
  if (planned && state === 'present') return <span className="badge slate">{t('abs.notMarked')}</span>;
  return <span className={`badge ${cls}`}>{label}</span>;
}

export default function AbsenceModal({ student, onClose, onDone }) {
  const [opts, setOpts] = useState(null);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState(null); // a lesson entry (recorded or upcoming)
  const [picking, setPicking] = useState(false);
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const [pickedDate, setPickedDate] = useState(null);
  const [state, setState] = useState('excused');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.studentAbsenceOptions(student.id).then(setOpts).catch(e => setError(e.message));
  }, [student.id]);

  const pick = (entry) => {
    setChoice(entry);
    // Default to the opposite of what is recorded, which is the usual intent.
    setState(entry.state === 'present' ? 'excused' : entry.state);
  };

  const save = async () => {
    setSaving(true); setError('');
    try {
      const body = choice.row_id ? { row_id: choice.row_id, state } : { date: choice.date, slot_time: choice.time, group_id: choice.group_id, state };
      await api.setStudentAbsence(student.id, body);
      onDone();
    } catch (e) { setError(e.message); setSaving(false); }
  };

  const entriesOn = (date) => {
    if (!opts) return [];
    return [...opts.lessons.filter(l => l.date === date), ...opts.upcoming.filter(u => u.date === date).map(u => ({ ...u, upcoming: true }))];
  };

  const describe = (date) => {
    const list = entriesOn(date);
    if (!list.length) return { disabled: true };
    const worst = list.find(l => l.state === 'unexcused') || list.find(l => l.state === 'excused') || list[0];
    return {
      tone: list.every(l => l.upcoming) && worst.state === 'present' ? 'blue' : STATE_TONE[worst.state],
      label: list.length > 1 ? list.length : undefined,
    };
  };

  const same = (a, b) => !!a && !!b && (a.row_id ? a.row_id === b.row_id : !b.row_id && a.date === b.date && a.time === b.time);
  const Option = ({ title, entry, upcoming }) => (
    <button type="button" disabled={!entry} onClick={() => { setPicking(false); pick({ ...entry, upcoming }); }}
      style={{
        display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', font: 'inherit',
        padding: '0.65rem 0.8rem', borderRadius: 8, cursor: entry ? 'pointer' : 'default', marginBottom: 6,
        background: same(choice, entry) ? 'var(--primary-bg)' : 'var(--white)',
        border: `1.5px solid ${same(choice, entry) ? 'var(--primary)' : 'var(--slate-200)'}`,
        opacity: entry ? 1 : 0.5,
      }}>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{title}</div>
        <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>
          {entry ? `${formatDate(entry.date)} · ${entry.time}${entry.lesson_number ? ` · ${t('dashboard.lesson')} #${entry.lesson_number}` : ''}` : t('abs.none')}
        </div>
      </div>
      {entry && <StateBadge state={entry.state} planned={upcoming} />}
    </button>
  );

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{t('abs.title')} — {student.name} {student.surname}</h3>
          <button className="modal-close" onClick={onClose}><FiX /></button>
        </div>
        <div className="modal-body">
          {error && <div style={{ background: 'var(--red-bg)', color: 'var(--red)', padding: '0.5rem 0.75rem', borderRadius: 8, fontSize: '0.84rem', marginBottom: 10 }}>{error}</div>}
          {!opts ? (!error && t('ui.loading')) : (
            <>
              <p style={{ fontSize: '0.82rem', color: 'var(--slate-500)', marginTop: 0 }}>{t('abs.hint')}</p>
              <Option title={t('abs.last')} entry={opts.last} />
              <Option title={t('abs.beforeLast')} entry={opts.before_last} />
              <Option title={t('abs.next')} entry={opts.next} upcoming />
              <button type="button" className="btn btn-outline btn-sm" style={{ width: '100%', justifyContent: 'center', marginBottom: 6 }}
                onClick={() => { setPicking(p => !p); setPickedDate(null); }}>
                <FiCalendar /> {t('abs.pickDate')}
              </button>

              {picking && (
                <div style={{ border: '1px solid var(--slate-200)', borderRadius: 10, padding: '0.75rem', margin: '6px 0 10px' }}>
                  <MonthCalendar compact month={month} onMonthChange={setMonth} describe={describe}
                    selected={pickedDate} onSelect={(d) => {
                      setPickedDate(d);
                      const list = entriesOn(d);
                      if (list.length === 1) pick(list[0]);
                      else setChoice(null);
                    }} />
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: '0.7rem', color: 'var(--slate-500)', marginTop: 8 }}>
                    <span><span className="badge green">●</span> {t('dashboard.present')}</span>
                    <span><span className="badge amber">●</span> {t('dashboard.absentAllowed')}</span>
                    <span><span className="badge red">●</span> {t('dashboard.notAllowed')}</span>
                    <span><span className="badge blue">●</span> {t('abs.upcoming')}</span>
                  </div>
                  {pickedDate && entriesOn(pickedDate).length > 1 && (
                    <div style={{ marginTop: 8 }}>
                      {entriesOn(pickedDate).map((e, i) => (
                        <Option key={i} title={`${e.group_name || student.group_name || ''} ${e.time}`} entry={e} upcoming={e.upcoming} />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {choice && (
                <div style={{ borderTop: '1px solid var(--slate-100)', paddingTop: 12, marginTop: 6 }}>
                  <div style={{ fontSize: '0.84rem', marginBottom: 8 }}>
                    <strong>{formatDate(choice.date)} · {choice.time}</strong>
                    {choice.upcoming && <span style={{ color: 'var(--slate-500)' }}> — {t('abs.futureNote')}</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                    {[['excused', 'btn-amber', t('dashboard.absentAllowed')], ['unexcused', 'btn-red', t('dashboard.notAllowed')], ['present', 'btn-green', choice.upcoming ? t('abs.clear') : t('dashboard.present')]].map(([v, cls, label]) => (
                      <button key={v} type="button" className={`btn btn-sm ${state === v ? cls : 'btn-outline'}`} onClick={() => setState(v)}>{label}</button>
                    ))}
                  </div>
                  <div className="form-actions" style={{ margin: 0 }}>
                    <button className="btn btn-outline" onClick={onClose}>{t('ui.cancel')}</button>
                    <button className="btn btn-primary" onClick={save} disabled={saving}><FiCheck /> {saving ? '…' : t('ui.save')}</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
