import React from 'react';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import { t, getLang } from '../i18n';

// A Monday-first month grid. Each day is described by `describe(date)`:
// { tone: 'green'|'amber'|'red'|'blue'|'slate'|null, label?, title?, disabled? }
// Dates are 'YYYY-MM-DD' strings throughout.

const pad = (n) => String(n).padStart(2, '0');
export const monthOf = (date) => date.slice(0, 7);
export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
export function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString(getLang() === 'ru' ? 'ru-RU' : 'en-GB', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const TONES = {
  green: { bg: 'var(--green-bg)', fg: 'var(--green)', border: 'var(--green)' },
  amber: { bg: 'var(--amber-bg)', fg: 'var(--amber)', border: 'var(--amber)' },
  red: { bg: 'var(--red-bg)', fg: 'var(--red)', border: 'var(--red)' },
  blue: { bg: 'var(--blue-bg)', fg: 'var(--blue)', border: 'var(--blue)' },
  slate: { bg: 'var(--slate-100)', fg: 'var(--slate-600)', border: 'var(--slate-300)' },
};

export default function MonthCalendar({ month, onMonthChange, describe = () => ({}), selected, onSelect, compact = false }) {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const leading = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const today = todayLocal();
  const cells = [...Array(leading).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`)];
  const weekdays = [1, 2, 3, 4, 5, 6, 0].map(i => t(`day.short.${i}`));
  const size = compact ? 32 : 40;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <button type="button" className="btn btn-sm btn-outline btn-icon" aria-label="Previous month" onClick={() => onMonthChange(shiftMonth(month, -1))}><FiChevronLeft /></button>
        <strong style={{ fontSize: '0.92rem' }}>{monthLabel(month)}</strong>
        <button type="button" className="btn btn-sm btn-outline btn-icon" aria-label="Next month" onClick={() => onMonthChange(shiftMonth(month, 1))}><FiChevronRight /></button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, textAlign: 'center' }}>
        {weekdays.map(w => <div key={w} style={{ fontSize: '0.66rem', fontWeight: 700, color: 'var(--slate-400)', textTransform: 'uppercase', padding: '2px 0' }}>{w}</div>)}
        {cells.map((date, i) => {
          if (!date) return <div key={i} />;
          const d = describe(date) || {};
          const tone = d.tone ? TONES[d.tone] : null;
          const isSel = selected === date;
          return (
            <button key={date} type="button" title={d.title} disabled={d.disabled}
              onClick={() => onSelect && onSelect(date)}
              style={{
                position: 'relative', height: size, borderRadius: 8, font: 'inherit', fontSize: '0.8rem',
                cursor: d.disabled ? 'default' : 'pointer', opacity: d.disabled ? 0.35 : 1,
                fontWeight: date === today || isSel ? 800 : 500,
                background: isSel ? 'var(--primary)' : tone ? tone.bg : 'transparent',
                color: isSel ? '#fff' : tone ? tone.fg : 'var(--slate-700)',
                border: `1.5px solid ${isSel ? 'var(--primary)' : date === today ? 'var(--primary)' : tone ? tone.border : 'transparent'}`,
              }}>
              {Number(date.slice(8))}
              {d.label != null && (
                <span style={{
                  position: 'absolute', top: -5, right: -4, minWidth: 15, height: 15, padding: '0 3px', borderRadius: 8,
                  fontSize: '0.6rem', lineHeight: '15px', fontWeight: 700,
                  background: 'var(--white)', color: 'var(--slate-700)', border: '1px solid var(--slate-300)',
                }}>{d.label}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
