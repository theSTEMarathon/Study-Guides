/* Study Guide: shared logic.
   Runs in the browser (window.Core) and on the server (require('./core.js')).
   No DOM, no network: scheduling, contents parsing, progress and reminders. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- dates and times ---------- */
  // Dates are 'YYYY-MM-DD' and times 'HH:MM', always in the student's own time zone.
  const DAY = 86400000;
  const toMs = d => Date.parse(d + 'T00:00:00Z');
  const addDays = (d, n) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);
  const diffDays = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY);
  const weekday = d => new Date(toMs(d)).getUTCDay(); // 0 = Sunday
  const startOfWeek = d => addDays(d, -((weekday(d) + 6) % 7)); // Monday
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const toTime = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const nice = d => new Date(toMs(d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(toMs(s)) && addDays(s, 0) === s;
  const isTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

  function nowIn(tz, at) {
    const p = {};
    let fmt;
    const o = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    try { fmt = new Intl.DateTimeFormat('en-GB', { ...o, timeZone: tz || undefined }); }
    catch { fmt = new Intl.DateTimeFormat('en-GB', o); }
    for (const x of fmt.formatToParts(at || new Date())) p[x.type] = x.value;
    return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
  }
  // Minutes on one continuous line, so that moments on different days compare.
  const abs = (date, min) => toMs(date) / 60000 + min;

  let seq = 0;
  const uid = () => Date.now().toString(36) + (seq++ % 1296).toString(36).padStart(2, '0') + Math.random().toString(36).slice(2, 7);

  /* ---------- data shape ---------- */
  const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

  function emptyDoc(name) {
    const availability = {};
    for (let i = 0; i < 7; i++) availability[i] = { on: i !== 0, windows: [{ from: '16:00', to: '19:00' }] };
    return {
      v: 1,
      profile: { name: name || '', country: '', level: '', school: '', curriculum: '', goals: '', tz: '', onboarded: false },
      settings: {
        availability, daysOff: [], dailyHours: 2, preferred: 'any', sessionLen: 45, breakLen: 10,
        practice: true, revision: true, autoAdjust: true,
        reminders: { before: [30], start: true, after: true, missed: true, daily: true, dailyAt: '07:00', exams: true, chapters: true }
      },
      subjects: [], books: [], exams: [], sessions: [], notices: [],
      plan: null
    };
  }

  const str = (v, n) => (v == null ? '' : String(v)).slice(0, n || 300);
  const num = (v, lo, hi, dflt) => { const n = Number(v); return v === '' || v == null || !isFinite(n) ? dflt : Math.min(hi, Math.max(lo, n)); };
  const pick = (v, list, dflt) => (list.includes(v) ? v : dflt);
  const list = (v, n) => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object').slice(0, n) : []);
  const strings = (v, n, len) => (Array.isArray(v) ? v.slice(0, n).map(x => str(x, len)).filter(Boolean) : []);
  const ident = v => (/^[\w-]{1,40}$/.test(v) ? v : uid());

  /* Rebuilds a document from scratch, so that nothing unexpected is ever stored or rendered. */
  function clean(raw) {
    const d = emptyDoc(), r = raw && typeof raw === 'object' ? raw : {};
    const p = r.profile || {}, s = r.settings || {}, rm = s.reminders || {}, R = d.settings.reminders;
    for (const k of ['name', 'country', 'level', 'school', 'curriculum', 'tz']) d.profile[k] = str(p[k], 120);
    d.profile.goals = str(p.goals, 1000);
    d.profile.onboarded = !!p.onboarded;
    for (let i = 0; i < 7; i++) {
      const a = s.availability && s.availability[i];
      if (!a) continue;
      const w = list(a.windows, 4).filter(x => isTime(x.from) && isTime(x.to) && x.from < x.to).map(x => ({ from: x.from, to: x.to }));
      d.settings.availability[i] = { on: !!a.on && w.length > 0, windows: w.length ? w : [{ from: '16:00', to: '19:00' }] };
    }
    Object.assign(d.settings, {
      daysOff: (Array.isArray(s.daysOff) ? s.daysOff : []).filter(isDate).slice(0, 200),
      dailyHours: num(s.dailyHours, 0.5, 14, 2), preferred: pick(s.preferred, ['any', 'morning', 'afternoon', 'evening'], 'any'),
      sessionLen: num(s.sessionLen, 15, 180, 45), breakLen: num(s.breakLen, 0, 60, 10),
      practice: s.practice !== false, revision: s.revision !== false, autoAdjust: s.autoAdjust !== false
    });
    if (Array.isArray(rm.before)) R.before = [...new Set(rm.before.map(x => Math.round(num(x, 1, 1440, 30))))].slice(0, 6).sort((a, b) => b - a);
    for (const k of ['start', 'after', 'missed', 'daily', 'exams', 'chapters']) if (k in rm) R[k] = !!rm[k];
    if (isTime(rm.dailyAt)) R.dailyAt = rm.dailyAt;

    d.subjects = list(r.subjects, 40).map((x, i) => ({
      id: ident(x.id), name: str(x.name, 80), color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : COLORS[i % 8],
      difficulty: num(x.difficulty, 1, 3, 2), performance: pick(x.performance, ['behind', 'ontrack', 'ahead'], 'ontrack'),
      current: str(x.current, 20), target: str(x.target, 20)
    })).filter(x => x.name);
    const sub = new Set(d.subjects.map(x => x.id));
    d.books = list(r.books, 120).filter(b => sub.has(b.subjectId) && b.title).map(b => ({
      id: ident(b.id), subjectId: b.subjectId, title: str(b.title), author: str(b.author), publisher: str(b.publisher, 200),
      edition: str(b.edition, 80), year: str(b.year, 20), isbn: str(b.isbn, 17),
      cover: /^https:\/\/(covers\.openlibrary\.org|books\.google\.com)\//.test(b.cover) ? str(b.cover, 400) : '',
      source: str(b.source, 60), chaptersFrom: str(b.chaptersFrom, 120), confirmed: !!b.confirmed,
      chapters: list(b.chapters, 150).map((c, i) => ({
        id: ident(c.id), num: str(c.num || i + 1, 8), title: str(c.title, 200), topics: strings(c.topics, 60, 160), objectives: strings(c.objectives, 30, 240),
        page: num(c.page, 1, 9999, null), done: !!c.done, doneAt: isDate(c.doneAt) ? c.doneAt : null, revise: !!c.revise,
        minutes: num(c.minutes, 20, 900, null), weight: pick(c.weight, ['high', 'medium', 'low'], null), focus: str(c.focus, 500)
      })).filter(c => c.title)
    }));
    d.exams = list(r.exams, 80).filter(e => sub.has(e.subjectId) && isDate(e.date)).map(e => ({
      id: ident(e.id), subjectId: e.subjectId, name: str(e.name, 120), date: e.date, time: isTime(e.time) ? e.time : '',
      syllabus: str(e.syllabus, 4000), chapterIds: Array.isArray(e.chapterIds) ? strings(e.chapterIds, 600, 40) : null
    }));
    d.sessions = list(r.sessions, 4000).filter(x => sub.has(x.subjectId) && isDate(x.date) && isTime(x.start) && isTime(x.end) && x.start < x.end).map(x => ({
      id: ident(x.id), date: x.date, start: x.start, end: x.end, subjectId: x.subjectId, bookId: str(x.bookId, 40), chapterId: str(x.chapterId, 40),
      chapterIds: strings(x.chapterIds, 60, 40), examId: str(x.examId, 40), topic: str(x.topic, 400), type: pick(x.type, ['study', 'revision', 'practice'], 'study'),
      priority: pick(x.priority, ['high', 'medium', 'low'], 'medium'), status: x.status === 'done' ? 'done' : 'planned',
      doneAt: isDate(x.doneAt) ? x.doneAt : null, steps: strings(x.steps, 12, 500), notes: str(x.notes, 2000), auto: !!x.auto, moved: !!x.moved
    }));
    d.notices = list(r.notices, 150).map(n => ({ key: str(n.key, 120), title: str(n.title, 160), body: str(n.body, 500), at: num(n.at, 0, 9e15, 0), read: !!n.read, sessionId: str(n.sessionId, 40) }));
    if (r.plan && typeof r.plan === 'object') d.plan = {
      at: num(r.plan.at, 0, 9e15, 0), engine: r.plan.engine === 'ai' ? 'ai' : 'rules', summary: str(r.plan.summary, 1500),
      until: isDate(r.plan.until) ? r.plan.until : null, stale: !!r.plan.stale, missing: strings(r.plan.missing, 200, 300)
    };
    return d;
  }

  /* ---------- lookups ---------- */
  const subjectOf = (d, id) => d.subjects.find(s => s.id === id);
  const bookOf = (d, id) => d.books.find(b => b.id === id);
  function chapterOf(d, id) {
    for (const b of d.books) { const c = b.chapters.find(x => x.id === id); if (c) return c; }
    return null;
  }
  const chapterName = c => `Chapter ${c.num}: ${c.title}`;
  function sessionChapter(d, s) {
    if (s.chapterIds && s.chapterIds.length > 1) {
      const c = s.chapterIds.map(id => chapterOf(d, id)).filter(Boolean);
      if (c.length > 1) return 'Chapters ' + c.map(x => x.num).join(', ').replace(/, ([^,]*)$/, ' and $1');
    }
    const c = chapterOf(d, s.chapterId);
    return c ? chapterName(c) : '';
  }
  const minutesOf = s => toMin(s.end) - toMin(s.start);
  const isPast = (s, now) => abs(s.date, toMin(s.end)) <= abs(now.date, now.min);
  const statusOf = (s, now) => (s.status === 'done' ? 'done' : isPast(s, now) ? 'missed' : 'planned');
  const bySlot = (a, b) => (a.date + a.start < b.date + b.start ? -1 : a.date + a.start > b.date + b.start ? 1 : 0);
  function examChapters(d, e) {
    const all = d.books.filter(b => b.subjectId === e.subjectId && b.confirmed).flatMap(b => b.chapters);
    return e.chapterIds ? all.filter(c => e.chapterIds.includes(c.id)) : all;
  }

  /* ---------- ISBN ---------- */
  function parseIsbn(raw) {
    const s = String(raw || '').replace(/[\s-]/g, '').toUpperCase();
    if (/^\d{9}[\dX]$/.test(s)) {
      let sum = 0;
      for (let i = 0; i < 10; i++) sum += (s[i] === 'X' ? 10 : +s[i]) * (10 - i);
      if (sum % 11) return null;
      const base = '978' + s.slice(0, 9);
      return base + checkDigit(base);
    }
    return /^97[89]\d{10}$/.test(s) && checkDigit(s.slice(0, 12)) === s[12] ? s : null;
  }
  function checkDigit(b) {
    let t = 0;
    for (let i = 0; i < 12; i++) t += +b[i] * (i % 2 ? 3 : 1);
    return String((10 - (t % 10)) % 10);
  }

  /* ---------- reading a table of contents ---------- */
  const SKIP = /^(table of )?contents$|^(index|glossary|answers|acknowledg(e)?ments|preface|foreword|bibliography|references|appendix.*|about (this|the) (book|author).*|introduction to this book|credits|page|copyright.*|how to use.*)$/i;
  const CHAP = /^(?:chapter|unit|module|topic|section|part|lesson)\s+(\d{1,3}|[ivxlc]{1,6})\b[\s.:)–—-]*(.*)$/i;
  const NUMBERED = /^(\d{1,2})(?:[.):]\s*|\s+[–—-]\s*|\s+)(?=\S*[^\d\s.])(.+)$/;
  const SUB = /^(?:\d{1,2}|[A-Z])\.\d{1,2}(?:\.\d{1,2})*[.):]?\s+(.+)$/;

  /* Turns pasted or extracted contents text into chapters. Only text that is there is used. */
  function parseToc(text, noPages) {
    let lines = String(text || '').replace(/\r/g, '').split('\n').map(l => l.replace(/ /g, ' ').trimEnd()).filter(l => l.trim());
    const bare = lines.filter(l => / \d{1,4}$/.test(l));
    const pages = bare.map(l => +l.match(/(\d+)$/)[1]);
    const rising = pages.every((p, i) => !i || p >= pages[i - 1]);
    const loosePages = !noPages && bare.length >= 3 && bare.length >= lines.length * 0.6 && rising;
    const out = [];
    let titlePending = false;
    const rows = lines.map(l => {
      const indented = /^(\s{2,}|\t|\s*[-*•▪●])/.test(l);
      let t = l.trim().replace(/^[-*•▪●]\s*/, ''), page = null;
      const m = t.match(/^(.*?)(?:\s*(?:\.\s?){3,}|\s*…+\s*|\t+|\s{3,})(\d{1,4})$/) || (loosePages && t.match(/^(.*\S)\s+(\d{1,4})$/));
      if (m && m[1]) { t = m[1].trim(); page = +m[2]; }
      return { t, page, indented };
    }).filter(r => r.t && !SKIP.test(r.t) && !/^\d+$/.test(r.t));
    const marked = rows.some(r => CHAP.test(r.t));
    const numbered = marked || rows.filter(r => !r.indented && NUMBERED.test(r.t)).length >= 2;
    for (const r of rows) {
      const last = out[out.length - 1];
      let m;
      if (titlePending && last) { last.title = r.t; last.page = last.page || r.page; titlePending = false; continue; }
      if ((m = r.t.match(SUB)) && last) { last.topics.push(m[1]); continue; }
      if (!r.indented && (m = r.t.match(CHAP))) {
        out.push({ num: m[1].toUpperCase(), title: m[2], topics: [], objectives: [], page: r.page });
        titlePending = !m[2];
        continue;
      }
      if (!marked && !r.indented && (m = r.t.match(NUMBERED))) { out.push({ num: m[1], title: m[2], topics: [], objectives: [], page: r.page }); continue; }
      if ((r.indented || numbered) && last) { last.topics.push(r.t); continue; }
      if (!numbered && !r.indented) out.push({ num: String(out.length + 1), title: r.t, topics: [], objectives: [], page: r.page });
    }
    return out.filter(c => c.title);
  }

  /* ---------- planner ---------- */
  const PARTS = { morning: [0, 720], afternoon: [720, 1020], evening: [1020, 1440] };
  const LEVEL = { high: 3, medium: 2, low: 1 };

  /* Study time for a chapter: the AI's estimate if there is one, else from its pages or topics. */
  function estimate(subject, book, i) {
    const c = book.chapters[i];
    if (c.minutes) return c.minutes;
    const next = book.chapters[i + 1];
    let m = Math.min(210, 45 + 15 * Math.max(1, c.topics.length));
    if (c.page && next && next.page > c.page) m = Math.min(360, Math.max(45, (next.page - c.page) * 3));
    const f = [0.85, 1, 1.25][subject.difficulty - 1] + { behind: 0.15, ontrack: 0, ahead: -0.1 }[subject.performance];
    return Math.round(m * f);
  }

  function steps(type, d, chapters, topic, c, length) {
    const names = chapters.length > 1 ? 'chapters ' + chapters.map(x => x.num).join(', ') : chapterName(chapters[0]);
    if (type === 'practice') return [
      `Close the book and answer questions on ${names} without notes.`,
      `Use about ${Math.round(length * 0.7)} minutes for questions and the rest to mark them.`,
      'Write down each question you got wrong and the page that explains it.'];
    if (type === 'revision') return [
      `Write what you remember about ${names} on one page before you open the book.`,
      'Check it against the book and fill the gaps in a different colour.',
      'Answer two or three questions on the parts you missed.'];
    const out = [`Read ${names}${topic ? `. Cover: ${topic}` : ''}.`];
    if (c.objectives.length) out.push('By the end you should be able to: ' + c.objectives.slice(0, 4).join('; ') + '.');
    if (c.focus) out.push(c.focus);
    out.push('Work through the examples on paper, then try the exercises for this part.');
    out.push(`Spend the last ${Math.max(5, Math.round(length / 9))} minutes writing a short summary from memory.`);
    return out;
  }

  /* Free study blocks on one day, after fixed sessions, examinations and breaks. */
  function blocksFor(d, date, busy, notBefore) {
    const S = d.settings, a = S.availability[weekday(date)];
    if (!a || !a.on || S.daysOff.includes(date)) return [];
    const taken = busy.filter(b => b.date === date);
    const blocks = [];
    const wins = a.windows.map(w => [toMin(w.from), toMin(w.to)]).sort((x, y) => x[0] - y[0]);
    let t = 0;
    for (const [from, to] of wins) {
      t = Math.max(t, from);
      if (notBefore > t) t = Math.ceil(notBefore / 5) * 5;
      while (t + S.sessionLen <= to) {
        const hit = taken.find(b => b.from < t + S.sessionLen && b.to > t);
        if (hit) { t = hit.to; continue; }
        blocks.push([t, t + S.sessionLen]);
        t += S.sessionLen + S.breakLen;
      }
    }
    const used = taken.reduce((n, b) => n + (b.study || 0), 0);
    const max = Math.max(0, Math.floor((S.dailyHours * 60 - used) / S.sessionLen + 0.01));
    const part = PARTS[S.preferred];
    const rank = b => (part && !(b[0] >= part[0] && b[0] < part[1]) ? 1 : 0);
    return blocks.sort((x, y) => rank(x) - rank(y) || x[0] - y[0]).slice(0, max);
  }

  const isKept = (s, now) => s.status === 'done' || !s.auto || isPast(s, now);

  /* Builds the timetable. Returns new sessions; nothing in `d` is changed. */
  function plan(d, opt) {
    const { now, from } = opt, S = d.settings, len = S.sessionLen;
    const start = from && from > now.date ? from : now.date;
    const upcoming = d.exams.filter(e => e.date > start).sort((a, b) => (a.date < b.date ? -1 : 1));
    const lastExam = upcoming.length ? upcoming[upcoming.length - 1].date : null;
    const until = opt.until || (lastExam ? addDays(lastExam, -1) : addDays(start, 55));
    const kept = d.sessions.filter(s => isKept(s, now));
    const missing = [], tasks = [];

    for (const sub of d.subjects) {
      const exams = upcoming.filter(e => e.subjectId === sub.id);
      const books = d.books.filter(b => b.subjectId === sub.id && b.confirmed && b.chapters.length);
      if (!books.length) { missing.push(`${sub.name} has no confirmed chapters yet, so it isn't in this plan. Add a textbook and its contents.`); continue; }
      let order = 0;
      for (const b of books) {
        let group = [];
        const pending = b.chapters.filter(c => !c.done);
        b.chapters.forEach((c, i) => {
          const inScope = exams.filter(e => !e.chapterIds || e.chapterIds.includes(c.id));
          const due = inScope.map(e => e.date);
          const base = { sub, book: b, due, exam: inScope[0], order: order++, c };
          if (c.done) {
            if (c.revise) tasks.push({ ...base, type: 'revision', chapters: [c], topic: c.topics.join(', '), release: start });
            return;
          }
          const spent = kept.filter(s => s.type === 'study' && s.chapterId === c.id && (s.status === 'done' || !isPast(s, now))).reduce((n, s) => n + minutesOf(s), 0);
          const left = Math.max(estimate(sub, b, i) - spent, spent ? 0 : len);
          const n = Math.max(1, Math.ceil(left / len - 0.15));
          let prev = null;
          if (!(spent && left <= 0)) for (let k = 0; k < n; k++) {
            const N = c.topics.length, a = Math.floor(k * N / n);
            const part = c.topics.slice(a, Math.max(a + 1, Math.floor((k + 1) * N / n))).join(', ');
            tasks.push({ ...base, type: 'study', chapters: [c], topic: !N ? (n > 1 ? `Part ${k + 1} of ${n}` : '') : part === prev ? `${part} (continued)` : part });
            prev = part;
          }
          group.push(c);
          if (S.practice && (group.length === 2 || c === pending[pending.length - 1])) {
            tasks.push({ ...base, order: order++, type: 'practice', chapters: group, topic: 'Practice questions' });
            group = [];
          }
        });
      }
      if (S.revision) for (const e of exams) {
        const scope = examChapters(d, e);
        if (!scope.length) continue;
        const total = diffDays(start, e.date);
        const doneRev = kept.filter(s => s.examId === e.id && s.type === 'revision').length;
        const count = Math.max(0, Math.min(8, Math.ceil(scope.length / 3), Math.max(1, Math.floor(total / 2))) - doneRev);
        const size = Math.ceil(scope.length / Math.max(1, count));
        // Hardest and flagged chapters first, so that they survive if time runs short.
        for (let k = 0; k < count; k++) {
          const cs = scope.slice(k * size, (k + 1) * size);
          if (cs.length) tasks.push({ sub, book: d.books.find(b => b.chapters.includes(cs[0])), due: [e.date], exam: e, order: k, c: cs[0], type: 'revision', chapters: cs,
            topic: `Revision for ${e.name || sub.name}`, release: addDays(e.date, -Math.max(3, Math.min(14, Math.round(total * 0.2)))), examId: e.id });
        }
      }
    }

    const busy = kept.filter(s => s.date >= start).map(s => ({ date: s.date, from: toMin(s.start) - S.breakLen, to: toMin(s.end) + S.breakLen, study: minutesOf(s) }));
    for (const e of upcoming.concat(d.exams.filter(e => e.date === start))) busy.push(e.time ? { date: e.date, from: toMin(e.time) - 60, to: toMin(e.time) + 180 } : { date: e.date, from: 0, to: 1440 });

    const days = [];
    for (let x = start; x <= until; x = addDays(x, 1)) days.push({ date: x, blocks: blocksFor(d, x, busy, x === now.date ? now.min + 5 : 0) });

    const end = addDays(until, 1);
    const queue = tasks.map(t => ({ ...t, due: t.due.length ? t.due.slice().sort() : [end] }));
    const tooLate = [], made = [], credit = {}, lastType = {};

    days.forEach((day, di) => {
      for (let i = queue.length - 1; i >= 0; i--) {
        while (queue[i].due.length && queue[i].due[0] <= day.date) queue[i].due.shift();
        if (!queue[i].due.length) tooLate.push(queue.splice(i, 1)[0]);
      }
      if (!day.blocks.length || !queue.length) return;

      // Pace: finish well before each deadline, so that a missed day can be absorbed,
      // but never take more time than the student offered.
      let quota = 2;
      for (const D of new Set(queue.map(t => t.due[0]))) {
        const n = queue.filter(t => t.due[0] <= D).length;
        const avail = days.slice(di).filter(x => x.blocks.length && x.date < D).length || 1;
        quota = Math.max(quota, Math.ceil(n * 1.4 / avail));
      }
      const slots = day.blocks.slice(0, quota).sort((a, b) => a[0] - b[0]);
      const count = {};
      let prev = null;
      for (const [a, b] of slots) {
        const ready = {};
        for (const t of queue) if (!t.release || t.release <= day.date) (ready[t.sub.id] = ready[t.sub.id] || []).push(t);
        const ids = Object.keys(ready);
        if (!ids.length) break;
        const w = {};
        let sum = 0;
        for (const id of ids) {
          const first = ready[id].reduce((m, t) => (t.due[0] < m ? t.due[0] : m), '9999');
          const n = queue.filter(t => t.sub.id === id && t.due[0] <= first).length;
          w[id] = n / Math.max(1, diffDays(day.date, first)) * [0.9, 1, 1.25][ready[id][0].sub.difficulty - 1];
          sum += w[id];
        }
        let best = null, score = -Infinity;
        for (const id of ids) {
          const share = w[id] / sum;
          credit[id] = (credit[id] || 0) + share;
          const v = credit[id] - ((count[id] || 0) * 0.6 + (prev === id ? 0.3 : 0)) * (1 - share);
          if (v > score) { score = v; best = id; }
        }
        credit[best] -= 1;
        count[best] = (count[best] || 0) + 1;
        prev = best;

        const mine = ready[best];
        const key = (x, y) => (x.due[0] < y.due[0] ? -1 : x.due[0] > y.due[0] ? 1 : x.order - y.order);
        const rev = mine.filter(t => t.type === 'revision').sort(key)[0];
        const work = mine.filter(t => t.type !== 'revision').sort(key)[0];
        const t = !work || (rev && lastType[best] === 'work') ? rev : work;
        lastType[best] = t === rev ? 'rev' : 'work';
        queue.splice(queue.indexOf(t), 1);

        const gap = t.exam ? diffDays(day.date, t.exam.date) : 999;
        let p = gap <= 14 || t.c.weight === 'high' || (t.sub.difficulty === 3 && gap <= 45) ? 'high' : gap > 60 && t.sub.difficulty === 1 ? 'low' : 'medium';
        if (t.c.weight === 'low' && gap > 14) p = 'low';
        made.push({
          id: uid(), date: day.date, start: toTime(a), end: toTime(b), subjectId: t.sub.id, bookId: t.book.id, chapterId: t.c.id,
          chapterIds: t.chapters.map(c => c.id), examId: t.examId || '', topic: t.topic, type: t.type, priority: p, status: 'planned', doneAt: null,
          steps: steps(t.type, d, t.chapters, /^Part \d/.test(t.topic) ? '' : t.topic, t.c, len), notes: '', auto: true, moved: false
        });
      }
    });

    const left = new Map();
    for (const t of tooLate.concat(queue)) if (t.type === 'study') {
      const k = t.sub.name + '|' + (t.exam ? t.exam.date : '');
      if (!left.has(k)) left.set(k, { t, set: new Set() });
      left.get(k).set.add(t.c.num);
    }
    for (const { t, set } of left.values()) {
      const which = (set.size > 1 ? 'chapters ' : 'chapter ') + [...set].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || 0).slice(0, 12).join(', ') + (set.size > 12 ? ' and more' : '');
      missing.push(t.exam ? `${t.sub.name} ${which}: not enough study time before the exam on ${nice(t.exam.date)}. Add study hours, or mark chapters you already know as complete.`
        : `${t.sub.name} ${which}: these don't fit before the plan ends on ${nice(until)}.`);
    }
    return { sessions: made.sort(bySlot), missing, until, start };
  }

  /* Puts a generated plan in place of the old one. Done, edited and past sessions stay. */
  function applyPlan(d, result, now, meta) {
    const kept = d.sessions.filter(s => isKept(s, now));
    for (const s of kept) if (statusOf(s, now) === 'missed') s.moved = true;
    d.sessions = kept.concat(result.sessions).sort(bySlot);
    d.plan = { at: Date.now(), engine: meta.engine, summary: meta.summary || '', until: result.until, stale: false, missing: result.missing };
  }

  /* First free block for moving one session. */
  function nextFree(d, s, now) {
    const busy = d.sessions.filter(x => x.id !== s.id && !isPast(x, now)).map(x => ({ date: x.date, from: toMin(x.start) - d.settings.breakLen, to: toMin(x.end) + d.settings.breakLen }));
    for (const e of d.exams) busy.push(e.time ? { date: e.date, from: toMin(e.time) - 60, to: toMin(e.time) + 180 } : { date: e.date, from: 0, to: 1440 });
    const view = { settings: { ...d.settings, sessionLen: minutesOf(s), dailyHours: 24 } };
    for (let i = 0; i < 60; i++) {
      const date = addDays(now.date, i);
      const b = blocksFor(view, date, busy, i ? 0 : now.min + 5)[0];
      if (b) return { date, start: toTime(b[0]), end: toTime(b[1]) };
    }
    return null;
  }

  const clash = (d, s) => d.sessions.find(x => x.id !== s.id && x.date === s.date && x.start < s.end && x.end > s.start);

  /* ---------- completing work ---------- */
  function completeSession(d, id, now, revise) {
    const s = d.sessions.find(x => x.id === id);
    if (!s) return null;
    s.status = 'done';
    s.doneAt = now.date;
    const ids = s.chapterIds.length ? s.chapterIds : [s.chapterId];
    const cs = ids.map(x => chapterOf(d, x)).filter(Boolean);
    if (revise) cs.forEach(c => { c.revise = true; });
    else if (s.type === 'revision') cs.forEach(c => { c.revise = false; });
    if (s.type !== 'study' || !cs[0] || cs[0].done) return null;
    const open = d.sessions.some(x => x.type === 'study' && x.chapterId === s.chapterId && x.status !== 'done' && !x.moved);
    if (open) return null;
    cs[0].done = true;
    cs[0].doneAt = now.date;
    return cs[0];
  }
  function setChapterDone(d, id, done, now) {
    const c = chapterOf(d, id);
    if (!c) return 0;
    c.done = done;
    c.doneAt = done ? now.date : null;
    if (!done) return 0;
    const before = d.sessions.length;
    d.sessions = d.sessions.filter(s => !(s.auto && s.type === 'study' && s.chapterId === id && statusOf(s, now) === 'planned'));
    return before - d.sessions.length;
  }

  /* ---------- progress ---------- */
  function progress(d, now) {
    const subjects = d.subjects.map(s => {
      const ch = d.books.filter(b => b.subjectId === s.id).flatMap(b => b.chapters);
      const done = ch.filter(c => c.done).length;
      return { subject: s, done, total: ch.length, pct: ch.length ? Math.round(done / ch.length * 100) : 0, revise: ch.filter(c => c.revise).length };
    });
    const done = d.sessions.filter(s => s.status === 'done');
    const mins = {};
    for (const s of done) mins[s.doneAt || s.date] = (mins[s.doneAt || s.date] || 0) + minutesOf(s);
    const sum = (a, b) => { let t = 0; for (const k in mins) if (k >= a && k <= b) t += mins[k]; return t; };
    const planned = new Set(d.sessions.map(s => s.date));
    let streak = 0;
    for (let i = 0; i < 800; i++) {
      const x = addDays(now.date, -i);
      if (mins[x]) streak++;
      else if (i && planned.has(x)) break;        // a planned day with nothing done ends the streak
      else if (i && !planned.has(x) && !Object.keys(mins).some(k => k < x)) break;
    }
    const today = d.sessions.filter(s => s.date === now.date);
    const wk = startOfWeek(now.date);
    const week = d.sessions.filter(s => s.date >= wk && s.date <= addDays(wk, 6));
    return {
      subjects, streak, minutesBetween: sum,
      chaptersDone: subjects.reduce((n, x) => n + x.done, 0), chaptersTotal: subjects.reduce((n, x) => n + x.total, 0),
      today: { done: today.filter(s => s.status === 'done').length, total: today.length },
      week: { done: sum(wk, addDays(wk, 6)), planned: week.reduce((n, s) => n + minutesOf(s), 0) },
      missed: d.sessions.filter(s => statusOf(s, now) === 'missed' && !s.moved).length,
      exams: d.exams.filter(e => e.date >= now.date).sort((a, b) => (a.date < b.date ? -1 : 1)).map(e => {
        const c = examChapters(d, e), n = c.filter(x => x.done).length;
        return { exam: e, days: diffDays(now.date, e.date), done: n, total: c.length, left: c.length - n, pct: c.length ? Math.round(n / c.length * 100) : 0 };
      })
    };
  }

  /* ---------- reminders ---------- */
  const inWords = m => (m % 60 === 0 ? (m === 60 ? '1 hour' : m / 60 + ' hours') : m + ' minutes');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /* Every reminder that the saved plan produces between two moments. `at` and `until` are
     minutes on the abs() line: a reminder is only shown while it is still useful. */
  function reminders(d, fromAbs, toAbs) {
    const R = d.settings.reminders, out = [];
    const add = (key, at, until, title, body, sessionId) => { if (until > fromAbs && at <= toAbs) out.push({ key, at, until, title, body, sessionId: sessionId || '' }); };
    const dayOf = a => new Date(a * 60000).toISOString().slice(0, 10);
    const lo = addDays(dayOf(fromAbs), -1), hi = addDays(dayOf(toAbs), 2);
    for (const s of d.sessions) {
      if (s.status === 'done' || s.moved || s.date < lo || s.date > hi) continue;
      const sub = subjectOf(d, s.subjectId), book = bookOf(d, s.bookId);
      if (!sub) continue;
      const ch = sessionChapter(d, s), what = ch || s.topic || 'your notes';
      const a = abs(s.date, toMin(s.start)), b = abs(s.date, toMin(s.end)), id = `${s.id}.${s.date}.${s.start}`;
      const bookName = book ? book.title : sub.name + ' textbook';
      for (const m of R.before) add(`${id}.b${m}`, a - m, a, `${sub.name} in ${inWords(m)}`, `Your ${sub.name} study session starts in ${inWords(m)}. Please prepare ${bookName}, ${what}.`, s.id);
      if (R.start) add(`${id}.s`, a, b, `Time to study ${sub.name}`, `It's time to study! ${{ study: 'Today you should work on', revision: 'Today you should revise', practice: 'Today you should practise' }[s.type]} ${what} from ${bookName}.`, s.id);
      if (R.after) add(`${id}.e`, b, b + 120, `${sub.name} session finished`, `Have you completed today's study target? Mark ${what} as completed or reschedule it.`, s.id);
      if (R.missed) add(`${id}.m`, b + 120, b + 960, `Missed: ${sub.name}`, `You didn't mark ${what} as completed. Reschedule it so that your plan stays on track.`, s.id);
    }
    for (let x = addDays(lo, 1); x <= hi; x = addDays(x, 1)) {
      const at = abs(x, toMin(R.dailyAt)), eod = abs(x, 1440);
      if (R.daily) {
        const t = d.sessions.filter(s => s.date === x && s.status !== 'done').sort(bySlot);
        if (t.length) add(`day.${x}`, at, eod, 'Your study plan for today', `${plural(t.length, 'session')} today: ${t.map(s => `${s.start} ${(subjectOf(d, s.subjectId) || {}).name}`).join(', ')}.`);
      }
      if (R.exams) for (const e of d.exams) {
        const n = diffDays(x, e.date);
        if (![30, 14, 7, 3, 1, 0].includes(n)) continue;
        const left = examChapters(d, e).filter(c => !c.done).length, name = (subjectOf(d, e.subjectId) || {}).name;
        add(`exam.${e.id}.${e.date}.${n}`, at, eod, n ? `${name} examination in ${plural(n, 'day')}` : `${name} examination today`,
          n ? `Your ${name} examination is approaching. You have ${plural(left, 'chapter')} remaining in your study plan.` : `${e.name || name}${e.time ? ' starts at ' + e.time : ' is today'}. Good luck.`);
      }
      if (R.chapters && weekday(x) === 0) {
        const late = new Set();
        for (const s of d.sessions) if (s.type === 'study' && s.date < x && s.status !== 'done') { const c = chapterOf(d, s.chapterId); if (c && !c.done) late.add(c.id); }
        if (late.size) add(`late.${x}`, at, eod, 'Chapters still incomplete', `${plural(late.size, 'chapter')} from earlier sessions ${late.size === 1 ? 'is' : 'are'} not finished yet. Update your plan to fit ${late.size === 1 ? 'it' : 'them'} in.`);
      }
    }
    return out.sort((x, y) => x.at - y.at);
  }
  function dueReminders(d, now) {
    const t = abs(now.date, now.min);
    return reminders(d, t, t);
  }

  return {
    COLORS, LEVEL, addDays, diffDays, weekday, startOfWeek, toMin, toTime, isDate, isTime, nowIn, abs, uid,
    emptyDoc, clean, subjectOf, bookOf, chapterOf, chapterName, sessionChapter, minutesOf, statusOf, bySlot, examChapters,
    parseIsbn, parseToc, estimate, plan, applyPlan, nextFree, clash, completeSession, setChapterDone, progress, reminders, dueReminders, plural
  };
});
