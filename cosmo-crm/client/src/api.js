const BASE = '/api';
const TOKEN_KEY = 'cosmo_crm_token';

export function getToken() { return localStorage.getItem(TOKEN_KEY); }
export function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

function authHeaders() {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

function handleUnauthorized() {
  setToken(null);
  // Force back to the login gate.
  if (typeof window !== 'undefined') window.location.reload();
}

async function request(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...opts.headers },
    ...opts,
    body: opts.body ? (opts.body instanceof FormData ? opts.body : JSON.stringify(opts.body)) : undefined,
  });
  if (res.status === 401) { handleUnauthorized(); throw new Error('Unauthorized'); }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

function upload(path, formData) {
  return fetch(`${BASE}${path}`, { method: 'POST', body: formData, headers: authHeaders() }).then(r => {
    if (r.status === 401) { handleUnauthorized(); throw new Error('Unauthorized'); }
    return r.json();
  });
}

const api = {
  // Auth
  login: (username, password) => request('/auth/login', { method: 'POST', body: { username, password } }),

  // Dashboard
  dashboard: () => request('/reports/dashboard'),

  // Coaches
  getCoaches: () => request('/coaches'),
  createCoach: (data) => request('/coaches', { method: 'POST', body: data }),
  updateCoach: (id, data) => request(`/coaches/${id}`, { method: 'PUT', body: data }),
  deleteCoach: (id) => request(`/coaches/${id}`, { method: 'DELETE' }),

  // Students
  getStudents: (params) => {
    const q = new URLSearchParams(params).toString();
    return request(`/students?${q}`);
  },
  getStudent: (id) => request(`/students/${id}`),
  createStudent: (data) => request('/students', { method: 'POST', body: data }),
  updateStudent: (id, data) => request(`/students/${id}`, { method: 'PUT', body: data }),
  deleteStudent: (id) => request(`/students/${id}`, { method: 'DELETE' }),
  excuseStudent: (id, lessonId) => request(`/students/${id}/excuse`, { method: 'POST', body: { lesson_id: lessonId } }),
  confirmPayment: (id, data) => request(`/students/${id}/pay`, { method: 'POST', body: data }),
  setPaymentReason: (id, reason) => request(`/students/${id}/payment-reason`, { method: 'POST', body: { reason } }),
  adjustLessons: (id, delta) => request(`/students/${id}/adjust-lessons`, { method: 'POST', body: { delta } }),
  studentHistory: (id) => request(`/students/${id}/history`),
  repeatLateStudents: () => request('/students/repeat-late'),
  recentStudents: (days = 90) => request(`/students/recent?days=${days}`),
  recordInitialPayment: (id, amount) => request(`/students/${id}/initial-payment`, { method: 'POST', body: { amount } }),
  formerStudents: (q = '') => request(`/students/former${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  reactivateStudent: (id) => request(`/students/${id}/reactivate`, { method: 'POST' }),
  refreshRatings: (id) => request(`/students/${id}/refresh-ratings`, { method: 'POST' }),
  delayPayment: (id, days) => request(`/students/${id}/delay`, { method: 'POST', body: { days } }),

  // Groups
  getGroups: () => request('/groups'),
  getGroup: (id) => request(`/groups/${id}`),
  createGroup: (data) => request('/groups', { method: 'POST', body: data }),
  updateGroup: (id, data) => request(`/groups/${id}`, { method: 'PUT', body: data }),
  deleteGroup: (id) => request(`/groups/${id}`, { method: 'DELETE' }),
  updateSchedules: (id, schedules) => request(`/groups/${id}/schedules`, { method: 'PUT', body: { schedules } }),
  markLessonDone: (id, absentIds = []) => request(`/groups/${id}/lesson-done`, { method: 'POST', body: { absentIds } }),
  takeAttendance: (id, absences = [], slot_time = null) => request(`/groups/${id}/attendance`, { method: 'POST', body: { absences, slot_time } }),
  cancelLesson: (groupId, data) => request(`/groups/${groupId}/cancel-lesson`, { method: 'POST', body: data }),
  restoreLesson: (groupId, data) => request(`/groups/${groupId}/restore-lesson`, { method: 'POST', body: data }),
  cancelDay: (data) => request('/groups/cancel-day', { method: 'POST', body: data }),
  recordAbsence: (groupId, studentId, { excused, present, lesson_number } = {}) =>
    request(`/groups/${groupId}/record-absence`, { method: 'POST', body: { student_id: studentId, excused, present, lesson_number } }),
  suspendStudent: (groupId, studentId, lessons, indefinite) => request(`/groups/${groupId}/suspend-student`, { method: 'POST', body: { student_id: studentId, lessons, indefinite } }),
  unsuspendStudent: (groupId, studentId) => request(`/groups/${groupId}/unsuspend-student`, { method: 'POST', body: { student_id: studentId } }),

  // Lessons
  getLessons: (params) => {
    const q = new URLSearchParams(params).toString();
    return request(`/lessons?${q}`);
  },
  getLessonStats: () => request('/lessons/stats'),

  // Attendance
  attendanceDay: (date) => request(`/attendance/day?date=${date}`),
  attendanceMonth: (month) => request(`/attendance/month?month=${month}`),
  attendanceMatrix: (groupId, month) => request(`/attendance/matrix?group_id=${groupId}&month=${month}`),
  setSlotAttendance: (data) => request('/attendance/slot', { method: 'POST', body: data }),
  studentAbsenceOptions: (id) => request(`/attendance/student/${id}`),
  setStudentAbsence: (id, data) => request(`/attendance/student/${id}`, { method: 'POST', body: data }),
  getFinance: () => request('/reports/finance'),
  getPauses: () => request('/pauses'),
  createPause: (data) => request('/pauses', { method: 'POST', body: data }),
  deletePause: (id) => request(`/pauses/${id}`, { method: 'DELETE' }),

  // Homeworks — each group owns its own queue now, built on the group's own page.
  getGroupHomeworks: (groupId) => request(`/homeworks/group/${groupId}`),
  uploadGroupHomeworks: (groupId, formData) => upload(`/homeworks/group/${groupId}/upload`, formData),
  addGroupHomework: (groupId, data) => request(`/homeworks/group/${groupId}/add`, { method: 'POST', body: data }),
  reorderGroupHomeworks: (groupId, order) => request(`/homeworks/group/${groupId}/reorder`, { method: 'PUT', body: { order } }),
  updateHomework: (id, data) => request(`/homeworks/${id}`, { method: 'PUT', body: data }),
  deleteHomework: (id) => request(`/homeworks/${id}`, { method: 'DELETE' }),

  // Payments
  getPayments: (params) => {
    const q = new URLSearchParams(params).toString();
    return request(`/payments?${q}`);
  },
  getPaymentSummary: () => request('/payments/summary'),
  getPaymentTotals: () => request('/payments/totals'),
  deletePayment: (id) => request(`/payments/${id}`, { method: 'DELETE' }),
  getPaymentReminders: () => request('/payments/reminders'),

  // Settings
  getSettings: () => request('/settings'),
  updateSettings: (data) => request('/settings', { method: 'PUT', body: data }),
  getSendLog: (params) => {
    const q = new URLSearchParams(params).toString();
    return request(`/settings/send-log?${q}`);
  },

  // Registrations
  getRegistrations: (status) => request(`/registrations${status ? `?status=${status}` : ''}`),
  updateRegistration: (id, data) => request(`/registrations/${id}`, { method: 'PUT', body: data }),
  deleteRegistration: (id) => request(`/registrations/${id}`, { method: 'DELETE' }),
  enrollRegistration: (id, data) => request(`/registrations/${id}/enroll`, { method: 'POST', body: data }),

  // Landing-page content (gallery + news)
  getGallery: () => request('/content/gallery'),
  createGalleryItem: (data) => request('/content/gallery', { method: 'POST', body: data }),
  updateGalleryItem: (id, data) => request(`/content/gallery/${id}`, { method: 'PUT', body: data }),
  deleteGalleryItem: (id) => request(`/content/gallery/${id}`, { method: 'DELETE' }),
  getNews: () => request('/content/news'),
  createNews: (data) => request('/content/news', { method: 'POST', body: data }),
  updateNews: (id, data) => request(`/content/news/${id}`, { method: 'PUT', body: data }),
  deleteNews: (id) => request(`/content/news/${id}`, { method: 'DELETE' }),
  uploadContentImage: (formData) => upload('/content/upload', formData),

  // Reports
  getWeeklyReports: () => request('/reports/weekly'),
  getMonthlyRevenue: (months) => request(`/reports/revenue-monthly${months ? `?months=${months}` : ''}`),

  // WhatsApp
  waStatus: () => request('/whatsapp/status'),
  waRefreshGroups: () => request('/whatsapp/refresh-groups', { method: 'POST' }),
  waReconnect: () => request('/whatsapp/reconnect', { method: 'POST' }),
  waDisconnect: () => request('/whatsapp/disconnect', { method: 'POST' }),
  waSendTest: (data) => request('/whatsapp/send-test', { method: 'POST', body: data }),

  // Official Cloud API bot
  waCloudStatus: () => request('/whatsapp-cloud/status'),
  waCloudSaveSettings: (data) => request('/whatsapp-cloud/settings', { method: 'PUT', body: data }),
  waCloudTemplates: () => request('/whatsapp-cloud/templates'),
  waCloudSend: (data) => request('/whatsapp-cloud/send', { method: 'POST', body: data }),
  waCloudConversations: () => request('/whatsapp-cloud/conversations'),
  waCloudConversation: (waId) => request(`/whatsapp-cloud/conversations/${waId}`),
};

export default api;
