import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FiCheck, FiClock, FiAlertCircle, FiSlash, FiPause, FiTrash2 } from 'react-icons/fi';
import api from '../api';
import { t, formatDate } from '../i18n';
import MonthCalendar, { todayLocal } from '../components/MonthCalendar';

// Attendance for the whole academy from one page:
//  - "By day": pick a date, see every lesson that day and mark students;
//    lessons that were never recorded can be recorded here, and absences for
//    lessons still to come are saved in advance.
//  - "Group by month": one group's month as a grid, editable cell by cell.

const STATES = ['present', 'excused', 'unexcused'];
const TONE = { present: 'green', excused: 'amber', unexcused: 'red' };
const label = (s) => ({ present: t('dashboard.present'), excused: t('dashboard.absentAllowed'), unexcused: t('dashboard.notAllowed') }[s]);

function StateButtons({ value, onChange, disabled }) {
  const colors = { present: 'var(--green)', excused: 'var(--amber)', unexcused: 'var(--red)' };
  return (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {STATES.map(s => (
        <button key={s} type="button" disabled={disabled} onClick={() => onChange(s)} style={{
          padding: '0.25rem 0.55rem', fontSize: '0.72rem', fontWeight: 600, borderRadius: 6, cursor: disabled ? 'default' : 'pointer',
          border: `1.5px solid ${value === s ? colors[s] : 'var(--slate-200)'}`,
          background: value === s ? colors[s] : 'transparent', color: value === s ? '#fff' : 'var(--slate-500)',
        }}>{label(s)}</button>
      ))}
    </div>
  );
}

function SlotCard({ slot, date, onSaved }) {
  const initial = Object.fromEntries(slot.students.map(s => [s.id, s.state]));
  const [marks, setMarks] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setMarks(Object.fromEntries(slot.students.map(s => [s.id, s.state]))); }, [slot]);

  const changed = slot.students.filter(s => marks[s.id] !== s.state);
  const absent = slot.students.filter(s => marks[s.id] !== 'present').length;
  const editable = slot.status !== 'cancelled';

  const save = async (create = false) => {
    setSaving(true); setError('');
    try {
      const send = create ? slot.students : changed;
      await api.setSlotAttendance({
        group_id: slot.group_id, date, slot_time: slot.extra ? null : slot.time,
        lesson_number: slot.status === 'recorded' ? slot.lesson_number : undefined,
        marks: Object.fromEntries(send.map(s => [s.id, marks[s.id]])), create,
      });
      onSaved();
    } catch (e) { setError(e.message); }
    setSaving(false);
  };

  const status = {
    recorded: <span className="badge green"><FiCheck /> {t('att.recorded')}{slot.lesson_number ? ` · #${slot.lesson_number}` : ''}</span>,
    upcoming: <span className="badge blue"><FiClock /> {t('att.upcoming')}</span>,
    missed: <span className="badge red"><FiAlertCircle /> {t('att.missed')}</span>,
    cancelled: <span className="badge slate" title={slot.cancel_reason || ''}><FiSlash /> {t('dashboard.cancelled')}</span>,
  }[slot.status];

  return (
    <div className="card" style={{ marginBottom: '1rem' }}>
      <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong style={{ fontSize: '1rem', fontVariantNumeric: 'tabular-nums' }}>{slot.time}</strong>
          <span style={{ fontWeight: 700 }}>{slot.group_name}</span>
          {slot.coach_name && <span style={{ fontSize: '0.78rem', color: 'var(--slate-400)' }}>{slot.coach_name}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>{slot.students.length - absent} {t('dashboard.presentCount')} · {absent} {t('dashboard.absentCount')}</span>
          {status}
        </div>
      </div>
      <div className="card-body" style={{ paddingTop: '0.75rem' }}>
        {slot.status === 'upcoming' && <p style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: 0 }}>{t('att.upcomingHint')}</p>}
        {slot.status === 'missed' && <p style={{ fontSize: '0.8rem', color: 'var(--red)', marginTop: 0 }}>{t('att.missedHint')}</p>}
        {slot.students.length === 0 ? <p style={{ color: 'var(--slate-400)', fontSize: '0.85rem' }}>{t('ui.no_students_in_this_group')}</p> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {slot.students.map((s, i) => (
              <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '0.35rem 0', borderBottom: '1px solid var(--slate-100)' }}>
                <span style={{ width: 22, color: 'var(--slate-400)', fontSize: '0.78rem' }}>{i + 1}</span>
                <span style={{ flex: '1 1 160px', fontWeight: 600, fontSize: '0.86rem' }}>
                  {s.name} {s.surname}
                  {s.suspended && <span className="badge blue" style={{ marginLeft: 6 }}>{t('ui.suspended')}</span>}
                  {s.planned && <span className="badge slate" style={{ marginLeft: 6 }}>{t('att.plannedTag')}</span>}
                </span>
                <StateButtons value={marks[s.id]} disabled={!editable} onChange={v => setMarks(m => ({ ...m, [s.id]: v }))} />
              </div>
            ))}
          </div>
        )}
        {error && <p style={{ color: 'var(--red)', fontSize: '0.84rem' }}>{error}</p>}
        {editable && slot.students.length > 0 && (
          <div className="form-actions" style={{ marginBottom: 0 }}>
            {slot.status === 'missed' ? (
              <button className="btn btn-primary" disabled={saving} onClick={() => save(true)}><FiCheck /> {saving ? '…' : t('att.recordLesson')}</button>
            ) : (
              <button className="btn btn-primary" disabled={saving || changed.length === 0} onClick={() => save(false)}>
                <FiCheck /> {saving ? '…' : changed.length ? `${t('ui.save')} (${changed.length})` : t('att.noChanges')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ByDay({ initialDate }) {
  const [date, setDate] = useState(initialDate || todayLocal());
  const [month, setMonth] = useState((initialDate || todayLocal()).slice(0, 7));
  const [summary, setSummary] = useState(null);
  const [day, setDay] = useState(null);

  const loadMonth = useCallback(() => api.attendanceMonth(month).then(setSummary).catch(() => setSummary(null)), [month]);
  const loadDay = useCallback(() => { setDay(null); api.attendanceDay(date).then(setDay); }, [date]);
  useEffect(() => { loadMonth(); }, [loadMonth]);
  useEffect(() => { loadDay(); }, [loadDay]);

  const describe = (d) => {
    const s = summary && summary.days[d];
    if (!s || (!s.scheduled && !s.recorded)) return { tone: null };
    const title = `${s.recorded} ${t('att.recorded').toLowerCase()} · ${s.absences} ${t('dashboard.absentCount')}${s.missed ? ` · ${s.missed} ${t('att.missed').toLowerCase()}` : ''}`;
    if (s.missed) return { tone: 'red', label: s.missed, title };
    if (s.recorded) return { tone: s.absences ? 'amber' : 'green', label: s.absences || undefined, title };
    if (s.cancelled && s.cancelled === s.scheduled) return { tone: 'slate', title };
    return { tone: d > (summary.today || todayLocal()) ? 'blue' : null, title };
  };

  return (
    <div className="dash-grid" style={{ alignItems: 'start' }}>
      <div>
        {!day ? <div className="card"><div className="card-body">{t('ui.loading')}</div></div>
          : day.slots.length === 0 ? <div className="card"><div className="card-body" style={{ color: 'var(--slate-400)' }}>{t('att.noLessons')} {formatDate(date)}.</div></div>
          : day.slots.map((s, i) => <SlotCard key={`${s.group_id}-${s.time}-${i}`} slot={s} date={date} onSaved={() => { loadDay(); loadMonth(); }} />)}
      </div>
      <div className="card" style={{ position: 'sticky', top: 16 }}>
        <div className="card-body">
          <MonthCalendar month={month} onMonthChange={setMonth} describe={describe} selected={date} onSelect={(d) => setDate(d)} />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: '0.72rem', color: 'var(--slate-500)', marginTop: 12 }}>
            <span><span className="badge green">●</span> {t('att.legendAll')}</span>
            <span><span className="badge amber">●</span> {t('att.legendAbsences')}</span>
            <span><span className="badge red">●</span> {t('att.legendMissed')}</span>
            <span><span className="badge blue">●</span> {t('att.upcoming')}</span>
          </div>
          <div style={{ marginTop: 12, fontSize: '0.86rem' }}><strong>{formatDate(date)}</strong></div>
        </div>
      </div>
    </div>
  );
}

function GroupMonth() {
  const [groups, setGroups] = useState([]);
  const [groupId, setGroupId] = useState('');
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const [data, setData] = useState(null);
  const [savingCell, setSavingCell] = useState(null);

  useEffect(() => { api.getGroups().then(g => { setGroups(g); if (g[0]) setGroupId(String(g[0].id)); }); }, []);
  const load = useCallback(() => { if (groupId) api.attendanceMatrix(groupId, month).then(setData); }, [groupId, month]);
  useEffect(() => { load(); }, [load]);

  const cycle = async (student, cell) => {
    const next = STATES[(STATES.indexOf(cell.state) + 1) % STATES.length];
    setSavingCell(cell.row_id);
    try { await api.setStudentAbsence(student.id, { row_id: cell.row_id, state: next }); await load(); }
    catch (e) { alert(e.message); }
    setSavingCell(null);
  };

  const shift = (d) => { const [y, m] = month.split('-').map(Number); const n = new Date(y, m - 1 + d, 1); setMonth(`${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`); };

  return (
    <>
      <div className="filters-bar">
        <select className="form-input" value={groupId} onChange={e => setGroupId(e.target.value)}>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <button className="btn btn-sm btn-outline" onClick={() => shift(-1)}>‹</button>
        <input className="form-input" type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} style={{ maxWidth: 170 }} />
        <button className="btn btn-sm btn-outline" onClick={() => shift(1)}>›</button>
        <span style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>{t('att.matrixHint')}</span>
      </div>
      <div className="card">
        {!data ? <div className="card-body">{t('ui.loading')}</div>
          : data.lessons.length === 0 ? <div className="card-body" style={{ color: 'var(--slate-400)' }}>{t('att.noLessonsMonth')}</div>
          : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t('ui.name')}</th>
                    {data.lessons.map(l => (
                      <th key={l.lesson_number} style={{ textAlign: 'center', whiteSpace: 'nowrap', fontSize: '0.68rem' }}>
                        {l.date.slice(8)}.{l.date.slice(5, 7)}<br /><span style={{ fontWeight: 500 }}>{l.time} · #{l.lesson_number}</span>
                      </th>
                    ))}
                    <th style={{ textAlign: 'center' }}>✓</th>
                    <th style={{ textAlign: 'center' }}>{t('att.allowedShort')}</th>
                    <th style={{ textAlign: 'center' }}>{t('att.notAllowedShort')}</th>
                    <th style={{ textAlign: 'center' }}>%</th>
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((s, i) => (
                    <tr key={s.id} style={s.left ? { opacity: 0.55 } : undefined}>
                      <td style={{ color: 'var(--slate-400)' }}>{i + 1}</td>
                      <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{s.name} {s.surname}</td>
                      {data.lessons.map(l => {
                        const c = s.cells[l.lesson_number];
                        if (!c) return <td key={l.lesson_number} style={{ textAlign: 'center', color: 'var(--slate-300)' }}>—</td>;
                        return (
                          <td key={l.lesson_number} style={{ textAlign: 'center', padding: 4 }}>
                            <button type="button" title={`${label(c.state)} — ${t('att.clickToChange')}`} disabled={savingCell === c.row_id}
                              onClick={() => cycle(s, c)} className={`badge ${TONE[c.state]}`}
                              style={{ border: 'none', cursor: 'pointer', minWidth: 30, justifyContent: 'center' }}>
                              {c.state === 'present' ? '✓' : c.state === 'excused' ? t('att.allowedShort') : '✗'}
                            </button>
                          </td>
                        );
                      })}
                      <td style={{ textAlign: 'center', color: 'var(--green)', fontWeight: 600 }}>{s.present}</td>
                      <td style={{ textAlign: 'center', color: 'var(--amber)' }}>{s.excused}</td>
                      <td style={{ textAlign: 'center', color: 'var(--red)' }}>{s.unexcused}</td>
                      <td style={{ textAlign: 'center', fontWeight: 700 }}>{s.rate != null ? `${s.rate}%` : '—'}</td>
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

// Academy-wide pauses (holidays, breaks): every lesson of every group stops
// between two dates. Nothing is recorded or counted on those days.
function Pauses() {
  const [list, setList] = useState(null);
  const [form, setForm] = useState({ start_date: todayLocal(), end_date: todayLocal(), reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api.getPauses().then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);

  const add = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try { await api.createPause(form); setForm(f => ({ ...f, reason: '' })); load(); }
    catch (err) { setError(err.message); }
    setBusy(false);
  };
  const remove = async (p) => {
    if (!window.confirm(`${t('pause.removeConfirm')} ${formatDate(p.start_date)} – ${formatDate(p.end_date)}?`)) return;
    await api.deletePause(p.id); load();
  };
  const today = todayLocal();
  const status = (p) => p.end_date < today ? ['slate', t('pause.past')] : p.start_date > today ? ['blue', t('pause.upcoming')] : ['amber', t('pause.active')];

  return (
    <div className="dash-grid" style={{ alignItems: 'start' }}>
      <div className="card">
        <div className="card-header"><h2>{t('pause.list')}</h2></div>
        {!list ? <div className="card-body">{t('ui.loading')}</div>
          : list.length === 0 ? <div className="card-body" style={{ color: 'var(--slate-400)' }}>{t('pause.none')}</div>
          : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>#</th><th>{t('pause.from')}</th><th>{t('pause.to')}</th><th>{t('pause.reason')}</th><th></th><th></th></tr></thead>
                <tbody>
                  {list.map((p, i) => {
                    const [tone, label] = status(p);
                    return (
                      <tr key={p.id}>
                        <td style={{ color: 'var(--slate-400)' }}>{i + 1}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(p.start_date)}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(p.end_date)}</td>
                        <td>{p.reason || '—'}</td>
                        <td><span className={`badge ${tone}`}>{label}</span></td>
                        <td><button className="btn btn-sm btn-outline btn-icon" style={{ color: 'var(--red)' }} title={t('pause.remove')} onClick={() => remove(p)}><FiTrash2 /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </div>
      <form className="card" onSubmit={add}>
        <div className="card-header"><h2><FiPause style={{ verticalAlign: '-2px', marginRight: 6 }} />{t('pause.new')}</h2></div>
        <div className="card-body">
          <p style={{ fontSize: '0.82rem', color: 'var(--slate-500)', marginTop: 0 }}>{t('pause.hint')}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0 12px' }}>
            <div className="form-group"><label>{t('pause.from')}</label><input className="form-input" style={{ width: '100%', minWidth: 0 }} type="date" required value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value, end_date: f.end_date < e.target.value ? e.target.value : f.end_date }))} /></div>
            <div className="form-group"><label>{t('pause.to')}</label><input className="form-input" style={{ width: '100%', minWidth: 0 }} type="date" required min={form.start_date} value={form.end_date} onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))} /></div>
          </div>
          <div className="form-group"><label>{t('pause.reason')}</label><input className="form-input" value={form.reason} maxLength={200} placeholder={t('pause.reasonPh')} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} /></div>
          {error && <p style={{ color: 'var(--red)', fontSize: '0.84rem' }}>{error}</p>}
          <div className="form-actions" style={{ marginBottom: 0 }}>
            <button className="btn btn-primary" disabled={busy}><FiPause /> {busy ? '…' : t('pause.add')}</button>
          </div>
        </div>
      </form>
    </div>
  );
}

export default function Attendance() {
  const [params] = useSearchParams();
  const [view, setView] = useState('day');
  return (
    <>
      <div className="page-header"><h1>{t('att.title')}</h1></div>
      <div className="page-body">
        <div style={{ display: 'flex', gap: 6, marginBottom: '1rem' }}>
          <button className={`btn btn-sm ${view === 'day' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setView('day')}>{t('att.byDay')}</button>
          <button className={`btn btn-sm ${view === 'group' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setView('group')}>{t('att.byGroup')}</button>
          <button className={`btn btn-sm ${view === 'pause' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setView('pause')}><FiPause /> {t('pause.tab')}</button>
        </div>
        {view === 'day' ? <ByDay initialDate={params.get('date')} /> : view === 'group' ? <GroupMonth /> : <Pauses />}
      </div>
    </>
  );
}
