import React, { useState, useEffect, useCallback } from 'react';
import { FiPlus, FiEdit2, FiTrash2, FiDollarSign, FiX, FiCalendar, FiRefreshCw, FiUserX, FiSearch, FiPause, FiPlay } from 'react-icons/fi';
import { t } from '../i18n';
import api from '../api';
import AttendanceCalendar from './AttendanceCalendar';
import FormerStudents from './FormerStudents';
import RepeatLateStudents from './RepeatLateStudents';
import RecentStudents from './RecentStudents';
import AbsenceModal from '../components/AbsenceModal';

// Level keys stored in the database. 'beginner', 'intermediate', 'advanced' are the
// original values kept as-is for backward compatibility with existing student records.
const LEVELS = ['new_to_chess', 'beginner', 'intermediate', 'advanced', 'expert', 'not_sure'];
const levelLabel = (level) => t(`lvl.${level}`) || level;
// Official chess federation category/title, separate from the informal skill
// Level above — most students have none yet and earn these through
// tournaments, so the list is ordered low to high with an empty "none" option.
const CHESS_CATEGORIES = ['iii', 'ii', 'i', 'candidate', 'master', 'im', 'gm'];
const categoryLabel = (cat) => t(`cat.${cat}`) || cat;
const EMPTY = { name: '', surname: '', whatsapp_number: '', parent_whatsapp: '', level: 'beginner', fide_rating: '', coach_id: '', group_id: '', notes: '', birth_date: '', sector: '', chess_platform: '', chess_username: '', monthly_fee: '', chess_category: '', lessons_per_cycle: '', extra_group_ids: [] };
const SECTORS = () => ({ az: t('sec.az'), ru: t('sec.ru'), en: t('sec.en'), tr: t('sec.tr') });
// Lessons per payment cycle; replaced by the value in Settings once loaded.
let PAYMENT_CYCLE = 8;

// How far past the payment cycle a student is, and how severe that is.
//  - overdue > 4 with no recorded reason -> red (offer to remove from the list)
//  - overdue > 0 -> orange
// A student's own cycle (4 for once a week) or the academy's.
const cycleOf = (s) => (s && s.lessons_per_cycle > 0 ? s.lessons_per_cycle : PAYMENT_CYCLE);
const idList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(Number).filter(Boolean);

function paymentSeverity(s) {
  const over = (s.lessons_since_payment || 0) - cycleOf(s);
  if (over <= 0) return { level: 'ok', over: 0 };
  const hasReason = !!(s.payment_excuse_reason && s.payment_excuse_reason.trim());
  if (over > 4 && !hasReason) return { level: 'critical', over, hasReason };
  return { level: 'late', over, hasReason };
}

export default function Students() {
  const [students, setStudents] = useState([]);
  const [groups, setGroups] = useState([]);
  const [coaches, setCoaches] = useState([]);
  const [filters, setFilters] = useState({ level: '', group_id: '', payment_status: '' });
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null); // null | 'add' | 'edit' | 'pay'
  const [form, setForm] = useState(EMPTY);
  const [editId, setEditId] = useState(null);
  const [payForm, setPayForm] = useState({ amount: '', notes: '' });
  const [historyStudent, setHistoryStudent] = useState(null); // { student, payments }
  const [calendarStudent, setCalendarStudent] = useState(null);
  const [reasonFor, setReasonFor] = useState(null);
  const [reasonText, setReasonText] = useState('');
  const [removeFor, setRemoveFor] = useState(null);
  const [refreshingId, setRefreshingId] = useState(null);
  const [adjustingId, setAdjustingId] = useState(null);
  const [view, setView] = useState('active'); // 'active' | 'recent' | 'late' | 'former'
  const [absenceFor, setAbsenceFor] = useState(null);
  const [repeatLate, setRepeatLate] = useState(null);
  const [suspendFor, setSuspendFor] = useState(null);
  const [suspendLessons, setSuspendLessons] = useState(4);
  const [suspendIndefinite, setSuspendIndefinite] = useState(false);

  // Suspension is tracked against the STUDENT's own group, so pausing only
  // makes sense for a student who's actually placed in one.
  const isPaused = (s) => s.suspended_until_lesson != null && s.group_current_lesson != null && s.group_current_lesson < s.suspended_until_lesson;
  const openSuspend = (s) => { setSuspendLessons(4); setSuspendIndefinite(false); setSuspendFor(s); };
  const doSuspend = async () => {
    await api.suspendStudent(suspendFor.group_id, suspendFor.id, suspendLessons, suspendIndefinite);
    setSuspendFor(null);
    load();
  };
  const doUnsuspend = async (s) => {
    await api.unsuspendStudent(s.group_id, s.id);
    load();
  };

  const adjustLessons = async (s, delta) => {
    setAdjustingId(s.id);
    try { await api.adjustLessons(s.id, delta); load(); }
    catch (e) { alert(e.message); }
    setAdjustingId(null);
  };

  const load = useCallback(() => {
    const params = {};
    if (filters.level) params.level = filters.level;
    if (filters.group_id) params.group_id = filters.group_id;
    if (filters.payment_status) params.payment_status = filters.payment_status;
    api.getStudents(params).then(setStudents);
    api.repeatLateStudents().then(setRepeatLate).catch(() => setRepeatLate([]));
  }, [filters]);

  useEffect(() => { load(); api.getGroups().then(setGroups); api.getCoaches().then(setCoaches); }, [load]);
  useEffect(() => {
    api.getSettings().then(st => {
      const n = parseInt(st && st.payment_cycle_lessons, 10);
      if (n > 0 && n !== PAYMENT_CYCLE) { PAYMENT_CYCLE = n; setStudents(list => [...list]); }
    }).catch(() => {});
  }, []);

  const openAdd = () => { setForm(EMPTY); setEditId(null); setModal('add'); };
  const openEdit = (s) => { setForm({ name: s.name, surname: s.surname, whatsapp_number: s.whatsapp_number || '', parent_whatsapp: s.parent_whatsapp || '', level: s.level, fide_rating: s.fide_rating ?? '', coach_id: s.coach_id || '', group_id: s.group_id || '', notes: s.notes || '', birth_date: s.birth_date || '', sector: s.sector || '', chess_platform: s.chess_platform || '', chess_username: s.chess_username || '', monthly_fee: s.monthly_fee ?? '', chess_category: s.chess_category || '', lessons_per_cycle: s.lessons_per_cycle ? String(s.lessons_per_cycle) : '', extra_group_ids: idList(s.extra_group_ids) }); setEditId(s.id); setModal('edit'); };
  // Pre-fill with what this student is on record to pay, so staff don't have
  // to remember or retype it every cycle — still editable if it's different this time.
  const openPay = (s) => { setEditId(s.id); setPayForm({ amount: s.monthly_fee ?? '', notes: '' }); setModal('pay'); };
  const openHistory = async (s) => {
    setHistoryStudent({ student: s, payments: null });
    const payments = await api.getPayments({ student_id: s.id });
    setHistoryStudent({ student: s, payments });
  };

  const save = async (e) => {
    e.preventDefault();
    const data = {
      ...form,
      coach_id: form.coach_id || null,
      group_id: form.group_id || null,
      fide_rating: form.fide_rating === '' ? null : Number(form.fide_rating),
      monthly_fee: form.monthly_fee === '' ? null : Number(form.monthly_fee),
      lessons_per_cycle: form.lessons_per_cycle === '' ? null : Number(form.lessons_per_cycle),
      extra_group_ids: form.extra_group_ids.filter(id => String(id) !== String(form.group_id)),
    };
    try {
      if (editId) await api.updateStudent(editId, data);
      else await api.createStudent(data);
    } catch (err) { alert(err.message); return; }
    setModal(null);
    load();
  };

  const confirmPay = async (e) => {
    e.preventDefault();
    await api.confirmPayment(editId, payForm);
    setModal(null);
    load();
  };

  const remove = async (id) => {
    if (!window.confirm(t('students.deactivateConfirm'))) return;
    await api.deleteStudent(id);
    load();
  };

  const paymentBadge = (s) => {
    const sev = paymentSeverity(s);
    if (sev.level === 'critical') return <span className="badge red">{sev.over} {t('students.lessonsOverdue')}</span>;
    if (sev.level === 'late') return (
      <span className="badge amber" title={sev.hasReason ? `${t('ui.reason')}: ${s.payment_excuse_reason}` : undefined}>
        {sev.over} {t('students.late')}{sev.hasReason ? ` · ${t('students.reasonNoted')}` : ''}
      </span>
    );
    if (s.payment_status === 'paid') return <span className="badge green">{t('ui.paid')}</span>;
    return <span className="badge amber">{t('students.due')} ({s.lessons_since_payment})</span>;
  };

  const ratingCell = (s) => {
    if (!s.chess_username) return <span style={{ color: 'var(--slate-300)' }}>—</span>;
    const pill = (label, rating, games) => (
      <div style={{
        background: 'var(--slate-50)', border: '1px solid var(--slate-200)',
        borderRadius: 7, padding: '2px 7px', textAlign: 'center', minWidth: 52,
      }}>
        <div style={{ fontSize: '0.55rem', fontWeight: 700, letterSpacing: '0.4px', textTransform: 'uppercase', color: 'var(--slate-400)' }}>{label}</div>
        <div style={{ fontSize: '0.92rem', fontWeight: 700, color: rating != null ? 'var(--primary)' : 'var(--slate-300)', lineHeight: 1.2 }}>
          {rating ?? '—'}
        </div>
        {games != null && <div style={{ fontSize: '0.58rem', color: 'var(--slate-400)' }}>{games} {t('students.games')}</div>}
      </div>
    );
    return (
      <div>
        <div style={{ fontSize: '0.7rem', color: 'var(--slate-400)', marginBottom: 3 }}>
          {s.chess_platform === 'lichess' ? 'Lichess' : 'Chess.com'} · {s.chess_username}
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {pill(t('students.blitz'), s.blitz_rating, s.blitz_games)}
          {pill(t('students.rapid'), s.rapid_rating, s.rapid_games)}
        </div>
      </div>
    );
  };

  const openReason = (s) => { setReasonFor(s); setReasonText(s.payment_excuse_reason || ''); };

  const saveReason = async () => {
    await api.setPaymentReason(reasonFor.id, reasonText);
    setReasonFor(null);
    load();
  };

  const doRemove = async () => {
    await api.deleteStudent(removeFor.id);
    setRemoveFor(null);
    load();
  };

  const doRefreshRatings = async (s) => {
    setRefreshingId(s.id);
    try { await api.refreshRatings(s.id); load(); }
    catch (e) { alert(e.message); }
    setRefreshingId(null);
  };

  // Group by group_id so the list reads as one section per class instead of
  // one flat table — plus a "queue" section for students not yet placed
  // anywhere, which is exactly the list that needs attention first.
  const groupBuckets = [];
  const byGroupId = new Map();
  for (const g of groups) {
    const bucket = { id: g.id, name: g.name, students: [] };
    byGroupId.set(g.id, bucket);
    groupBuckets.push(bucket);
  }
  const queueBucket = { id: 'queue', name: t('students.queue'), students: [] };
  const query = search.trim().toLowerCase();
  const visibleStudents = query
    ? students.filter(s => `${s.name} ${s.surname}`.toLowerCase().includes(query) || (s.whatsapp_number || '').includes(query))
    : students;
  for (const s of visibleStudents) {
    const bucket = s.group_id != null ? byGroupId.get(s.group_id) : null;
    (bucket || queueBucket).students.push(s);
  }
  const sections = [queueBucket, ...groupBuckets].filter(b => b.students.length > 0);
  let seq = 0; // running row number across every section, reset fresh each render

  const viewToggle = (
    <div style={{ display: 'flex', gap: 6, marginBottom: '1rem', flexWrap: 'wrap' }}>
      {[['active', t('former.tabActive')], ['recent', t('recent.tab')], ['late', t('late3.tab')], ['former', t('former.tabFormer')]].map(([id, label]) => (
        <button key={id} type="button" onClick={() => setView(id)}
          className={view === id ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}>
          {label}
          {id === 'late' && repeatLate?.length > 0 && <span className="badge red" style={{ marginLeft: 6 }}>{repeatLate.length}</span>}
        </button>
      ))}
    </div>
  );

  if (view === 'former') {
    return (
      <>
        <div className="page-header"><h1>{t('students.title')}</h1></div>
        <div className="page-body">
          {viewToggle}
          <FormerStudents onReactivated={load} />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <h1>{t('students.title')}</h1>
        <button className="btn btn-primary" onClick={openAdd}><FiPlus /> {t('students.add')}</button>
      </div>
      <div className="page-body">
        {viewToggle}
        {view === 'late' ? (
          <RepeatLateStudents rows={repeatLate} onPay={openPay} onReason={openReason} onHistory={openHistory} />
        ) : view === 'recent' ? (
          <RecentStudents onHistory={openHistory} onChanged={load} />
        ) : (<>
        <div className="filters-bar">
          <select className="form-input" value={filters.level} onChange={e => setFilters(f => ({ ...f, level: e.target.value }))}>
            <option value="">{t('students.allLevels')}</option>
            {LEVELS.map(l => <option key={l} value={l}>{levelLabel(l)}</option>)}
          </select>
          <select className="form-input" value={filters.group_id} onChange={e => setFilters(f => ({ ...f, group_id: e.target.value }))}>
            <option value="">{t('students.allGroups')}</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select className="form-input" value={filters.payment_status} onChange={e => setFilters(f => ({ ...f, payment_status: e.target.value }))}>
            <option value="">{t('students.allPayment')}</option>
            <option value="paid">{t('ui.paid')}</option>
            <option value="due">Due</option>
            <option value="overdue">{t('ui.overdue')}</option>
          </select>
          <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 160, maxWidth: 260 }}>
            <FiSearch style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)', pointerEvents: 'none' }} />
            <input
              className="form-input"
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('students.search')}
              style={{ width: '100%', paddingLeft: '2rem' }}
            />
          </div>
          <span style={{ color: 'var(--slate-400)', fontSize: '0.85rem' }}>
            {visibleStudents.length} {t('students.count')} · {groupBuckets.filter(b => b.students.length > 0).length} {t('students.groupsCount')}
            {queueBucket.students.length > 0 && <> · <strong style={{ color: 'var(--amber)' }}>{queueBucket.students.length} {t('students.queue')}</strong></>}
          </span>
        </div>

        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('ui.name')}</th>
                  <th>{t('students.level')}</th>
                  <th>{t('students.onlineRatings')}</th>
                  <th>{t('students.fide')}</th>
                  <th>{t('students.fee')}</th>
                  <th>{t('students.payment')}</th>
                  <th>{t('students.lessons')}</th>
                  <th>{t('students.actions')}</th>
                </tr>
              </thead>
              {sections.map(section => (
                <tbody key={section.id}>
                  <tr>
                    <td colSpan={9} style={{
                      background: section.id === 'queue' ? 'var(--amber-bg)' : 'var(--slate-50)',
                      fontWeight: 700, fontSize: '0.8rem', padding: '0.5rem 0.75rem',
                    }}>
                      {section.name} <span className="badge slate" style={{ marginLeft: 6 }}>{section.students.length}</span>
                    </td>
                  </tr>
                  {section.students.map(s => {
                    const sev = paymentSeverity(s);
                    const paused = isPaused(s);
                    return (
                    <tr key={s.id} style={
                      paused ? { background: 'var(--blue-bg)' }
                      : sev.level === 'critical' ? { background: 'var(--red-bg)' }
                      : sev.level === 'late' ? { background: 'var(--amber-bg)' }
                      : undefined
                    }>
                      <td style={{ color: 'var(--slate-400)' }}>{++seq}</td>
                      <td>
                        <button type="button" className="link-btn" onClick={() => openHistory(s)} title="View payment records" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'var(--primary, #4f46e5)' }}>
                          <strong>{s.name} {s.surname}</strong>
                        </button>
                        <br /><span style={{ fontSize: '0.75rem', color: 'var(--slate-400)' }}>{s.whatsapp_number}</span>
                        {s.extra_group_names && <><br /><span className="badge primary" style={{ marginTop: 3 }} title={t('students.extraGroups')}>+ {s.extra_group_names}</span></>}
                        {s.lessons_per_cycle > 0 && <><br /><span className="badge slate" style={{ marginTop: 3 }}>{s.lessons_per_cycle} {t('students.lessonsPerMonthShort')}</span></>}
                      </td>
                      <td>
                        <span className="badge blue">{levelLabel(s.level)}</span>
                        {s.chess_category && <><br /><span className="badge slate" style={{ marginTop: 3 }}>{categoryLabel(s.chess_category)}</span></>}
                      </td>
                      <td>{ratingCell(s)}</td>
                      <td>{s.fide_rating != null ? s.fide_rating : '—'}</td>
                      <td>{s.monthly_fee != null ? `${s.monthly_fee} AZN` : <span style={{ color: 'var(--slate-300)' }}>—</span>}</td>
                      <td>
                        {paymentBadge(s)}
                        {sev.level !== 'ok' && (
                          <>
                            <br />
                            <button className="btn btn-sm btn-outline" style={{ marginTop: 4, fontSize: '0.7rem' }} onClick={() => openReason(s)}>
                              {sev.hasReason ? t('students.editReason') : t('students.addReason')}
                            </button>
                          </>
                        )}
                      </td>
                      <td>
                        {paused && (
                          <div style={{ marginBottom: 4 }}>
                            <span className="badge blue" style={{ fontSize: '0.65rem' }}>
                              <FiPause style={{ marginRight: 3 }} />
                              {s.suspended_until_lesson >= 900000000 ? 'Paused' : `${s.suspended_until_lesson - s.group_current_lesson} left`}
                            </span>
                          </div>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <button className="btn btn-sm btn-outline btn-icon" title={t('students.decLesson')}
                            disabled={adjustingId === s.id || s.lessons_since_payment <= 0}
                            onClick={() => adjustLessons(s, -1)}>−</button>
                          <strong style={{ minWidth: 18, textAlign: 'center' }}>{s.lessons_since_payment}<span style={{ fontWeight: 400, color: 'var(--slate-400)', fontSize: '0.72rem' }}>/{cycleOf(s)}</span></strong>
                          <button className="btn btn-sm btn-outline btn-icon" title={t('students.incLesson')}
                            disabled={adjustingId === s.id}
                            onClick={() => adjustLessons(s, 1)}>+</button>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <button className="btn btn-sm btn-outline" onClick={() => setAbsenceFor(s)} title={t('abs.title')} style={{ color: 'var(--amber)' }}>{t('abs.button')}</button>
                          <button className="btn btn-sm btn-outline btn-icon" onClick={() => setCalendarStudent(s)} title="Attendance calendar"><FiCalendar /></button>
                          <button className="btn btn-sm btn-outline btn-icon" onClick={() => openEdit(s)} title="Edit"><FiEdit2 /></button>
                          {s.chess_username && (
                            <button className="btn btn-sm btn-outline btn-icon" disabled={refreshingId === s.id} onClick={() => doRefreshRatings(s)} title="Refresh online ratings"><FiRefreshCw /></button>
                          )}
                          {s.group_id != null && (
                            paused
                              ? <button className="btn btn-sm btn-outline btn-icon" style={{ color: 'var(--green)' }} onClick={() => doUnsuspend(s)} title="Resume now"><FiPlay /></button>
                              : <button className="btn btn-sm btn-outline btn-icon" style={{ color: 'var(--blue)' }} onClick={() => openSuspend(s)} title="Pause lessons"><FiPause /></button>
                          )}
                          <button className="btn btn-sm btn-green btn-icon" onClick={() => openPay(s)} title="Confirm Payment"><FiDollarSign /></button>
                          {sev.level === 'critical' ? (
                            <button className="btn btn-sm btn-red" onClick={() => setRemoveFor(s)} title="Remove from student list"><FiUserX /> {t('ui.remove')}</button>
                          ) : (
                            <button className="btn btn-sm btn-red btn-icon" onClick={() => remove(s.id)} title="Deactivate"><FiTrash2 /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );})}
                </tbody>
              ))}
            </table>
          </div>
        </div>
        </>)}
      </div>

      {(modal === 'add' || modal === 'edit') && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header"><h3>{editId ? 'Edit' : 'Add'} Student</h3><button className="modal-close" onClick={() => setModal(null)}><FiX /></button></div>
            <div className="modal-body">
              <form onSubmit={save}>
                <div className="form-row">
                  <div className="form-group"><label>{t('ui.name_required')}</label><input className="form-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required /></div>
                  <div className="form-group"><label>{t('ui.surname')}</label><input className="form-input" value={form.surname} onChange={e => setForm(f => ({ ...f, surname: e.target.value }))} /></div>
                </div>
                <div className="form-row">
                  <div className="form-group"><label>{t('ui.whatsapp')}</label><input className="form-input" value={form.whatsapp_number} onChange={e => setForm(f => ({ ...f, whatsapp_number: e.target.value }))} placeholder="994501234567" /></div>
                  <div className="form-group"><label>{t('ui.parent_whatsapp')}</label><input className="form-input" value={form.parent_whatsapp} onChange={e => setForm(f => ({ ...f, parent_whatsapp: e.target.value }))} placeholder="994501234567" /></div>
                </div>
                <div className="form-row">
                  <div className="form-group"><label>{t('ui.level')}</label><select className="form-input" value={form.level} onChange={e => setForm(f => ({ ...f, level: e.target.value }))}>{LEVELS.map(l => <option key={l} value={l}>{levelLabel(l)}</option>)}</select></div>
                  <div className="form-group"><label>{t('ui.group')}</label><select className="form-input" value={form.group_id} onChange={e => setForm(f => ({ ...f, group_id: e.target.value }))}><option value="">{t('ui.none')}</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
                </div>
                {groups.filter(g => String(g.id) !== String(form.group_id)).length > 0 && (
                  <div className="form-group">
                    <label>{t('students.extraGroups')}</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {groups.filter(g => String(g.id) !== String(form.group_id)).map(g => {
                        const on = form.extra_group_ids.map(String).includes(String(g.id));
                        return (
                          <button type="button" key={g.id} className={`btn btn-sm ${on ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setForm(f => ({ ...f, extra_group_ids: on ? f.extra_group_ids.filter(x => String(x) !== String(g.id)) : [...f.extra_group_ids, g.id] }))}>
                            {on ? '✓ ' : ''}{g.name}
                          </button>
                        );
                      })}
                    </div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--slate-400)' }}>{t('students.extraGroupsHint')}</span>
                  </div>
                )}
                <div className="form-group">
                  <label>{t('students.lessonsPerWeek')}</label>
                  <select className="form-input" value={form.lessons_per_cycle} onChange={e => setForm(f => ({ ...f, lessons_per_cycle: e.target.value }))}>
                    <option value="">{t('students.perWeekDefault')} — {PAYMENT_CYCLE} {t('students.lessonsPerMonthShort')}</option>
                    <option value={String(Math.max(1, Math.round(PAYMENT_CYCLE / 2)))}>{t('students.perWeekOnce')} — {Math.max(1, Math.round(PAYMENT_CYCLE / 2))} {t('students.lessonsPerMonthShort')}</option>
                    <option value={String(Math.round(PAYMENT_CYCLE * 1.5))}>{t('students.perWeekThree')} — {Math.round(PAYMENT_CYCLE * 1.5)} {t('students.lessonsPerMonthShort')}</option>
                    {form.lessons_per_cycle && ![String(Math.max(1, Math.round(PAYMENT_CYCLE / 2))), String(Math.round(PAYMENT_CYCLE * 1.5))].includes(form.lessons_per_cycle) && (
                      <option value={form.lessons_per_cycle}>{form.lessons_per_cycle} {t('students.lessonsPerMonthShort')}</option>
                    )}
                  </select>
                  <span style={{ fontSize: '0.72rem', color: 'var(--slate-400)' }}>{t('students.lessonsPerWeekHint')}</span>
                </div>
                <div className="form-group">
                  <label>{t('students.monthlyFee')}{!editId && ' *'}</label>
                  <input className="form-input" type="number" min="0" step="0.01" required={!editId} value={form.monthly_fee} onChange={e => setForm(f => ({ ...f, monthly_fee: e.target.value }))} placeholder="e.g. 150" />
                  <span style={{ fontSize: '0.72rem', color: 'var(--slate-400)' }}>
                    {editId ? t('students.monthlyFeeHint') : t('students.monthlyFeeHintAdd')}
                  </span>
                </div>
                <div className="form-row">
                  <div className="form-group"><label>{t('ui.date_of_birth')}</label><input className="form-input" type="date" value={form.birth_date || ''} onChange={e => setForm(f => ({ ...f, birth_date: e.target.value }))} /></div>
                  <div className="form-group">
                    <label>{t('ui.sector')}</label>
                    <select className="form-input" value={form.sector || ''} onChange={e => setForm(f => ({ ...f, sector: e.target.value }))}>
                      <option value="">—</option>
                      {Object.entries(SECTORS()).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>{t('ui.chess_platform')}</label>
                    <select className="form-input" value={form.chess_platform || ''} onChange={e => setForm(f => ({ ...f, chess_platform: e.target.value }))}>
                      <option value="">{t('ui.none')}</option>
                      <option value="lichess">Lichess.org</option>
                      <option value="chesscom">Chess.com</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>{t('ui.username')}</label>
                    <input className="form-input" value={form.chess_username || ''} disabled={!form.chess_platform}
                      onChange={e => setForm(f => ({ ...f, chess_username: e.target.value }))} placeholder="blitz & rapid pulled automatically" />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>{t('ui.fide_rating')}</label>
                    <input className="form-input" type="number" value={form.fide_rating} onChange={e => setForm(f => ({ ...f, fide_rating: e.target.value }))} placeholder="Empty = no official FIDE rating" />
                  </div>
                  <div className="form-group">
                    <label>{t('students.chessCategory')}</label>
                    <select className="form-input" value={form.chess_category || ''} onChange={e => setForm(f => ({ ...f, chess_category: e.target.value }))}>
                      <option value="">{t('ui.none')}</option>
                      {CHESS_CATEGORIES.map(c => <option key={c} value={c}>{categoryLabel(c)}</option>)}
                    </select>
                  </div>
                </div>
                <div className="form-group"><label>{t('ui.coach')}</label><select className="form-input" value={form.coach_id} onChange={e => setForm(f => ({ ...f, coach_id: e.target.value }))}><option value="">{t('ui.none')}</option>{coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
                <div className="form-group"><label>{t('ui.notes')}</label><textarea className="form-input" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></div>
                <div className="form-actions"><button type="button" className="btn btn-outline" onClick={() => setModal(null)}>{t('ui.cancel')}</button><button className="btn btn-primary" type="submit">{editId ? 'Update' : 'Add'}</button></div>
              </form>
            </div>
          </div>
        </div>
      )}

      {reasonFor && (
        <div className="modal-overlay" onClick={() => setReasonFor(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div className="modal-header">
              <h3>Late payment reason — {reasonFor.name} {reasonFor.surname}</h3>
              <button className="modal-close" onClick={() => setReasonFor(null)}><FiX /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginBottom: '1rem' }}>
                With a reason recorded, this student stays orange instead of escalating to red,
                and the automatic “lessons will be stopped” warning is not sent.
              </p>
              <div className="form-group">
                <label>{t('ui.reason')}</label>
                <textarea className="form-input" value={reasonText} onChange={e => setReasonText(e.target.value)}
                  placeholder="e.g. agreed to pay after the exam period" />
              </div>
              <div className="form-actions">
                <button className="btn btn-outline" onClick={() => setReasonFor(null)}>{t('ui.cancel')}</button>
                {reasonFor.payment_excuse_reason && (
                  <button className="btn btn-outline" style={{ color: 'var(--red)' }} onClick={() => { setReasonText(''); api.setPaymentReason(reasonFor.id, '').then(() => { setReasonFor(null); load(); }); }}>Clear</button>
                )}
                <button className="btn btn-primary" onClick={saveReason}>{t('ui.save')}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {removeFor && (
        <div className="modal-overlay" onClick={() => setRemoveFor(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3>Remove student?</h3>
              <button className="modal-close" onClick={() => setRemoveFor(null)}><FiX /></button>
            </div>
            <div className="modal-body">
              <p>
                <strong>{removeFor.name} {removeFor.surname}</strong> is{' '}
                <strong>{paymentSeverity(removeFor).over} lessons</strong> past the payment cycle with no reason recorded.
              </p>
              <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>
                Removing takes them off the student list (their records are kept). You can add a reason instead if the delay is agreed.
              </p>
              <div className="form-actions">
                <button className="btn btn-outline" onClick={() => setRemoveFor(null)}>{t('ui.cancel')}</button>
                <button className="btn btn-outline" onClick={() => { const s = removeFor; setRemoveFor(null); openReason(s); }}>{t('students.addReasonInstead')}</button>
                <button className="btn" style={{ background: 'var(--red)', color: '#fff' }} onClick={doRemove}>{t('ui.remove')}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {suspendFor && (
        <div className="modal-overlay" onClick={() => setSuspendFor(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 400 }}>
            <div className="modal-header">
              <h3>Pause Lessons — {suspendFor.name} {suspendFor.surname}</h3>
              <button className="modal-close" onClick={() => setSuspendFor(null)}><FiX /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '0.875rem', color: 'var(--slate-600)', marginBottom: '1rem' }}>
                The student will be automatically skipped (excused) while paused. Lessons will not count toward their payment cycle.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: '1.25rem' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: '0.875rem', cursor: 'pointer' }}>
                  <input type="radio" checked={!suspendIndefinite} onChange={() => setSuspendIndefinite(false)} />
                  For a fixed number of lessons
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: '0.875rem', cursor: 'pointer' }}>
                  <input type="radio" checked={suspendIndefinite} onChange={() => setSuspendIndefinite(true)} />
                  Until I resume it — I'm not sure yet how long
                </label>
              </div>
              {suspendIndefinite ? (
                <p className="form-hint" style={{ marginBottom: '1.25rem' }}>
                  The student stays paused with no end date. Come back to this student's row and press Resume whenever they're ready.
                </p>
              ) : (
                <div className="form-group">
                  <label className="form-label">Number of lessons to pause</label>
                  <input
                    type="number"
                    className="form-control"
                    min={1}
                    max={52}
                    value={suspendLessons}
                    onChange={e => setSuspendLessons(Math.max(1, parseInt(e.target.value) || 1))}
                  />
                </div>
              )}
              <div className="form-actions">
                <button className="btn btn-outline" onClick={() => setSuspendFor(null)}>{t('ui.cancel')}</button>
                <button className="btn btn-amber" onClick={doSuspend}>
                  <FiPause /> {suspendIndefinite ? 'Pause indefinitely' : `Pause ${suspendLessons} lesson${suspendLessons !== 1 ? 's' : ''}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {absenceFor && (
        <AbsenceModal student={absenceFor} onClose={() => setAbsenceFor(null)} onDone={() => { setAbsenceFor(null); load(); }} />
      )}

      {calendarStudent && (
        <AttendanceCalendar student={calendarStudent} onClose={() => setCalendarStudent(null)} />
      )}

      {historyStudent && (
        <div className="modal-overlay" onClick={() => setHistoryStudent(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Payment Records — {historyStudent.student.name} {historyStudent.student.surname}</h3>
              <button className="modal-close" onClick={() => setHistoryStudent(null)}><FiX /></button>
            </div>
            <div className="modal-body">
              <div style={{ marginBottom: 12 }}>
                {paymentBadge(historyStudent.student)}{' '}
                <span style={{ fontSize: '0.85rem', color: 'var(--slate-400)' }}>
                  {historyStudent.student.lessons_since_payment} lessons since last payment
                </span>
              </div>
              {historyStudent.payments === null ? (
                <p style={{ color: 'var(--slate-400)' }}>Loading…</p>
              ) : historyStudent.payments.length === 0 ? (
                <p style={{ color: 'var(--slate-400)' }}>No payment records yet.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>{t('ui.date')}</th><th>{t('ui.amount')}</th><th>{t('students.lessons')}</th><th>{t('ui.notes')}</th></tr></thead>
                    <tbody>
                      {historyStudent.payments.map(p => (
                        <tr key={p.id}>
                          <td>{(p.confirmed_at || '').slice(0, 10)}</td>
                          <td>{p.amount != null ? p.amount : '—'}</td>
                          <td>{p.lessons_covered != null ? p.lessons_covered : '—'}</td>
                          <td>{p.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {modal === 'pay' && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header"><h3>Confirm Payment</h3><button className="modal-close" onClick={() => setModal(null)}><FiX /></button></div>
            <div className="modal-body">
              <form onSubmit={confirmPay}>
                <div className="form-group"><label>{t('ui.amount_optional')}</label><input className="form-input" type="number" value={payForm.amount} onChange={e => setPayForm(f => ({ ...f, amount: e.target.value }))} /></div>
                <div className="form-group"><label>{t('ui.notes')}</label><textarea className="form-input" value={payForm.notes} onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))} /></div>
                <div className="form-actions"><button type="button" className="btn btn-outline" onClick={() => setModal(null)}>{t('ui.cancel')}</button><button className="btn btn-green" type="submit">Confirm Paid</button></div>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
