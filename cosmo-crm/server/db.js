const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'cosmo.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS coaches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    whatsapp_number TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    whatsapp_group_id TEXT,
    whatsapp_group_name TEXT,
    coach_id INTEGER REFERENCES coaches(id) ON DELETE SET NULL,
    current_lesson_number INTEGER DEFAULT 0,
    auto_increment_lessons INTEGER DEFAULT 0,
    reminder_minutes_before INTEGER DEFAULT 60,
    reminder_target TEXT DEFAULT 'group',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    surname TEXT NOT NULL DEFAULT '',
    whatsapp_number TEXT,
    parent_whatsapp TEXT,
    level TEXT CHECK(level IN ('new_to_chess','beginner','intermediate','advanced','expert','not_sure')) DEFAULT 'beginner',
    fide_rating INTEGER,
    coach_id INTEGER REFERENCES coaches(id) ON DELETE SET NULL,
    group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
    lessons_since_payment INTEGER DEFAULT 0,
    payment_status TEXT CHECK(payment_status IN ('paid','due','overdue')) DEFAULT 'paid',
    notes TEXT DEFAULT '',
    active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS group_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 0 AND 6),
    time TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
    student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
    lesson_number INTEGER NOT NULL,
    occurred_at TEXT NOT NULL,
    is_excused INTEGER DEFAULT 0,
    counts_toward_payment INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS homeworks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    homework_number INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'file',
    content TEXT,
    caption TEXT DEFAULT '',
    filename TEXT,
    original_name TEXT,
    file_path TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS homework_sends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    homework_id INTEGER NOT NULL REFERENCES homeworks(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    sent_at TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(homework_id, group_id)
  );

  CREATE TABLE IF NOT EXISTS scheduled_sends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
    student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
    target_chat_id TEXT,
    message TEXT,
    file_path TEXT,
    scheduled_at TEXT NOT NULL,
    sent INTEGER DEFAULT 0,
    sent_at TEXT,
    error TEXT,
    idempotency_key TEXT UNIQUE,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payment_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    reminder_number INTEGER DEFAULT 1,
    sent_at TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    amount REAL,
    lessons_covered INTEGER,
    confirmed_at TEXT NOT NULL,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS send_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    target TEXT,
    target_name TEXT,
    message TEXT,
    status TEXT CHECK(status IN ('success','failed','pending')) DEFAULT 'pending',
    error TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS weekly_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_json TEXT NOT NULL,
    sent INTEGER DEFAULT 0,
    sent_at TEXT,
    week_start TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_students_group ON students(group_id);
  CREATE INDEX IF NOT EXISTS idx_students_coach ON students(coach_id);
  CREATE INDEX IF NOT EXISTS idx_students_payment ON students(payment_status);
  CREATE INDEX IF NOT EXISTS idx_lessons_group ON lessons(group_id);
  CREATE INDEX IF NOT EXISTS idx_lessons_student ON lessons(student_id);
  CREATE INDEX IF NOT EXISTS idx_homeworks_number ON homeworks(homework_number);
  CREATE INDEX IF NOT EXISTS idx_scheduled_sends_time ON scheduled_sends(scheduled_at, sent);
  CREATE INDEX IF NOT EXISTS idx_send_log_created ON send_log(created_at);
`);

// --- Migration: widen students.level CHECK constraint and add fide_rating column ---
// Needed for databases created before the "New to Chess / Expert / Not Sure" levels
// and the FIDE Rating field were introduced. SQLite can't ALTER a CHECK constraint,
// so the table is rebuilt when an old schema is detected.
function columnExists(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

const studentsTableDef = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='students'").get();
const needsLevelMigration = studentsTableDef && !studentsTableDef.sql.includes("'expert'");

if (needsLevelMigration) {
  const hadFideRating = columnExists('students', 'fide_rating');
  const migrate = db.transaction(() => {
    db.exec('ALTER TABLE students RENAME TO students_old');
    db.exec(`
      CREATE TABLE students (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        surname TEXT NOT NULL DEFAULT '',
        whatsapp_number TEXT,
        parent_whatsapp TEXT,
        level TEXT CHECK(level IN ('new_to_chess','beginner','intermediate','advanced','expert','not_sure')) DEFAULT 'beginner',
        fide_rating INTEGER,
        coach_id INTEGER REFERENCES coaches(id) ON DELETE SET NULL,
        group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
        lessons_since_payment INTEGER DEFAULT 0,
        payment_status TEXT CHECK(payment_status IN ('paid','due','overdue')) DEFAULT 'paid',
        notes TEXT DEFAULT '',
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )
    `);
    db.exec(`
      INSERT INTO students (id, name, surname, whatsapp_number, parent_whatsapp, level, fide_rating, coach_id, group_id, lessons_since_payment, payment_status, notes, active, created_at, updated_at)
      SELECT id, name, surname, whatsapp_number, parent_whatsapp, level, ${hadFideRating ? 'fide_rating' : 'NULL'}, coach_id, group_id, lessons_since_payment, payment_status, notes, active, created_at, updated_at
      FROM students_old
    `);
    db.exec('DROP TABLE students_old');
  });
  migrate();
} else if (!columnExists('students', 'fide_rating')) {
  db.exec('ALTER TABLE students ADD COLUMN fide_rating INTEGER');
}

// Indexes on students reference the table by name and survive a rebuild fine,
// but recreate them defensively in case this is the first run after migration.
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_students_group ON students(group_id);
  CREATE INDEX IF NOT EXISTS idx_students_coach ON students(coach_id);
  CREATE INDEX IF NOT EXISTS idx_students_payment ON students(payment_status);
`);

// --- Migration: rebuild homeworks table if it uses the old schema ---
const hwTableDef = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='homeworks'").get();
if (hwTableDef && hwTableDef.sql.includes('group_id INTEGER NOT NULL')) {
  db.transaction(() => {
    db.exec('DROP TABLE IF EXISTS homeworks');
    db.exec(`
      CREATE TABLE homeworks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        homework_number INTEGER NOT NULL,
        type TEXT NOT NULL DEFAULT 'file',
        content TEXT,
        caption TEXT DEFAULT '',
        filename TEXT,
        original_name TEXT,
        file_path TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )
    `);
  })();
}

if (!columnExists('homework_sends', 'id') && !db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='homework_sends'").get()) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS homework_sends (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      homework_id INTEGER NOT NULL REFERENCES homeworks(id) ON DELETE CASCADE,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      sent_at TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(homework_id, group_id)
    )
  `);
}

// --- Migrations: add missing columns to existing tables ---
if (!columnExists('groups', 'homework_start_from')) {
  db.exec('ALTER TABLE groups ADD COLUMN homework_start_from INTEGER DEFAULT 1');
}
if (!columnExists('groups', 'homework_enabled')) {
  db.exec('ALTER TABLE groups ADD COLUMN homework_enabled INTEGER DEFAULT 1');
}

// --- Homework queues: one shared global list (with a per-group "start from"
// offset) replaced by an independent, self-numbered queue per group, built
// on the group's own page. ---
if (!columnExists('homeworks', 'group_id')) {
  db.exec('ALTER TABLE homeworks ADD COLUMN group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE');
  db.exec('CREATE INDEX IF NOT EXISTS idx_homeworks_group ON homeworks(group_id, homework_number)');

  // One-time migration: give every group its own copy of the slice of the
  // old shared list it used to read from (starting at its homework_start_from
  // offset), renumbered from 1 — so nothing a group already had queued up
  // changes, it just now belongs to that group alone instead of a list every
  // group drew from. Existing rows (all group_id IS NULL pre-migration) are
  // removed afterward so the same material isn't listed twice.
  const groups = db.prepare('SELECT id, homework_start_from FROM groups').all();
  const insertCopy = db.prepare(`INSERT INTO homeworks
    (group_id, homework_number, type, content, caption, filename, original_name, file_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const g of groups) {
      const start = g.homework_start_from || 1;
      const rows = db.prepare('SELECT * FROM homeworks WHERE group_id IS NULL AND homework_number >= ? ORDER BY homework_number').all(start);
      rows.forEach((hw, i) => {
        insertCopy.run(g.id, i + 1, hw.type, hw.content, hw.caption, hw.filename, hw.original_name, hw.file_path);
      });
    }
    db.prepare('DELETE FROM homeworks WHERE group_id IS NULL').run();
  })();
}
if (!columnExists('students', 'payment_delay_until')) {
  db.exec('ALTER TABLE students ADD COLUMN payment_delay_until TEXT');
}
if (!columnExists('students', 'suspended_until_lesson')) {
  db.exec('ALTER TABLE students ADD COLUMN suspended_until_lesson INTEGER DEFAULT NULL');
}
// Attendance: distinguish a real absence from a normal (auto-incremented) present lesson.
// absent=0 present; absent=1 & is_excused=1 → allowed absence (not counted);
// absent=1 & is_excused=0 → unexcused absence (still counts toward payment).
if (!columnExists('lessons', 'absent')) {
  db.exec('ALTER TABLE lessons ADD COLUMN absent INTEGER DEFAULT 0');
}
// Each timetable slot (group + day + time) is an independent lesson. slot_time
// ties a lesson to the schedule slot it belongs to, so a group with two slots in
// one day gets two separate lessons.
if (!columnExists('lessons', 'slot_time')) {
  db.exec('ALTER TABLE lessons ADD COLUMN slot_time TEXT');
}
// Lesson length in minutes — after it elapses, homework auto-sends and the slot
// locks on the dashboard.
if (!columnExists('groups', 'lesson_duration_minutes')) {
  db.exec('ALTER TABLE groups ADD COLUMN lesson_duration_minutes INTEGER DEFAULT 60');
}

// --- Registrations table ---
db.exec(`
  CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    level TEXT,
    fide_rating INTEGER,
    message TEXT DEFAULT '',
    status TEXT CHECK(status IN ('new','contacted','enrolled','rejected')) DEFAULT 'new',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  )
`);
if (!columnExists('registrations', 'surname')) {
  db.exec("ALTER TABLE registrations ADD COLUMN surname TEXT DEFAULT ''");
}
if (!columnExists('registrations', 'status')) {
  db.exec("ALTER TABLE registrations ADD COLUMN status TEXT DEFAULT 'new'");
}

// --- Registration/student profile fields collected by the landing page form ---
// birth_date: YYYY-MM-DD, sector: az|ru|en|tr, availability: JSON array of
// "<dayIndex>|<HH:MM-HH:MM>" slots the family is free.
const REG_COLUMNS = {
  birth_date: 'TEXT',
  sector: 'TEXT',
  availability: 'TEXT',
  chess_platform: 'TEXT',
  chess_username: 'TEXT',
  blitz_rating: 'INTEGER',
  rapid_rating: 'INTEGER',
  blitz_games: 'INTEGER',
  rapid_games: 'INTEGER',
  ratings_updated_at: 'TEXT',
};
for (const [col, type] of Object.entries(REG_COLUMNS)) {
  if (!columnExists('registrations', col)) db.exec(`ALTER TABLE registrations ADD COLUMN ${col} ${type}`);
  if (!columnExists('students', col)) db.exec(`ALTER TABLE students ADD COLUMN ${col} ${type}`);
}

// What the visitor picked on the landing page's format/teacher selector, and
// the monthly price it quoted them at that moment (AZN). Inquiry-only —
// intentionally not mirrored onto `students`, since actual enrollment
// (group/teacher/price) is decided in the CRM at enroll time, not copied
// blindly from what a prospect self-selected on the form.
const REG_ONLY_COLUMNS = {
  preferred_format: 'TEXT',
  preferred_teacher: 'TEXT',
  preferred_lessons_per_week: 'INTEGER',
  quoted_price: 'INTEGER',
};
for (const [col, type] of Object.entries(REG_ONLY_COLUMNS)) {
  if (!columnExists('registrations', col)) db.exec(`ALTER TABLE registrations ADD COLUMN ${col} ${type}`);
}

// A recorded reason (agreed delay, illness, ...) suppresses overdue escalation
// and the automatic "lessons will be stopped" warning.
// Lessons per payment cycle for this student; NULL = the academy setting.
// Someone who comes once a week pays for 4 lessons instead of 8.
if (!columnExists('students', 'lessons_per_cycle')) db.exec('ALTER TABLE students ADD COLUMN lessons_per_cycle INTEGER');

if (!columnExists('students', 'payment_excuse_reason')) {
  db.exec('ALTER TABLE students ADD COLUMN payment_excuse_reason TEXT');
}

// --- Former students ---
// Deactivating a student detaches them from their group so they never factor
// into future lessons or reminders. That left no record of when they stopped
// or whom they studied with, so the archive could not answer either question.
// These two columns keep that history without putting the row back into any
// active-group query, which all still filter on active = 1.
if (!columnExists('students', 'deactivated_at')) {
  db.exec('ALTER TABLE students ADD COLUMN deactivated_at TEXT');
  // Deliberately not backfilled. updated_at looks like the deactivation date
  // but is simply the last time the row was written, so any later edit
  // overwrites it — backfilling from it stamps every old student with one
  // meaningless date. Students archived before this column existed keep a
  // null here, and the archive shows their last recorded lesson instead,
  // which is real. New deactivations record the date properly.
}
if (!columnExists('students', 'last_group_id')) {
  db.exec('ALTER TABLE students ADD COLUMN last_group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL');
  // Recover the group for already-archived students from their lesson rows,
  // which still carry the group each lesson belonged to.
  const n = db.prepare(`UPDATE students SET last_group_id = (
      SELECT group_id FROM lessons
       WHERE lessons.student_id = students.id AND lessons.group_id IS NOT NULL
       ORDER BY occurred_at DESC LIMIT 1)
    WHERE active = 0 AND last_group_id IS NULL`).run().changes;
  if (n) console.log(`[DB] Recovered last_group_id for ${n} former student(s) from lesson history`);
}
// Remembers the last overdue count we warned about, so the same warning is not
// re-sent on every scheduler tick.
if (!columnExists('students', 'overdue_warned_at_lessons')) {
  db.exec('ALTER TABLE students ADD COLUMN overdue_warned_at_lessons INTEGER');
}
// Manual +/- correction applied on top of the counted lessons. Kept separate so
// it survives every recompute instead of being overwritten by it.
if (!columnExists('students', 'lessons_adjustment')) {
  db.exec('ALTER TABLE students ADD COLUMN lessons_adjustment INTEGER DEFAULT 0');
}
// What this student pays per cycle — set once when they're added, shown in
// the list, and reused to pre-fill the "Confirm Payment" amount so staff
// don't have to remember or retype it every time.
if (!columnExists('students', 'monthly_fee')) {
  db.exec('ALTER TABLE students ADD COLUMN monthly_fee REAL');
}
// Official chess federation category/title (III degree, II degree, ...,
// Grandmaster) — separate from the informal `level` used at enrollment, since
// most students start without one and earn it later through tournaments.
if (!columnExists('students', 'chess_category')) {
  db.exec('ALTER TABLE students ADD COLUMN chess_category TEXT');
}

// --- Cancelled lessons ---
// A cancellation blocks one timetable slot on one date (or the whole day for a
// group when slot_time is NULL). Auto-increment skips cancelled slots and the
// dashboard shows them as cancelled instead of pending.
db.exec(`
  CREATE TABLE IF NOT EXISTS lesson_cancellations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    slot_time TEXT,
    date TEXT NOT NULL,
    reason TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_cancel_lookup ON lesson_cancellations(group_id, date, slot_time);
`);

// --- Landing-page content managed from the CRM ---
// The public site consumes /news-data.js, which is generated from these tables.
db.exec(`
  CREATE TABLE IF NOT EXISTS gallery_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_key TEXT UNIQUE,
    category TEXT NOT NULL DEFAULT 'training',
    title TEXT NOT NULL DEFAULT '',
    caption TEXT DEFAULT '',
    image_path TEXT,
    alt TEXT DEFAULT '',
    sort_order INTEGER DEFAULT 0,
    active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS news_articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    category TEXT DEFAULT '',
    date TEXT,
    title TEXT NOT NULL DEFAULT '',
    excerpt TEXT DEFAULT '',
    image_path TEXT,
    image_alt TEXT DEFAULT '',
    body TEXT DEFAULT '',
    related_gallery_filter TEXT,
    published INTEGER DEFAULT 1,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_gallery_sort ON gallery_items(sort_order);
  CREATE INDEX IF NOT EXISTS idx_news_sort ON news_articles(sort_order);
`);

// Optional Azerbaijani/Russian variants of the landing page's title/excerpt/
// category — title/category/excerpt themselves stay plain English text (what
// the Content page's fields have always shown and saved), so the CRM's news
// list and edit form keep working exactly as before. When a variant is
// blank, the public site just falls back to the English text.
const NEWS_LANG_COLUMNS = ['title_az', 'title_ru', 'excerpt_az', 'excerpt_ru', 'category_az', 'category_ru'];
for (const col of NEWS_LANG_COLUMNS) {
  if (!columnExists('news_articles', col)) db.exec(`ALTER TABLE news_articles ADD COLUMN ${col} TEXT`);
}

// Insert default settings if not present
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
const defaults = {
  timezone: process.env.TIMEZONE || 'Asia/Baku',
  teacher_whatsapp: process.env.TEACHER_WHATSAPP || '',
  payment_cycle_lessons: process.env.PAYMENT_CYCLE_LESSONS || '8',
  payment_reminder_days: process.env.PAYMENT_REMINDER_DAYS || '3,7',
  default_reminder_minutes: process.env.DEFAULT_REMINDER_MINUTES || '60',
  weekly_report_day: '1',
  weekly_report_time: '09:00',
  excused_absence_limit_per_month: '1',
  // Daytime send window (24h, in the configured timezone). No automated
  // WhatsApp messages are sent outside these hours — they wait until it opens.
  send_window_start: '9',
  send_window_end: '21',
  // CRM login. Password stored as a salted scrypt hash (scrypt$salt$hash), never plaintext.
  auth_username: process.env.AUTH_USERNAME || 'abdullashabanov',
  auth_password_hash: process.env.AUTH_PASSWORD_HASH || 'scrypt$94b739374428aef6b0b16ca5278e458a$69e1e47703974fb65e065e1265bfbbb5c8db28159920cc642670c65cd16eebde99fb4ee69e1973ab2f5c35ab15a5237e5e8fc56d2c21a8a7faada2f393985f90',
};

const insertDefaults = db.transaction(() => {
  for (const [k, v] of Object.entries(defaults)) {
    insertSetting.run(k, v);
  }
});
insertDefaults();

// --- Academy coach ---
// Make sure the academy's own coach exists with the real contact number,
// without disturbing a number that has been edited in the CRM.
const HEAD_COACH = { name: 'Abdulla Shabanov', whatsapp: '994703900007' };
const PLACEHOLDER_NUMBERS = ['', '994501234567', '994XXXXXXXXX'];
{
  const existing = db.prepare('SELECT id, whatsapp_number FROM coaches WHERE name = ?').get(HEAD_COACH.name);
  if (!existing) {
    db.prepare('INSERT INTO coaches (name, whatsapp_number) VALUES (?, ?)').run(HEAD_COACH.name, HEAD_COACH.whatsapp);
    console.log(`[DB] Added coach ${HEAD_COACH.name}`);
  } else if (PLACEHOLDER_NUMBERS.includes(existing.whatsapp_number || '')) {
    db.prepare("UPDATE coaches SET whatsapp_number = ?, updated_at = datetime('now') WHERE id = ?")
      .run(HEAD_COACH.whatsapp, existing.id);
    console.log(`[DB] Set ${HEAD_COACH.name}'s WhatsApp number`);
  }
  // The weekly report goes to this number unless one has been configured.
  const teacher = db.prepare("SELECT value FROM settings WHERE key = 'teacher_whatsapp'").get();
  if (!teacher || !teacher.value) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('teacher_whatsapp', ?)").run(HEAD_COACH.whatsapp);
  }
}

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, String(value));
}

// Recompute a student's lessons_since_payment from the lesson rows that actually
// count toward payment since their last confirmed payment.
//
// Deriving the counter instead of incrementing/decrementing it makes attendance
// idempotent: re-confirming or editing the same lesson can never inflate the
// count. datetime() is used on both sides because payments.confirmed_at is
// sometimes 'YYYY-MM-DD HH:MM:SS' and sometimes ISO, as is lessons.occurred_at.
// The latest payment is found with datetime() too: MAX() on the raw text
// would rank any ISO value above a same-day space-separated one.
function lastPaymentAt(studentId) {
  const row = db.prepare('SELECT confirmed_at FROM payments WHERE student_id = ? ORDER BY datetime(confirmed_at) DESC, id DESC LIMIT 1').get(studentId);
  return row ? row.confirmed_at : null;
}

function recomputeLessonsSincePayment(studentId) {
  const last = { t: lastPaymentAt(studentId) };
  const since = last && last.t ? last.t : null;
  const row = db.prepare(`
    SELECT COUNT(*) AS c FROM lessons
    WHERE student_id = ? AND counts_toward_payment = 1
      AND (? IS NULL OR datetime(occurred_at) > datetime(?))
  `).get(studentId, since, since);
  const adj = db.prepare('SELECT COALESCE(lessons_adjustment, 0) AS a FROM students WHERE id = ?').get(studentId);
  const total = Math.max(0, row.c + (adj ? adj.a : 0));
  db.prepare("UPDATE students SET lessons_since_payment = ?, updated_at = datetime('now') WHERE id = ?")
    .run(total, studentId);
  return total;
}

// Records the payment a new student already handed over before their first
// lesson — the academy collects one cycle up front, so by the time they're
// added to the CRM the money's already in hand. Student rows default to
// lessons_since_payment = 0 and payment_status = 'paid', so there's nothing
// to reset here; this just makes sure that collected payment shows up in
// revenue stats instead of being invisible until their *second* payment.
const INITIAL_PAYMENT_NOTE = 'Initial payment on enrollment';
// `at` back-dates it to when the student joined, used when the first payment
// is recorded later: it must not move the start of the counted lessons.
function recordInitialPayment(studentId, amount, at) {
  if (!amount || amount <= 0) return false;
  const cycle = cycleFor(studentId);
  db.prepare(`INSERT INTO payments (student_id, amount, lessons_covered, confirmed_at, notes)
    VALUES (?, ?, ?, ?, ?)`).run(studentId, amount, cycle, at || new Date().toISOString(), INITIAL_PAYMENT_NOTE);
  return true;
}

// Lessons in one payment cycle ("a month") for a student: their own number
// (4 for someone who comes once a week) or the academy's setting.
function defaultCycle() { return parseInt(getSetting('payment_cycle_lessons'), 10) || 8; }
function cycleFor(student) {
  const s = typeof student === 'object' && student ? student
    : db.prepare('SELECT lessons_per_cycle FROM students WHERE id = ?').get(student);
  const own = s && Number(s.lessons_per_cycle);
  return own > 0 ? own : defaultCycle();
}

// Delete a payment entered by mistake (a double click, the wrong student).
// Income totals are sums over this table, so they drop with it. When it was
// the student's latest payment, their lesson count goes back to what it was
// before it: the lessons it closed off count again, plus anything recorded
// since. Payments made before lateness was stored only restore approximately.
function deletePayment(paymentId) {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!p) return null;
  return db.transaction(() => {
    const wasLatest = db.prepare('SELECT id FROM payments WHERE student_id = ? ORDER BY datetime(confirmed_at) DESC, id DESC LIMIT 1').get(p.student_id);
    db.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
    const s = db.prepare('SELECT COALESCE(lessons_adjustment, 0) AS adj FROM students WHERE id = ?').get(p.student_id);
    if (s && wasLatest && wasLatest.id === p.id && p.lessons_late != null) {
      const prev = lastPaymentAt(p.student_id);
      // The count at the moment of payment was covered + late; what came from
      // lesson rows then is recounted by recompute, the rest was adjustment.
      const fromLessons = db.prepare(`SELECT COUNT(*) AS c FROM lessons
        WHERE student_id = ? AND counts_toward_payment = 1
          AND (? IS NULL OR datetime(occurred_at) > datetime(?)) AND datetime(occurred_at) <= datetime(?)`)
        .get(p.student_id, prev, prev, p.confirmed_at).c;
      const adjBefore = (p.lessons_covered || 0) + p.lessons_late - fromLessons;
      db.prepare("UPDATE students SET lessons_adjustment = ?, updated_at = datetime('now') WHERE id = ?")
        .run(s.adj - p.lessons_late + adjBefore, p.student_id);
    }
    const total = recomputeLessonsSincePayment(p.student_id);
    syncPaymentStatus(p.student_id);
    return { student_id: p.student_id, amount: p.amount || 0, lessons_since_payment: total };
  })();
}

// paid while under one cycle, due from then on (overdue is kept: it records
// that reminders already ran out).
function syncPaymentStatus(studentId) {
  const cycle = cycleFor(studentId);
  db.prepare(`UPDATE students SET payment_status = CASE
      WHEN lessons_since_payment < ? THEN 'paid'
      WHEN payment_status = 'overdue' THEN 'overdue' ELSE 'due' END
    WHERE id = ?`).run(cycle, studentId);
}

// --- WhatsApp Cloud API (official bot) ---
// Separate from the Baileys tables: the Cloud API addresses people by their
// wa_id (phone number in international format, no +), keeps a 24-hour window
// in which free-form replies are allowed, and re-delivers webhooks until it
// gets a 200, so inbound messages have to be de-duplicated by their id.
db.exec(`
  CREATE TABLE IF NOT EXISTS wa_contacts (
    wa_id TEXT PRIMARY KEY,
    profile_name TEXT DEFAULT '',
    student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
    registration_id INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
    role TEXT CHECK(role IN ('admin','parent','student','unknown')) DEFAULT 'unknown',
    -- last inbound drives the 24h free-form window
    last_inbound_at TEXT,
    last_outbound_at TEXT,
    blocked INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  -- One row per conversation in progress (registration wizard, payment entry…).
  CREATE TABLE IF NOT EXISTS wa_state (
    wa_id TEXT PRIMARY KEY REFERENCES wa_contacts(wa_id) ON DELETE CASCADE,
    flow TEXT NOT NULL,
    step TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    expires_at TEXT,
    updated_at TEXT DEFAULT (datetime('now'))
  );

  -- Idempotency + audit for everything Meta delivers to the webhook.
  CREATE TABLE IF NOT EXISTS wa_inbox (
    message_id TEXT PRIMARY KEY,
    wa_id TEXT,
    type TEXT,
    body TEXT,
    payload TEXT,
    handled INTEGER DEFAULT 0,
    error TEXT,
    received_at TEXT DEFAULT (datetime('now'))
  );

  -- Delivery status per outbound message (sent → delivered → read, or failed).
  CREATE TABLE IF NOT EXISTS wa_outbox (
    message_id TEXT PRIMARY KEY,
    wa_id TEXT,
    kind TEXT,
    body TEXT,
    status TEXT DEFAULT 'accepted',
    error_code INTEGER,
    error_title TEXT,
    conversation_id TEXT,
    pricing_category TEXT,
    sent_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_wa_inbox_wa ON wa_inbox(wa_id, received_at);
  CREATE INDEX IF NOT EXISTS idx_wa_outbox_wa ON wa_outbox(wa_id, sent_at);
  CREATE INDEX IF NOT EXISTS idx_wa_contacts_student ON wa_contacts(student_id);
`);

// A free-form reply is only allowed within 24h of the person's last message;
// outside it, Meta requires an approved template. Everything that sends a
// message checks this first.
function withinServiceWindow(waId) {
  const row = db.prepare(`SELECT last_inbound_at FROM wa_contacts WHERE wa_id = ?`).get(waId);
  if (!row || !row.last_inbound_at) return false;
  const seen = db.prepare(
    `SELECT (julianday('now') - julianday(?)) * 24 AS hours`
  ).get(row.last_inbound_at);
  return seen.hours < 24;
}

// --- Payment lateness ---
// payments.lessons_late: how many lessons past the cycle the student already
// was when this payment was confirmed (0 = on time). NULL for the payment taken
// at enrolment, which is not a monthly payment anyone could be late with.
if (!columnExists('payments', 'lessons_late')) {
  db.exec('ALTER TABLE payments ADD COLUMN lessons_late INTEGER');
  backfillLessonsLate();
}

// Rebuild lateness for payments made before it was recorded, by replaying each
// student's lessons and payments in order. created_at is the moment of the
// click; confirmed_at was back-dated by an earlier version. Manual +/- changes
// have no history, so lateness that came only from those cannot be recovered.
function backfillLessonsLate() {
  const countLessons = db.prepare(`SELECT COUNT(*) AS c FROM lessons
    WHERE student_id = ? AND counts_toward_payment = 1
      AND (? IS NULL OR datetime(occurred_at) > datetime(?)) AND datetime(occurred_at) <= datetime(?)`);
  const setLate = db.prepare('UPDATE payments SET lessons_late = ? WHERE id = ?');
  db.transaction(() => {
    let studentId = null, carry = 0, prev = null;
    for (const p of db.prepare('SELECT * FROM payments ORDER BY student_id, datetime(created_at), id').all()) {
      if (p.student_id !== studentId) { studentId = p.student_id; carry = 0; prev = null; }
      const at = p.created_at || p.confirmed_at;
      const total = carry + countLessons.get(studentId, prev, prev, at).c;
      prev = at;
      carry = 0;
      if (p.notes === INITIAL_PAYMENT_NOTE) continue;
      const cycle = cycleFor(studentId);
      // Fewer lessons covered than a full cycle means it was paid early.
      if (p.lessons_covered == null || p.lessons_covered >= cycle) carry = Math.max(0, total - cycle);
      setLate.run(carry, p.id);
    }
  })();
}

// Confirm one month's payment. A payment covers exactly one cycle; anything
// beyond it rolls into the next as an adjustment, whether it came from real
// attendance or a manual +/-. Shared by the CRM and the WhatsApp bot.
function confirmPayment(studentId, amount, notes) {
  const student = db.prepare('SELECT lessons_since_payment FROM students WHERE id = ?').get(studentId);
  if (!student) return null;
  const cycle = cycleFor(studentId);
  const total = student.lessons_since_payment;
  const remainder = Math.max(0, total - cycle);
  return db.transaction(() => {
    db.prepare(`INSERT INTO payments (student_id, amount, lessons_covered, lessons_late, confirmed_at, notes) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(studentId, amount || 0, Math.min(total, cycle), remainder, new Date().toISOString(), notes || '');
    db.prepare(`UPDATE students SET lessons_adjustment = ?, payment_status = 'paid', payment_excuse_reason = NULL, overdue_warned_at_lessons = NULL, updated_at = datetime('now') WHERE id = ?`)
      .run(remainder, studentId);
    db.prepare('DELETE FROM payment_reminders WHERE student_id = ?').run(studentId);
    const left = recomputeLessonsSincePayment(studentId);
    // Paying one month of several still leaves the student due.
    syncPaymentStatus(studentId);
    return left;
  })();
}

// Current students who were at least `minLate` lessons late for `minMonths`
// months in a row, up to now. Months still unpaid count as soon as they are
// that late; one month paid in time ends the run.
function repeatLatePayers(minLate = 3, minMonths = 3) {
  const paymentsOf = db.prepare(`SELECT amount, lessons_late, confirmed_at, created_at FROM payments
    WHERE student_id = ? AND lessons_late IS NOT NULL ORDER BY datetime(created_at) DESC, id DESC`);
  const out = [];
  for (const s of db.prepare(`SELECT s.*, g.name AS group_name FROM students s
      LEFT JOIN groups g ON g.id = s.group_id WHERE s.active = 1`).all()) {
    const months = []; // newest first
    const cycle = cycleFor(s);
    for (let late = s.lessons_since_payment - cycle; late >= minLate; late -= cycle) {
      months.unshift({ paid_at: null, late });
    }
    for (const p of paymentsOf.all(s.id)) {
      if (p.lessons_late < minLate) break;
      months.push({ paid_at: p.created_at || p.confirmed_at, late: p.lessons_late });
    }
    if (months.length >= minMonths) out.push({ ...s, late_months: months });
  }
  return out.sort((a, b) => b.late_months.length - a.late_months.length || a.name.localeCompare(b.name));
}

// Absences entered ahead of time for a lesson that has not happened yet.
// Applied when that lesson is recorded (automatically or by the teacher).
db.exec(`
  CREATE TABLE IF NOT EXISTS planned_absences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    slot_time TEXT NOT NULL,
    excused INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(student_id, group_id, date, slot_time)
  );
`);

// --- Students in more than one group ---
// A student can attend a second group (e.g. Monday with one group, Thursday
// with another). students.group_id stays their main group; extra groups are
// listed here. Lessons are recorded per group, and every lesson counts toward
// the same payment cycle.
db.exec(`
  CREATE TABLE IF NOT EXISTS student_groups (
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    created_at TEXT DEFAULT (datetime('now')),
    PRIMARY KEY (student_id, group_id)
  );
`);
// SQL condition "student s belongs to group ?"; pass the group id twice.
const IN_GROUP = '(s.group_id = ? OR s.id IN (SELECT student_id FROM student_groups WHERE group_id = ?))';
function groupMembers(groupId, extra = '', ...params) {
  return db.prepare(`SELECT s.* FROM students s WHERE s.active = 1 AND ${IN_GROUP} ${extra} ORDER BY s.name, s.surname`)
    .all(groupId, groupId, ...params);
}
function extraGroupIds(studentId) {
  return db.prepare('SELECT group_id FROM student_groups WHERE student_id = ?').all(studentId).map(r => r.group_id);
}
function setExtraGroups(studentId, groupIds) {
  const main = db.prepare('SELECT group_id FROM students WHERE id = ?').get(studentId);
  const ids = [...new Set((groupIds || []).map(Number).filter(id => id > 0 && id !== (main && main.group_id)))];
  db.transaction(() => {
    db.prepare('DELETE FROM student_groups WHERE student_id = ?').run(studentId);
    const ins = db.prepare('INSERT OR IGNORE INTO student_groups (student_id, group_id) SELECT ?, id FROM groups WHERE id = ?');
    for (const g of ids) ins.run(studentId, g);
  })();
}

// --- Academy-wide pauses (holidays, breaks) ---
// A pause stops every lesson of every group between two dates. It is stored
// as whole-day cancellations tagged with the pause, so everything that
// already respects a cancelled lesson (auto-lessons, the timetable,
// attendance, calendars, the bot) skips those days. Removing the pause
// removes only its own cancellations.
db.exec(`
  CREATE TABLE IF NOT EXISTS pauses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    reason TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );
`);
if (!columnExists('lesson_cancellations', 'pause_id')) db.exec('ALTER TABLE lesson_cancellations ADD COLUMN pause_id INTEGER');

function datesBetween(start, end) {
  const out = [];
  const d = new Date(start + 'T00:00:00Z'), last = new Date(end + 'T00:00:00Z');
  while (d <= last) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
function applyPause(p, groupIds) {
  const reason = p.reason ? `Pause: ${p.reason}` : 'Pause';
  const has = db.prepare('SELECT 1 FROM lesson_cancellations WHERE group_id = ? AND date = ? AND slot_time IS NULL');
  const ins = db.prepare('INSERT INTO lesson_cancellations (group_id, slot_time, date, reason, pause_id) VALUES (?, NULL, ?, ?, ?)');
  for (const date of datesBetween(p.start_date, p.end_date)) {
    for (const g of groupIds) if (!has.get(g, date)) ins.run(g, date, reason, p.id);
  }
}
function createPause(start, end, reason) {
  const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  if (!ok(start) || !ok(end) || end < start) throw Object.assign(new Error('Choose a start and an end date'), { status: 400 });
  if (datesBetween(start, end).length > 366) throw Object.assign(new Error('A pause can be at most one year long'), { status: 400 });
  return db.transaction(() => {
    const id = db.prepare('INSERT INTO pauses (start_date, end_date, reason) VALUES (?, ?, ?)').run(start, end, String(reason || '').slice(0, 200)).lastInsertRowid;
    applyPause(db.prepare('SELECT * FROM pauses WHERE id = ?').get(id), db.prepare('SELECT id FROM groups').all().map(g => g.id));
    return id;
  })();
}
function deletePause(id) {
  return db.transaction(() => {
    db.prepare('DELETE FROM lesson_cancellations WHERE pause_id = ?').run(id);
    return db.prepare('DELETE FROM pauses WHERE id = ?').run(id).changes > 0;
  })();
}
// A group created during a pause is paused too.
function applyPausesToGroup(groupId) {
  for (const p of db.prepare("SELECT * FROM pauses WHERE end_date >= date('now')").all()) applyPause(p, [groupId]);
}

// student_id -> excused (true/false) for one group's slot on a local date.
function plannedAbsences(groupId, date, slotTime) {
  const rows = db.prepare('SELECT student_id, excused FROM planned_absences WHERE group_id = ? AND date = ? AND slot_time = ?')
    .all(groupId, date, slotTime || '');
  return new Map(rows.map(r => [r.student_id, !!r.excused]));
}

module.exports = db;
module.exports.lastPaymentAt = lastPaymentAt;
module.exports.deletePayment = deletePayment;
module.exports.syncPaymentStatus = syncPaymentStatus;
module.exports.plannedAbsences = plannedAbsences;
module.exports.INITIAL_PAYMENT_NOTE = INITIAL_PAYMENT_NOTE;
module.exports.confirmPayment = confirmPayment;
module.exports.repeatLatePayers = repeatLatePayers;
module.exports.cycleFor = cycleFor;
module.exports.defaultCycle = defaultCycle;
module.exports.IN_GROUP = IN_GROUP;
module.exports.groupMembers = groupMembers;
module.exports.extraGroupIds = extraGroupIds;
module.exports.setExtraGroups = setExtraGroups;
module.exports.createPause = createPause;
module.exports.deletePause = deletePause;
module.exports.applyPausesToGroup = applyPausesToGroup;
module.exports.withinServiceWindow = withinServiceWindow;
module.exports.getSetting = getSetting;
module.exports.setSetting = setSetting;
module.exports.recomputeLessonsSincePayment = recomputeLessonsSincePayment;
module.exports.recordInitialPayment = recordInitialPayment;
