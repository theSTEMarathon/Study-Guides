/* Study Guide: calendar, tasks, goals, planner, appointments, birthdays, activities and reminders.
   Everything is stored in this browser (localStorage), so it works on GitHub Pages without a server. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, signOut, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
/* Your Firebase web config. It is safe to be public: the Firestore rules protect the data. */
const firebaseConfig = {
  apiKey: "AIzaSyBr4Z8dS28gu-WANkTccnwyONZn-SUZ0c4",
  authDomain: "study-guide-17c4c.firebaseapp.com",
  projectId: "study-guide-17c4c",
  storageBucket: "study-guide-17c4c.firebasestorage.app",
  messagingSenderId: "1022397405596",
  appId: "1:1022397405596:web:9600a7e19823271dc79059"
};
const fbApp = initializeApp(firebaseConfig), fbAuth = getAuth(fbApp), fbDb = getFirestore(fbApp);
(function () {
  'use strict';
  const $ = (s, e) => (e || document).querySelector(s), $$ = (s, e) => [...(e || document).querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = 'study-guide-v2';
  const TYPES = { study: ['Study session', '', '#685ce7'], task: ['Task', 'blue', '#4886c4'], appointment: ['Appointment', 'green', '#27966f'], birthday: ['Birthday', 'pink', '#d3638f'], activity: ['Activity', 'orange', '#d28a36'], exam: ['Exam', 'red', '#d0485a'], reminder: ['Reminder', 'gray', '#858ba3'], goal: ['Goal', 'teal', '#16808a'] };
  const TITLES = { dashboard: 'Your study dashboard', calendar: 'Academic calendar', planner: 'AI study planner', tasks: 'Tasks', goals: 'Goals', textbooks: 'My textbooks', subjects: 'My subjects', reminders: 'Reminders', progress: 'Your progress', settings: 'Profile and settings' };

  /* ---------- helpers ---------- */
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  const today = () => ymd(new Date());
  const uid = () => Math.random().toString(36).slice(2, 10);
  const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const toT = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const fmtT = t => (t ? new Date(2000, 0, 1, ...t.split(':').map(Number)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
  const fmtD = (s, o) => parse(s).toLocaleDateString([], o || { weekday: 'short', day: 'numeric', month: 'short' });
  const empty = m => `<div class="empty-state">${m}</div>`;
  let toastTimer;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4500); }

  /* ---------- data ---------- */
  const def = () => ({ profile: { name: 'Alex Morgan', country: '', level: '', curriculum: '' }, items: [], books: [], goals: [], subjects: [], lead: 30 });
  let S;
  try { S = Object.assign(def(), JSON.parse(localStorage.getItem(KEY))); } catch { S = def(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* cloud copy still saves */ } cloudPush(); };

  function on(date) {
    const out = [];
    for (const it of S.items) {
      let hit = it.date === date;
      if (!hit && it.repeat && it.repeat !== 'none' && date > it.date) {
        const a = parse(it.date), b = parse(date);
        hit = it.repeat === 'daily' || (it.repeat === 'weekly' && a.getDay() === b.getDay()) || (it.repeat === 'yearly' && a.getMonth() === b.getMonth() && a.getDate() === b.getDate());
      }
      if (hit) out.push(it);
    }
    S.goals.forEach(g => { if (g.date === date) out.push({ id: g.id, type: 'goal', title: g.title, date, goal: true }); });
    return out.sort((a, b) => (a.start || '') < (b.start || '') ? -1 : 1);
  }
  const subjectNames = () => [...new Set([...S.subjects, ...S.books.map(b => b.subject), ...S.items.filter(i => i.type === 'study').map(i => i.subject)].filter(Boolean))];
  const stats = n => { const l = S.items.filter(i => i.type === 'study' && i.subject === n); return { total: l.length, done: l.filter(i => i.done).length }; };

  /* ---------- rows ---------- */
  function row(it, d) {
    const T = TYPES[it.type] || TYPES.reminder, done = it.done && (!it.repeat || it.repeat === 'none');
    const meta = [T[0], it.subject, it.topic, d && d !== today() ? fmtD(d) : ''].filter(Boolean).map(esc).join(' – ');
    return `<div class="session-row"><div class="session-color" style="background:${T[2]}"></div><div class="session-time">${it.start ? fmtT(it.start) : 'All day'}</div><div class="session-info"><strong>${esc(it.title)}</strong><small>${meta}</small></div>${it.goal ? '' : `<button class="check-btn ${done ? 'done' : ''}" data-act="toggle" data-id="${it.id}">${done ? '✓ Done' : 'Mark done'}</button><button class="check-btn" data-act="edit" data-id="${it.id}">Edit</button>`}</div>`;
  }
  const bars = list => list.length ? list.map(n => { const s = stats(n), p = s.total ? Math.round(s.done / s.total * 100) : 0; return `<div class="progress-item"><strong>${esc(n)}</strong><small>${s.done}/${s.total} sessions</small><div class="progress-track"><div class="progress-fill" style="width:${p}%"></div></div></div>`; }).join('') : empty('Add a subject, textbook or study session to see progress here.');

  /* ---------- views ---------- */
  function renderDashboard() {
    const study = S.items.filter(i => i.type === 'study'), done = study.filter(i => i.done);
    const week = addDays(today(), -6), hrs = done.filter(i => i.date >= week && i.start && i.end).reduce((a, i) => a + (mins(i.end) - mins(i.start)), 0) / 60;
    $('#weekHours').textContent = (Math.round(hrs * 10) / 10) + 'h';
    $('#completedCount').textContent = done.length;
    $('#bookCount').textContent = S.books.length;
    $('#completionRate').textContent = (study.length ? Math.round(done.length / study.length * 100) : 0) + '%';
    const t = on(today());
    $('#todaySessions').innerHTML = t.length ? t.map(i => row(i)).join('') : empty('Nothing scheduled today. Add something from the calendar.');
    const ex = S.items.filter(i => i.type === 'exam' && i.date >= today()).sort((a, b) => a.date < b.date ? -1 : 1).slice(0, 4);
    $('#upcomingExams').innerHTML = ex.length ? ex.map(e => `<div class="exam-item"><div class="exam-date"><strong>${parse(e.date).getDate()}</strong><small>${fmtD(e.date, { month: 'short' })}</small></div><div><strong>${esc(e.title)}</strong><p>${e.subject ? esc(e.subject) + ' – ' : ''}${Math.round((parse(e.date) - parse(today())) / 864e5)} days to go</p></div></div>`).join('') : empty('No exams yet. Add one from the calendar.');
    $('#subjectProgress').innerHTML = bars(subjectNames());
  }

  let anchor = today();
  function renderCalendar() {
    const week = $('#calendarView').value === 'week', a = parse(anchor);
    let start, count = 7, cur = a.getMonth();
    if (week) { start = addDays(anchor, -a.getDay()); $('#monthTitle').textContent = fmtD(start, { day: 'numeric', month: 'short' }) + ' – ' + fmtD(addDays(start, 6), { day: 'numeric', month: 'short', year: 'numeric' }); }
    else { const f = new Date(a.getFullYear(), a.getMonth(), 1); start = addDays(ymd(f), -f.getDay()); count = 42; $('#monthTitle').textContent = a.toLocaleDateString([], { month: 'long', year: 'numeric' }); }
    let h = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div class="weekday">${d}</div>`).join('');
    for (let i = 0; i < count; i++) {
      const d = addDays(start, i), ev = on(d), max = week ? 99 : 3;
      h += `<div class="day-cell ${week ? 'week' : ''} ${!week && parse(d).getMonth() !== cur ? 'other-month' : ''} ${d === today() ? 'today' : ''}" data-date="${d}"><div class="day-number">${parse(d).getDate()}</div>${ev.slice(0, max).map(e => `<button class="event ${(TYPES[e.type] || TYPES.reminder)[1]} ${e.done && (!e.repeat || e.repeat === 'none') ? 'done' : ''}" data-id="${e.id}" data-goal="${e.goal ? 1 : ''}" data-date="${d}">${e.start ? fmtT(e.start) + ' ' : ''}${esc(e.title)}</button>`).join('')}${ev.length > max ? `<div class="calendar-more">+${ev.length - max} more</div>` : ''}</div>`;
    }
    $('#calendarGrid').innerHTML = h;
    $('#calendarLegend').innerHTML = Object.entries(TYPES).map(([, v]) => `<span class="legend"><i class="dot" style="--c:${v[2]}"></i>${v[0]}</span>`).join('');
  }

  function renderTasks() {
    const t = S.items.filter(i => i.type === 'task').sort((a, b) => (a.done - b.done) || (a.date < b.date ? -1 : 1));
    $('#taskList').innerHTML = t.length ? t.map(i => row(i, i.date)).join('') : empty('No tasks yet. Add your first one.');
  }
  function renderGoals() {
    $('#goalList').innerHTML = S.goals.length ? S.goals.map(g => { const d = g.steps.filter(s => s.done).length, p = g.steps.length ? Math.round(d / g.steps.length * 100) : 0; return `<article class="subject-card"><h3>${esc(g.title)}</h3><p>${g.date ? 'Target: ' + fmtD(g.date) : 'No target date'} – ${p}% done</p><div class="progress-track"><div class="progress-fill" style="width:${p}%"></div></div><div class="goal-steps">${g.steps.map((s, i) => `<label><input type="checkbox" data-act="gstep" data-id="${g.id}" data-i="${i}" ${s.done ? 'checked' : ''}> ${esc(s.t)}</label>`).join('')}</div><button class="text-btn" data-act="delgoal" data-id="${g.id}">Delete goal</button></article>`; }).join('') : empty('No goals yet. Add one and split it into steps.');
  }
  function renderBooks() {
    $('#bookList').innerHTML = S.books.length ? S.books.map(b => `<article class="book-card"><div class="book-cover">📘</div><strong>${esc(b.title)}</strong><p>${esc(b.author)}${b.subject ? ' – ' + esc(b.subject) : ''}</p><div class="book-chapters">${b.chapters.slice(0, 6).map(c => esc(c)).join('<br>') || 'No chapters added'}${b.chapters.length > 6 ? '<br>+' + (b.chapters.length - 6) + ' more' : ''}</div><button class="btn btn-danger" data-act="delbook" data-id="${b.id}">Remove</button></article>`).join('') : empty('Your library is empty. Add a textbook above.');
  }
  function renderSubjects() {
    const n = subjectNames();
    $('#subjectsList').innerHTML = n.length ? n.map(x => { const s = stats(x); return `<article class="subject-card"><h3>${esc(x)}</h3><p>${S.books.filter(b => b.subject === x).length} textbooks – ${s.done}/${s.total} sessions done</p></article>`; }).join('') : empty('No subjects yet. Add one, or add a textbook.');
  }
  function renderReminders() {
    $('#reminderLead').value = String(S.lead);
    const ok = 'Notification' in window;
    $('#notificationStatus').textContent = !ok ? 'This browser does not support notifications. You will still see reminders on this page.' : Notification.permission === 'granted' ? 'Notifications are on. Keep this page open to receive them.' : Notification.permission === 'denied' ? 'Notifications are blocked. Allow them in your browser site settings.' : 'Browser notifications need your permission and this page to be open.';
    let l = [];
    for (let i = 0; i < 14; i++) { const d = addDays(today(), i); on(d).forEach(x => { if (x.start && !x.goal && !(x.done && !x.repeat)) l.push([d, x]); }); }
    $('#reminderList').innerHTML = l.length ? l.map(([d, x]) => row(x, d)).join('') : empty('No timed items in the next 14 days.');
  }
  function renderProgress() {
    const study = S.items.filter(i => i.type === 'study'), done = study.filter(i => i.done), tasks = S.items.filter(i => i.type === 'task');
    const hrs = done.filter(i => i.start && i.end).reduce((a, i) => a + (mins(i.end) - mins(i.start)), 0) / 60;
    $('#progressSummary').innerHTML = `<div><strong>${done.length}</strong><span>Sessions completed</span></div><div><strong>${Math.round(hrs * 10) / 10}h</strong><span>Total study time</span></div><div><strong>${tasks.filter(t => t.done).length}/${tasks.length}</strong><span>Tasks done</span></div>`;
    $('#progressSubjects').innerHTML = bars(subjectNames());
  }
  function renderSettings() {
    const p = S.profile;
    $('#settingsName').value = p.name; $('#settingsCountry').value = p.country; $('#settingsLevel').value = p.level; $('#settingsCurriculum').value = p.curriculum;
    $('#profileName').textContent = p.name || 'Student'; $('#welcomeName').textContent = (p.name || 'there').split(' ')[0];
    $$('.avatar').forEach(a => { a.textContent = (p.name || 'S')[0].toUpperCase(); });
  }
  function renderAll() { renderSettings(); renderDashboard(); renderCalendar(); renderTasks(); renderGoals(); renderBooks(); renderSubjects(); renderReminders(); renderProgress(); }

  /* ---------- navigation ---------- */
  function go(p) {
    if (!TITLES[p]) p = 'dashboard';
    $$('.page').forEach(x => x.classList.toggle('active', x.id === 'page-' + p));
    $$('.nav-link').forEach(x => x.classList.toggle('active', x.dataset.page === p));
    $('#pageTitle').textContent = TITLES[p]; $('#sidebar').classList.remove('open');
    history.replaceState(null, '', '#' + p); renderAll(); window.scrollTo(0, 0);
  }

  /* ---------- calendar entry dialog ---------- */
  const sd = $('#sessionDialog');
  function openItem(f) {
    f = f || {};
    $('#sessionId').value = f.id || ''; $('#dialogTitle').textContent = f.id ? 'Edit entry' : 'Add to calendar';
    $('#sessionType').value = f.type || 'study'; $('#sessionRepeat').value = f.repeat || (f.type === 'birthday' ? 'yearly' : 'none');
    $('#sessionTitle').value = f.title || ''; $('#sessionSubject').value = f.subject || ''; $('#sessionTopic').value = f.topic || '';
    $('#sessionDate').value = f.date || today(); $('#sessionPriority').value = f.priority || 'Normal';
    $('#sessionStart').value = f.start !== undefined ? f.start : '16:00'; $('#sessionEnd').value = f.end !== undefined ? f.end : '17:00';
    $('#deleteSession').classList.toggle('hidden', !f.id); sd.showModal();
  }
  $('#sessionType').addEventListener('change', e => { if (e.target.value === 'birthday') { $('#sessionRepeat').value = 'yearly'; $('#sessionStart').value = ''; $('#sessionEnd').value = ''; } });
  $('#sessionForm').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    const id = $('#sessionId').value, old = S.items.find(i => i.id === id);
    const it = { id: id || uid(), type: $('#sessionType').value, title: $('#sessionTitle').value.trim(), subject: $('#sessionSubject').value.trim(), topic: $('#sessionTopic').value.trim(), date: $('#sessionDate').value, start: $('#sessionStart').value, end: $('#sessionEnd').value, priority: $('#sessionPriority').value, repeat: $('#sessionRepeat').value, done: old ? old.done : false };
    if (it.start && it.end && mins(it.end) <= mins(it.start)) return toast('The end time must be after the start time.');
    if (old) Object.assign(old, it); else S.items.push(it);
    save(); sd.close(); renderAll(); toast('Saved.');
  });
  $('#deleteSession').addEventListener('click', () => { S.items = S.items.filter(i => i.id !== $('#sessionId').value); save(); sd.close(); renderAll(); toast('Deleted.'); });
  $('#addSessionBtn').addEventListener('click', () => openItem({ date: anchor }));
  $('#addTaskBtn').addEventListener('click', () => openItem({ type: 'task', start: '', end: '' }));

  /* ---------- goals ---------- */
  const gd = $('#goalDialog');
  $('#addGoalBtn').addEventListener('click', () => { $('#goalForm').reset(); gd.showModal(); });
  $('#goalForm').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    S.goals.push({ id: uid(), title: $('#goalTitle').value.trim(), date: $('#goalDate').value, steps: $('#goalSteps').value.split('\n').map(t => t.trim()).filter(Boolean).map(t => ({ t, done: false })) });
    save(); gd.close(); renderAll(); toast('Goal added.');
  });

  /* ---------- calendar controls ---------- */
  const shift = n => { const w = $('#calendarView').value === 'week', a = parse(anchor); if (w) a.setDate(a.getDate() + 7 * n); else { a.setDate(1); a.setMonth(a.getMonth() + n); } anchor = ymd(a); renderCalendar(); };
  $('#prevMonth').onclick = () => shift(-1); $('#nextMonth').onclick = () => shift(1);
  $('#todayBtn').onclick = () => { anchor = today(); renderCalendar(); };
  $('#calendarView').onchange = renderCalendar;
  $('#calendarGrid').addEventListener('click', e => {
    const ev = e.target.closest('.event');
    if (ev) { if (ev.dataset.goal) return go('goals'); return openItem(S.items.find(i => i.id === ev.dataset.id)); }
    const c = e.target.closest('.day-cell'); if (c) openItem({ date: c.dataset.date });
  });

  /* ---------- planner ---------- */
  let plan = null;
  $('#plannerForm').addEventListener('submit', e => {
    e.preventDefault();
    const days = [...$('#daysInput').selectedOptions].map(o => +o.value);
    const subs = $('#subjectsInput').value.split(',').map(s => s.trim()).filter(Boolean).map(s => ({ name: s.replace(/\(?\s*difficult\s*\)?/i, '').trim(), hard: /difficult/i.test(s) })).filter(s => s.name);
    if (!subs.length || !days.length) return toast('Add at least one subject and one study day.');
    const topics = {}; $('#topicsInput').value.split('\n').forEach(l => { const i = l.indexOf(':'); if (i > 0) topics[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).split(',').map(t => t.trim()).filter(Boolean); });
    const dur = +$('#durationInput').value, s0 = mins($('#startInput').value || '16:00'), e0 = mins($('#endInput').value || '19:00'), exam = $('#examInput').value;
    if (e0 - s0 < dur) return toast('Your time window is shorter than one session.');
    const pool = subs.flatMap(s => s.hard ? [s, s] : [s]), last = exam && exam >= today() ? addDays(exam, -1) : addDays(today(), 13), idx = {}, out = []; let p = 0;
    for (let d = today(); d <= last && out.length < 300; d = addDays(d, 1)) {
      if (!days.includes(parse(d).getDay())) continue;
      for (let t = s0; t + dur <= e0; t += dur) { const s = pool[p++ % pool.length], l = topics[s.name.toLowerCase()] || [], i = idx[s.name] = (idx[s.name] == null ? -1 : idx[s.name]) + 1; out.push({ id: uid(), type: 'study', title: s.name, subject: s.name, topic: l.length ? l[i % l.length] : '', date: d, start: toT(t), end: toT(t + dur), priority: s.hard ? 'High' : 'Normal', repeat: 'none', done: false }); }
    }
    if (!out.length) return toast('No study days fall before your exam date. Check the dates.');
    plan = { items: out, exam, name: $('#studentInput').value.trim(), level: $('#levelInput').value.trim() };
    $('#planResult').classList.remove('hidden');
    $('#planResult').innerHTML = `<h3>Your plan: ${out.length} sessions from ${fmtD(out[0].date)} to ${fmtD(out[out.length - 1].date)}</h3><div class="session-list">${out.slice(0, 8).map(i => row({ ...i, goal: true }, i.date)).join('')}</div>${out.length > 8 ? `<p class="muted">+ ${out.length - 8} more sessions</p>` : ''}<p><button class="btn btn-primary" data-act="saveplan">Save to my calendar</button></p>`;
  });

  /* ---------- textbooks ---------- */
  let pending = null; const bd = $('#bookDialog'), status = m => { $('#lookupStatus').textContent = m; };
  $$('.tab').forEach(t => t.addEventListener('click', () => { $$('.tab').forEach(x => x.classList.toggle('active', x === t)); $('#isbnForm').classList.toggle('hidden', t.dataset.tab !== 'isbn'); $('#titleForm').classList.toggle('hidden', t.dataset.tab !== 'title'); }));
  $('#isbnForm').addEventListener('submit', async e => {
    e.preventDefault();
    const isbn = $('#isbnInput').value.replace(/[^0-9Xx]/g, '');
    if (!/^(\d{9}[\dXx]|\d{13})$/.test(isbn)) return status('Enter a valid 10 or 13 digit ISBN.');
    status('Looking up your book...');
    try {
      const j = await (await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`)).json(), b = j['ISBN:' + isbn];
      if (!b) return status('No book found for that ISBN. Use "Enter book details" instead.');
      status('');
      pending = { title: b.title || '', author: (b.authors || []).map(a => a.name).join(', '), subject: (b.subjects && b.subjects[0] && b.subjects[0].name) || '', chapters: (b.table_of_contents || []).map(c => c.title) };
      $('#bookDialogContent').innerHTML = `<div class="form-grid"><label class="field full">Title<input id="bdTitle" value="${esc(pending.title)}"></label><label class="field">Author<input id="bdAuthor" value="${esc(pending.author)}"></label><label class="field">Subject<input id="bdSubject" value="${esc(pending.subject)}" placeholder="e.g. Mathematics"></label><label class="field full">Chapters (one per line)<textarea id="bdChapters" rows="5">${esc(pending.chapters.join('\n'))}</textarea></label></div>`;
      bd.showModal();
    } catch { status("Couldn't reach the book lookup. Check your connection or enter the details yourself."); }
  });
  $('#bookDialog form').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    S.books.push({ id: uid(), title: $('#bdTitle').value.trim() || 'Untitled', author: $('#bdAuthor').value.trim(), subject: $('#bdSubject').value.trim(), chapters: $('#bdChapters').value.split('\n').map(c => c.trim()).filter(Boolean) });
    save(); bd.close(); $('#isbnInput').value = ''; renderAll(); toast('Textbook added.');
  });
  $('#titleForm').addEventListener('submit', e => {
    e.preventDefault();
    S.books.push({ id: uid(), title: $('#bookTitle').value.trim(), author: $('#bookAuthor').value.trim(), subject: $('#bookSubject').value.trim(), chapters: $('#bookChapters').value.split('\n').map(c => c.trim()).filter(Boolean) });
    save(); e.target.reset(); renderAll(); toast('Textbook added.');
  });

  /* ---------- subjects, settings, notifications ---------- */
  $('#addSubjectBtn').addEventListener('click', () => { const n = (prompt('Subject name') || '').trim(); if (n && !subjectNames().includes(n)) { S.subjects.push(n); save(); renderAll(); } });
  $('#settingsForm').addEventListener('submit', e => { e.preventDefault(); S.profile = { name: $('#settingsName').value.trim(), country: $('#settingsCountry').value.trim(), level: $('#settingsLevel').value.trim(), curriculum: $('#settingsCurriculum').value.trim() }; save(); renderAll(); toast('Profile saved.'); });
  $('#clearData').addEventListener('click', () => { if (confirm('Delete all your Study Guide data from this browser? This cannot be undone.')) { try { localStorage.removeItem(KEY); localStorage.removeItem('sg-sent'); } catch { /* ignore */ } S = def(); renderAll(); toast('All data cleared.'); } });
  $('#reminderLead').addEventListener('change', e => { S.lead = +e.target.value; save(); });
  async function askNotify() { if (!('Notification' in window)) return toast('This browser does not support notifications.'); await Notification.requestPermission(); renderReminders(); }
  $('#enableNotifications').onclick = askNotify; $('#notificationBtn').onclick = askNotify;
  function tick() {
    const n = new Date(), d = ymd(n), m = n.getHours() * 60 + n.getMinutes(); let sent = {};
    try { sent = JSON.parse(localStorage.getItem('sg-sent') || '{}'); } catch { /* ignore */ }
    Object.keys(sent).forEach(k => { if (!k.endsWith(d)) delete sent[k]; });
    on(d).forEach(it => {
      if (!it.start || it.goal || (it.done && !it.repeat)) return;
      const k = it.id + d, t = mins(it.start);
      if (m >= t - S.lead && m <= t + 5 && !sent[k]) {
        sent[k] = 1; const body = `${it.title} at ${fmtT(it.start)}`; toast('Reminder: ' + body);
        if ('Notification' in window && Notification.permission === 'granted') { try { new Notification('Study Guide', { body }); } catch { /* ignore */ } }
      }
    });
    try { localStorage.setItem('sg-sent', JSON.stringify(sent)); } catch { /* ignore */ }
  }

  /* ---------- clicks ---------- */
  const ACT = {
    toggle: d => { const i = S.items.find(x => x.id === d.id); if (i) { i.done = !i.done; save(); renderAll(); } },
    edit: d => openItem(S.items.find(x => x.id === d.id)),
    delbook: d => { S.books = S.books.filter(b => b.id !== d.id); save(); renderAll(); },
    delgoal: d => { S.goals = S.goals.filter(g => g.id !== d.id); save(); renderAll(); },
    gstep: d => { const g = S.goals.find(x => x.id === d.id); if (g) { g.steps[+d.i].done = !g.steps[+d.i].done; save(); renderAll(); } },
    saveplan: () => {
      if (!plan) return;
      S.items.push(...plan.items);
      if (plan.exam) S.items.push({ id: uid(), type: 'exam', title: 'Examination', subject: '', topic: '', date: plan.exam, start: '', end: '', priority: 'High', repeat: 'none', done: false });
      if (plan.name) S.profile.name = plan.name; if (plan.level) S.profile.level = plan.level;
      save(); toast(plan.items.length + ' sessions added to your calendar.'); plan = null; $('#planResult').classList.add('hidden'); go('calendar');
    }
  };
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-act]'); if (a && ACT[a.dataset.act]) return ACT[a.dataset.act](a.dataset, a);
    const p = e.target.closest('[data-page],[data-goto]'); if (p) go(p.dataset.page || p.dataset.goto);
  });
  $('#mobileMenu').onclick = () => $('#sidebar').classList.toggle('open');

  /* ---------- accounts and cloud sync (Firebase) ---------- */
  let user = null, ready = false, pushTimer;
  const ref = () => doc(fbDb, 'users', user.uid);
  function cloudPush() {
    if (!user || !ready) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(async () => {
      try { await setDoc(ref(), { s: JSON.parse(JSON.stringify(S)), updated: Date.now() }); $('#syncState').textContent = 'Synced to your account.'; }
      catch (e) { console.error(e); $('#syncState').textContent = 'Not synced yet. Check your connection.'; toast("Couldn't save to your account. Your changes are kept on this device."); }
    }, 600);
  }
  const authMsg = m => { $('#authMsg').textContent = m; };
  const nice = e => ({ 'auth/invalid-credential': 'Wrong email or password.', 'auth/invalid-email': 'Enter a valid email address.', 'auth/email-already-in-use': 'That email already has an account. Sign in instead.', 'auth/weak-password': 'Use a password with at least 6 characters.', 'auth/popup-closed-by-user': '', 'auth/unauthorized-domain': 'This website is not authorised in Firebase yet. Add it under Authentication, Settings, Authorized domains.', 'auth/operation-not-allowed': 'This sign-in method is not turned on in Firebase yet.', 'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.' }[e.code] ?? 'Something went wrong. Try again.');
  const creds = () => [$('#authEmail').value.trim(), $('#authPassword').value];
  const attempt = async fn => { authMsg(''); try { await fn(); } catch (e) { console.error(e); authMsg(nice(e)); } };
  $('#authForm').addEventListener('submit', e => { e.preventDefault(); attempt(() => signInWithEmailAndPassword(fbAuth, ...creds())); });
  $('#signUpBtn').addEventListener('click', () => { if (!$('#authForm').reportValidity()) return; attempt(() => createUserWithEmailAndPassword(fbAuth, ...creds())); });
  $('#googleBtn').addEventListener('click', () => attempt(() => signInWithPopup(fbAuth, new GoogleAuthProvider())));
  $('#resetBtn').addEventListener('click', () => { const em = $('#authEmail').value.trim(); if (!em) return authMsg('Type your email above first.'); attempt(async () => { await sendPasswordResetEmail(fbAuth, em); authMsg('Password reset email sent. Check your inbox and spam folder.'); }); });
  $('#signOutBtn').addEventListener('click', async () => { await signOut(fbAuth); });
  onAuthStateChanged(fbAuth, async u => {
    user = u; ready = false; $('#authGate').classList.toggle('hidden', !!u);
    if (!u) { S = def(); try { localStorage.removeItem(KEY); } catch { /* ignore */ } renderAll(); return; }
    $('#settingsEmail').textContent = u.email || '';
    try {
      const snap = await getDoc(ref());
      if (snap.exists()) { S = Object.assign(def(), snap.data().s); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* ignore */ } }
      ready = true; if (!snap.exists()) cloudPush();
      $('#syncState').textContent = 'Synced to your account.'; renderAll();
    } catch (e) { console.error(e); toast("Couldn't load your account data. Check that Firestore is created and its rules are published."); }
  });

  /* ---------- start ---------- */
  $('#todayLabel').textContent = new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#studentInput').value = S.profile.name; $('#levelInput').value = S.profile.level;
  go(location.hash.slice(1) || 'dashboard');
  tick(); setInterval(tick, 30000);
})();
