/* Study Guide: the interface.
   With server.js running, accounts and plans are kept in its database and the AI is available.
   Without it (for example on GitHub Pages) the app still works and keeps everything in this browser. */
(function () {
  'use strict';
  const C = window.Core;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const now = () => C.nowIn();
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/';

  /* ---------- text helpers ---------- */
  const fmtDate = (d, o) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', ...(o || { weekday: 'short', day: 'numeric', month: 'short' }) });
  const fmtTime = t => new Date(`2000-01-01T${t}:00Z`).toLocaleTimeString(undefined, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
  const fmtMins = m => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
  const relDay = d => { const n = C.diffDays(now().date, d); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : fmtDate(d); };
  const inDays = n => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
  const TYPE = { study: 'Study', revision: 'Revision', practice: 'Practice questions' };
  const STATUS = { done: 'Completed', planned: 'Planned', missed: 'Missed' };
  const PRIORITY = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' };

  /* ---------- storage: the server if there is one, otherwise this browser ---------- */
  const store = { server: false, ai: false, pushKey: '', email: '', version: 0, doc: null };
  const mem = {};
  const local = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return mem[k] ? JSON.parse(mem[k]) : null; } },
    set(k, v) { const s = JSON.stringify(v); mem[k] = s; try { localStorage.setItem(k, s); return true; } catch { return false; } }
  };
  async function api(method, path, body) {
    let r;
    try { r = await fetch('api/' + path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) }); }
    catch { throw Object.assign(new Error("Can't reach the server. Check your connection and try again."), { offline: true }); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: r.status, data });
    return data;
  }
  async function hashLocal(password, salt) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 200000 }, k, 256);
    return btoa(String.fromCharCode(...new Uint8Array(b)));
  }
  const fieldError = (message, field) => Object.assign(new Error(message), { data: { field } });
  const auth = {
    async register({ name, email, password }) {
      if (store.server) return api('POST', 'register', { name, email, password, tz: C.nowIn && Intl.DateTimeFormat().resolvedOptions().timeZone });
      const all = local.get('sg-accounts') || {};
      if (all[email]) throw fieldError('There is already an account with this email in this browser. Sign in instead.', 'email');
      const salt = C.uid() + C.uid();
      all[email] = { salt, hash: await hashLocal(password, salt), doc: C.emptyDoc(name) };
      if (!local.set('sg-accounts', all)) throw new Error("This browser won't let the app save. Turn off private browsing and try again.");
      local.set('sg-session', email);
      return { email, version: 0, doc: all[email].doc };
    },
    async login({ email, password }) {
      if (store.server) return api('POST', 'login', { email, password });
      const a = (local.get('sg-accounts') || {})[email];
      if (!a || a.hash !== await hashLocal(password, a.salt)) throw fieldError("That email and password don't match an account in this browser.", 'password');
      local.set('sg-session', email);
      return { email, version: 0, doc: a.doc };
    },
    async resume() {
      if (store.server) return api('GET', 'state').catch(e => { if (e.status === 401) return null; throw e; });
      const email = local.get('sg-session'), a = email && (local.get('sg-accounts') || {})[email];
      return a ? { email, version: 0, doc: a.doc } : null;
    },
    async logout() {
      if (store.server) { const s = await pushSub(); await api('POST', 'logout', { endpoint: s && s.endpoint }); if (s) await s.unsubscribe().catch(() => {}); }
      else local.set('sg-session', null);
    }
  };

  let dirty = false, saving = null, timer = null;
  function commit(opt) {
    if (opt && opt.plan && store.doc.plan) store.doc.plan.stale = true;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush, 350);
  }
  function flush() {
    clearTimeout(timer);
    if (saving) return saving.then(() => (dirty ? flush() : undefined));
    if (!dirty || !store.doc) return Promise.resolve();
    saving = save().finally(() => { saving = null; });
    return saving;
  }
  async function save() {
    dirty = false;
    if (!store.server) {
      const all = local.get('sg-accounts') || {};
      if (!all[store.email]) return;
      all[store.email].doc = store.doc;
      $('#saveState').textContent = local.set('sg-accounts', all) ? 'Saved in this browser' : 'Not saved: this browser is out of space';
      return;
    }
    try {
      store.version = (await api('PUT', 'state', { version: store.version, doc: store.doc })).version;
      $('#saveState').textContent = 'Saved to your account';
    } catch (e) {
      if (e.status === 409) {
        store.version = e.data.version;
        store.doc = C.clean(e.data.doc);
        toast('This account was changed on another device, so the latest version is now open. Repeat your last change if it is missing.');
        render();
      } else if (e.status === 401) { store.doc = null; showAuth('login', 'You were signed out. Sign in to continue.'); }
      else {
        dirty = true;
        $('#saveState').textContent = e.offline ? 'Not saved yet. Trying again.' : 'Not saved: ' + e.message;
        timer = setTimeout(flush, 8000);
      }
    }
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) { flush(); if (store.server) e.preventDefault(); } });

  /* ---------- small interface pieces ---------- */
  function toast(msg, act) {
    $$('.toast').forEach(t => { if (!$('button', t) && Date.now() - t.dataset.at > 1500) t.remove(); });
    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.at = Date.now();
    el.innerHTML = `<span>${esc(msg)}</span>${act ? `<button type="button" data-act="${act.act}" data-id="${esc(act.id)}">${esc(act.label)}</button>` : ''}`;
    $('#toasts').append(el);
    while ($('#toasts').children.length > 2) $('#toasts').firstChild.remove();
    setTimeout(() => el.remove(), act ? 10000 : 6000);
  }
  const dlg = $('#dlg');
  function dialog(title, html, wide) {
    dlg.className = wide ? 'wide' : '';
    dlg.innerHTML = `<div class="dlg-head"><h2 id="dlgTitle">${esc(title)}</h2><button type="button" class="quiet" data-act="close">Close</button></div>${html}`;
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
  }
  const closeDialog = () => { if (dlg.open) dlg.close(); };
  dlg.addEventListener('click', e => { if (e.target === dlg) closeDialog(); });

  function field(label, name, o) {
    o = o || {};
    const id = 'f-' + name, v = o.value == null ? '' : o.value;
    const at = `id="${id}" name="${name}"${o.required ? ' required' : ''}${o.attrs ? ' ' + o.attrs : ''}${o.hint ? ` aria-describedby="${id}-h"` : ''}`;
    const input = o.options
      ? `<select ${at}>${o.options.map(x => { const [k, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(t)}</option>`; }).join('')}</select>`
      : o.area ? `<textarea ${at} rows="${o.area}">${esc(v)}</textarea>`
      : `<input type="${o.type || 'text'}" value="${esc(v)}" ${at}>`;
    return `<div class="field${o.cls ? ' ' + o.cls : ''}"><label for="${id}">${esc(label)}${o.optional ? ' <i>optional</i>' : ''}</label>${input}${o.hint ? `<small id="${id}-h">${o.hint}</small>` : ''}<p class="err" hidden></p></div>`;
  }
  const check = (label, name, on, hint) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`;
  function fail(form, message, name) {
    const el = name && form.elements[name], box = el && el.closest && el.closest('.field');
    if (box) {
      el.setAttribute('aria-invalid', 'true');
      const p = $('.err', box);
      p.textContent = message; p.hidden = false; p.id = 'e-' + name;
      el.setAttribute('aria-errormessage', p.id);
      el.focus();
    } else {
      let p = $('.form-err', form);
      if (!p) { p = document.createElement('p'); p.className = 'form-err'; p.setAttribute('role', 'alert'); form.prepend(p); }
      p.textContent = message;
      p.scrollIntoView({ block: 'nearest' });
    }
    return false;
  }
  function clearErrors(form) {
    $$('.err', form).forEach(p => { p.hidden = true; });
    $$('[aria-invalid]', form).forEach(x => x.removeAttribute('aria-invalid'));
    const f = $('.form-err', form);
    if (f) f.remove();
  }
  function checkRequired(form) {
    for (const el of form.elements) {
      if (!el.willValidate || el.checkValidity()) continue;
      const label = el.labels && el.labels[0] ? el.labels[0].firstChild.textContent.trim().toLowerCase() : 'this';
      return fail(form, el.validity.valueMissing ? `Fill in ${label}.` : el.validationMessage, el.name);
    }
    return true;
  }
  const meter = (pct, label) => `<span class="meter" role="img" aria-label="${esc(label)}"><i style="width:${pct}%"></i></span>`;

  const COUNTRY = 'AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI KH CM CA CV CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG KP MK NO OM PK PW PS PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA KR SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW'.split(' ');
  function countries() {
    let names;
    try { const n = new Intl.DisplayNames(['en'], { type: 'region' }); names = COUNTRY.map(c => n.of(c)); } catch { names = COUNTRY; }
    return [['', 'Choose a country'], ...names.sort((a, b) => a.localeCompare(b))];
  }
  const LEVELS = [['', 'Choose a level'], 'Primary school', 'Lower secondary or middle school', 'Upper secondary or high school', 'Pre-university (A Level, IB, grade 12)', 'Vocational or college', 'Undergraduate', 'Postgraduate', 'Professional exams', 'Independent learner'];
  const CURRICULA = ['Edexcel International GCSE', 'Edexcel International A Level', 'Cambridge IGCSE', 'Cambridge O Level', 'Cambridge International AS and A Level', 'GCSE (AQA)', 'GCSE (OCR)', 'A Level (AQA)', 'Sri Lanka National: G.C.E. O/L', 'Sri Lanka National: G.C.E. A/L', 'IB MYP', 'IB Diploma', 'CBSE', 'CISCE (ICSE, ISC)', 'Common Core (US)', 'Advanced Placement (AP)', 'SAT or ACT', 'WAEC', 'NECO', 'KCSE (Kenya)', 'NSC CAPS (South Africa)', 'ATAR (Australia)', 'NCEA (New Zealand)', 'Matric (Pakistan)', 'SSC, HSC (Bangladesh)', 'SPM (Malaysia)', 'Singapore-Cambridge O Level', 'Abitur', 'Baccalauréat', 'University course'];

  const profileFields = p => `<div class="grid2">
    ${field('Full name', 'name', { value: p.name, required: true, attrs: 'autocomplete="name" maxlength="120"' })}
    ${field('Country', 'country', { value: p.country, options: countries(), required: true })}
    ${field('Academic level or grade', 'level', { value: p.level, options: LEVELS, required: true })}
    ${field('Curriculum or exam board', 'curriculum', { value: p.curriculum, attrs: 'list="curricula" maxlength="120"', hint: 'Choose one or type your own.', required: true })}
    <datalist id="curricula">${CURRICULA.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    ${field('School, college or university', 'school', { value: p.school, optional: true, attrs: 'maxlength="120"' })}
    ${field('Goals', 'goals', { value: p.goals, optional: true, area: 2, hint: 'For example: grade 8 or above in all sciences.' })}</div>`;

  const DAYS = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
  const timeFields = s => `<div class="grid4">
      ${field('Study hours per day', 'dailyHours', { type: 'number', value: s.dailyHours, required: true, attrs: 'min="0.5" max="14" step="0.5"' })}
      ${field('Preferred time', 'preferred', { value: s.preferred, options: [['any', 'No preference'], ['morning', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening']] })}
      ${field('Session length', 'sessionLen', { value: s.sessionLen, options: [...new Set([25, 30, 45, 60, 90, s.sessionLen])].sort((a, b) => a - b).map(x => [x, x + ' minutes']) })}
      ${field('Break between sessions', 'breakLen', { value: s.breakLen, options: [...new Set([5, 10, 15, 20, 30, s.breakLen])].sort((a, b) => a - b).map(x => [x, x + ' minutes']) })}
    </div>
    <fieldset class="avail"><legend>When you are free to study</legend>
      <p class="hint">Sessions are only placed inside these times. Use the second pair if you have a gap, such as before and after school.</p>
      ${DAYS.map(([i, n]) => { const a = s.availability[i], w = a.windows; return `<div class="avail-row">
        <label class="check"><input type="checkbox" name="on${i}"${a.on ? ' checked' : ''}><span>${n}</span></label>
        ${[0, 1].map(k => `<span class="pair"><input type="time" name="from${i}${k}" value="${w[k] ? w[k].from : ''}" aria-label="${n}, ${k ? 'second' : 'first'} start"> to <input type="time" name="to${i}${k}" value="${w[k] ? w[k].to : ''}" aria-label="${n}, ${k ? 'second' : 'first'} end"></span>`).join('')}
      </div>`; }).join('')}
    </fieldset>`;
  function readTimes(form, s) {
    const f = form.elements, next = {};
    let total = 0;
    for (const [i, n] of DAYS) {
      const windows = [];
      for (const k of [0, 1]) {
        const a = f[`from${i}${k}`].value, b = f[`to${i}${k}`].value;
        if (!a && !b) continue;
        if (!a || !b || a >= b) return fail(form, `${n}: the end time must be later than the start time.`);
        windows.push({ from: a, to: b });
      }
      if (windows.length === 2 && windows[1].from < windows[0].to && windows[0].from < windows[1].to) return fail(form, `${n}: the two times overlap.`);
      const on = f['on' + i].checked;
      if (on && !windows.length) return fail(form, `${n} is ticked but has no times.`);
      if (on) total++;
      next[i] = { on, windows: windows.length ? windows : s.availability[i].windows };
    }
    if (!total) return fail(form, 'Choose at least one day when you can study.');
    const len = +f.sessionLen.value;
    if (+f.dailyHours.value * 60 < len) return fail(form, `One session takes ${len} minutes, so study hours per day must be at least that.`, 'dailyHours');
    Object.assign(s, { availability: next, dailyHours: +f.dailyHours.value, preferred: f.preferred.value, sessionLen: len, breakLen: +f.breakLen.value });
    return true;
  }
  const DIFF = [[1, 'Easy'], [2, 'Medium'], [3, 'Hard']];
  const PERF = [['behind', 'Behind where I want to be'], ['ontrack', 'On track'], ['ahead', 'Ahead']];

  /* ---------- signed out ---------- */
  function showAuth(mode, message) {
    $('#app').hidden = true;
    $('#auth').hidden = false;
    closeDialog();
    document.title = 'Study Guide';
    const reg = mode === 'register';
    $('#authForm').innerHTML = `<form data-form="${mode}" novalidate>
      <h2>${reg ? 'Create your account' : 'Sign in'}</h2>
      ${message ? `<p class="note">${esc(message)}</p>` : ''}
      ${reg ? field('Full name', 'name', { required: true, attrs: 'autocomplete="name" maxlength="120"' }) : ''}
      ${field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="email"' })}
      ${field('Password', 'password', { type: 'password', required: true, attrs: `autocomplete="${reg ? 'new-password' : 'current-password'}"`, hint: reg ? 'At least 8 characters.' : '' })}
      <button class="primary" type="submit">${reg ? 'Create account' : 'Sign in'}</button>
      <p class="switch">${reg ? 'Already have an account?' : 'New here?'} <button type="button" class="link" data-act="auth" data-id="${reg ? 'login' : 'register'}">${reg ? 'Sign in' : 'Create an account'}</button></p>
      ${store.server ? '' : `<p class="note">This copy is running without its server. Your account and plans stay in this browser only, and anyone who uses this browser could read them.</p>`}
    </form>`;
  }
  function signedIn(r) {
    store.email = r.email;
    store.version = r.version;
    store.doc = C.clean(r.doc);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && store.doc.profile.tz !== tz) { store.doc.profile.tz = tz; commit(); }
    $('#auth').hidden = true;
    $('#app').hidden = false;
    $('#saveState').textContent = store.server ? 'Saved to your account' : 'Saved in this browser';
    autoAdjust();
    render();
    tick();
  }

  /* ---------- calendar ---------- */
  const cal = { view: 'week', date: now().date, hide: new Set() };
  const entryText = s => {
    const d = store.doc, b = C.bookOf(d, s.bookId);
    return { sub: C.subjectOf(d, s.subjectId), book: b ? b.title : 'No textbook', ch: C.sessionChapter(d, s) || 'No chapter', status: C.statusOf(s, now()) };
  };
  function entry(s, size) {
    const x = entryText(s), time = `${fmtTime(s.start)} – ${fmtTime(s.end)}`, len = fmtMins(C.minutesOf(s));
    const all = `${x.sub.name}, ${x.book}, ${x.ch}, ${s.topic ? s.topic + ', ' : ''}${fmtDate(s.date)}, ${time}, ${len}, ${PRIORITY[s.priority]}, ${STATUS[x.status]}`;
    if (size === 'chip') return `<button type="button" class="chip ${x.status}" style="--c:${x.sub.color}" data-act="session" data-id="${s.id}" data-tip="${esc(all)}" aria-label="${esc(all)}"><b>${fmtTime(s.start)}</b> ${esc(x.sub.name)}</button>`;
    return `<button type="button" class="entry ${x.status} ${size || ''}" style="--c:${x.sub.color}" data-act="session" data-id="${s.id}">
      <span class="e-time">${time}</span><span class="e-len">${len}</span>
      <b class="e-sub">${esc(x.sub.name)}</b>
      <span class="e-book">${esc(x.book)}</span>
      <span class="e-ch">${esc(x.ch)}</span>
      ${s.topic ? `<span class="e-topic">${esc(s.topic)}</span>` : ''}
      <span class="e-foot"><span class="pri ${s.priority}">${PRIORITY[s.priority]}</span><span class="stat ${x.status}">${STATUS[x.status]}</span></span></button>`;
  }
  const examEntry = e => { const s = C.subjectOf(store.doc, e.subjectId); return `<button type="button" class="exam-tag" data-act="exam-edit" data-id="${e.id}">Exam: ${esc(s.name)}${e.name ? ', ' + esc(e.name) : ''}${e.time ? ' at ' + fmtTime(e.time) : ''}</button>`; };
  function calendar() {
    const d = store.doc, t = now().date, v = cal.view;
    const on = x => d.sessions.filter(s => s.date === x && !cal.hide.has(s.subjectId) && !(s.moved && C.statusOf(s, now()) === 'missed')).sort(C.bySlot);
    const ex = x => d.exams.filter(e => e.date === x && !cal.hide.has(e.subjectId));
    let title, body;
    if (v === 'month') {
      const first = cal.date.slice(0, 8) + '01', from = C.startOfWeek(first), month = cal.date.slice(0, 7);
      title = fmtDate(first, { month: 'long', year: 'numeric' });
      const last = C.addDays(C.addDays(first, 32).slice(0, 8) + '01', -1), weeks = Math.ceil((C.diffDays(from, last) + 1) / 7);
      body = `<div class="month"><div class="m-head">${DAYS.map(x => `<span>${x[1].slice(0, 3)}</span>`).join('')}</div>${Array.from({ length: weeks * 7 }, (_, i) => {
        const x = C.addDays(from, i), s = on(x);
        return `<div class="m-day${x.slice(0, 7) !== month ? ' out' : ''}${x === t ? ' today' : ''}"><button type="button" class="m-num" data-act="cal-day" data-id="${x}" aria-label="Open ${fmtDate(x)}, ${C.plural(s.length, 'session')}">${+x.slice(8)}</button>${ex(x).map(examEntry).join('')}${s.slice(0, 3).map(y => entry(y, 'chip')).join('')}${s.length > 3 ? `<button type="button" class="more" data-act="cal-day" data-id="${x}">${s.length - 3} more</button>` : ''}</div>`;
      }).join('')}</div>`;
    } else if (v === 'week') {
      const from = C.startOfWeek(cal.date), to = C.addDays(from, 6);
      title = `${fmtDate(from, { day: 'numeric', month: 'short' })} – ${fmtDate(to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
      body = `<div class="week">${Array.from({ length: 7 }, (_, i) => {
        const x = C.addDays(from, i), s = on(x);
        return `<section class="w-day${x === t ? ' today' : ''}${s.length || ex(x).length ? '' : ' free'}" aria-label="${fmtDate(x)}"><h3><button type="button" data-act="cal-day" data-id="${x}"><span>${fmtDate(x, { weekday: 'short' })}</span> <b>${+x.slice(8)}</b></button></h3>${ex(x).map(examEntry).join('')}${s.map(y => entry(y)).join('') || '<p class="none">Nothing planned</p>'}</section>`;
      }).join('')}</div>`;
    } else {
      title = fmtDate(cal.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      const s = on(cal.date), rows = [];
      s.forEach((x, i) => {
        const gap = i ? C.toMin(x.start) - C.toMin(s[i - 1].end) : 0;
        if (gap > 0 && gap <= 60) rows.push(`<p class="break">Break, ${fmtMins(gap)}</p>`);
        rows.push(entry(x, 'row'));
      });
      body = `<div class="day${cal.date === t ? ' today' : ''}">${ex(cal.date).map(examEntry).join('')}${rows.join('') || '<p class="none">Nothing planned for this day.</p>'}</div>`;
    }
    const unit = v;
    return `<section class="cal" aria-label="Academic calendar">
      <div class="cal-bar"><h2>${title}</h2>
        <div class="cal-nav"><button type="button" data-act="cal-move" data-id="-1" aria-label="Previous ${unit}">‹</button><button type="button" data-act="cal-today">Today</button><button type="button" data-act="cal-move" data-id="1" aria-label="Next ${unit}">›</button></div>
        <div class="seg" role="group" aria-label="Calendar view">${['month', 'week', 'day'].map(x => `<button type="button" data-act="cal-view" data-id="${x}" aria-pressed="${x === v}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div>
        <button type="button" class="add" data-act="session-add">Add session</button></div>
      ${d.subjects.length ? `<div class="legend" role="group" aria-label="Show subjects">${d.subjects.map(s => `<button type="button" style="--c:${s.color}" data-act="cal-filter" data-id="${s.id}" aria-pressed="${!cal.hide.has(s.id)}">${esc(s.name)}</button>`).join('')}</div>` : ''}
      ${body}</section>`;
  }

  /* ---------- pages ---------- */
  const head = (title, extra) => `<div class="page-head"><h1>${title}</h1><div class="head-act">${extra || ''}${bell()}</div></div>`;
  const bell = () => { const n = store.doc.notices.filter(x => !x.read).length; return `<button type="button" class="bell${n ? ' on' : ''}" data-act="notices">${n ? `${n} new ${n === 1 ? 'reminder' : 'reminders'}` : 'Reminders'}</button>`; };
  function banner() {
    const d = store.doc, miss = C.progress(d, now()).missed;
    if (!d.plan) return '';
    if (d.plan.stale) return `<div class="banner"><p>Your subjects, textbooks, exams or study times have changed since this plan was made.</p><button type="button" class="primary" data-act="plan-update">Update plan</button></div>`;
    if (miss) return `<div class="banner"><p>You have ${C.plural(miss, 'missed session')}. Update the plan to fit the work into the days ahead.</p><button type="button" class="primary" data-act="plan-update">Update plan</button></div>`;
    return '';
  }
  function setupSteps() {
    const d = store.doc, confirmed = d.books.some(b => b.confirmed && b.chapters.length);
    const st = [
      ['Add your subjects', d.subjects.length, '#subjects', 'Include how hard each one feels.'],
      ['Add your textbooks', d.books.length, '#books', 'By ISBN, by title, or by hand.'],
      ['Confirm the chapters', confirmed, d.books.length ? '#book/' + (d.books.find(b => !b.confirmed) || d.books[0]).id : '#books', 'From the contents page, a PDF or typed in.'],
      ['Add your exam dates', d.exams.length, '#exams', 'Optional, but the plan is better with them.'],
      ['Create your study plan', d.sessions.length, '#planner', 'It fills your calendar with chapters, not just subjects.']
    ];
    const next = st.findIndex(x => !x[1]);
    return `<section class="setup"><h2>Set up your plan</h2><ol>${st.map((x, i) => `<li class="${x[1] ? 'ok' : i === next ? 'next' : ''}"><a href="${x[2]}">${x[0]}</a><span>${x[1] ? 'Done' : x[3]}</span></li>`).join('')}</ol></section>`;
  }

  const views = {
    onboarding() {
      const d = store.doc;
      return `<div class="narrow"><h1>Welcome, ${esc(d.profile.name.split(' ')[0])}</h1><p class="lead">These answers shape your timetable. You can change them at any time.</p>
      <form data-form="onboarding" novalidate>
        <fieldset class="sheet"><legend>About you</legend>${profileFields(d.profile)}</fieldset>
        <fieldset class="sheet"><legend>Subjects</legend><p class="hint">Add an exam date if you know it.</p><div id="rows">${subjectRow(0)}${subjectRow(1)}${subjectRow(2)}</div><button type="button" data-act="row-add">Add another subject</button></fieldset>
        <fieldset class="sheet"><legend>Study time</legend>${timeFields(d.settings)}</fieldset>
        <button class="primary big" type="submit">Save and continue</button>
      </form></div>`;
    },

    dashboard() {
      const d = store.doc, n = now(), p = C.progress(d, n);
      const open = d.sessions.filter(s => C.statusOf(s, n) === 'planned').sort(C.bySlot), s = open[0];
      let next;
      if (!d.sessions.length) next = setupSteps();
      else if (!s) next = `<section class="next"><p class="when">No sessions ahead</p><h2>Your plan is finished</h2><p>Add a textbook or an exam, then create a new plan.</p><a class="btn" href="#planner">Open the planner</a></section>`;
      else {
        const x = entryText(s), live = s.date === n.date && s.start <= C.toTime(n.min);
        next = `<section class="next" style="--c:${x.sub.color}"><p class="when">${live ? `Now, until ${fmtTime(s.end)}` : `${relDay(s.date)}, ${fmtTime(s.start)} – ${fmtTime(s.end)}`}</p>
          <h2>${esc(x.sub.name)}, ${esc(x.ch)}</h2><p>${s.topic ? esc(s.topic) + '. ' : ''}From ${esc(x.book)}.</p>
          <div class="row"><button type="button" class="primary" data-act="done" data-id="${s.id}">Mark complete</button><button type="button" data-act="session" data-id="${s.id}">See instructions</button></div></section>`;
      }
      const side = `<aside class="facts"><dl>
          <div><dt>Today</dt><dd>${p.today.total ? `${p.today.done} of ${p.today.total} sessions` : 'No sessions'}</dd></div>
          <div><dt>This week</dt><dd>${fmtMins(p.week.done)} of ${fmtMins(p.week.planned)}</dd></div>
          <div><dt>Streak</dt><dd>${C.plural(p.streak, 'day')}</dd></div></dl>
        <h2>Exams</h2>${p.exams.length ? `<ul class="exam-mini">${p.exams.slice(0, 3).map(e => `<li><a href="#exams"><b>${esc(C.subjectOf(d, e.exam.subjectId).name)}</b> ${inDays(e.days)}</a><span>${e.total ? `${e.left} of ${e.total} chapters left` : 'No chapters yet'}</span></li>`).join('')}</ul>` : '<p class="hint">No exam dates yet. <a href="#exams">Add one</a></p>'}</aside>`;
      return head(fmtDate(n.date, { weekday: 'long', day: 'numeric', month: 'long' })) + banner() + `<div class="top">${next}${side}</div>` + calendar();
    },

    calendar: () => head('Academic Calendar') + banner() + calendar(),

    planner() {
      const d = store.doc, S = d.settings, n = now();
      if (draft) return head('AI Study Planner') + draftView();
      const ready = d.subjects.map(s => {
        const b = d.books.filter(x => x.subjectId === s.id), c = b.filter(x => x.confirmed).flatMap(x => x.chapters), left = c.filter(x => !x.done).length, waiting = b.filter(x => !x.confirmed);
        const e = C.progress(d, n).exams.find(x => x.exam.subjectId === s.id);
        return `<tr><th scope="row"><span class="dot" style="--c:${s.color}"></span>${esc(s.name)}</th><td>${c.length ? `${left} of ${c.length} chapters to study` : waiting.length ? `<a href="#book/${waiting[0].id}">Confirm the chapters</a>` : '<a href="#books">Add a textbook</a>'}</td><td>${e ? `Exam ${inDays(e.days)}` : 'No exam date'}</td><td>${DIFF[s.difficulty - 1][1]}</td></tr>`;
      }).join('');
      const any = d.books.some(b => b.confirmed && b.chapters.length);
      return head('AI Study Planner') + banner() + (d.plan ? `<section class="sheet"><h2>Current plan</h2><p>${d.plan.summary ? esc(d.plan.summary) : 'Your calendar follows this plan.'}</p><p class="hint">${d.plan.engine === 'ai' ? 'Chapter times and advice by AI.' : 'Made with the built-in planning rules.'} Saved ${esc(new Date(d.plan.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}. ${C.plural(d.sessions.filter(s => C.statusOf(s, n) === 'planned').length, 'session')} ahead.</p>${missing(d.plan.missing)}</section>` : '') +
        `<section class="sheet"><h2>What goes into the plan</h2>
          ${d.subjects.length ? `<div class="scroll"><table class="plain"><thead><tr><th>Subject</th><th>Textbook chapters</th><th>Exam</th><th>Difficulty</th></tr></thead><tbody>${ready}</tbody></table></div>` : '<p>Start with <a href="#subjects">your subjects</a>.</p>'}
        </section>
        <form class="sheet" data-form="plan" novalidate><h2>${d.plan ? 'Create a new plan' : 'Create your plan'}</h2>
          <div class="grid4">${field('Start', 'from', { type: 'date', value: n.date, required: true, attrs: `min="${n.date}"` })}
          ${field('Plan until', 'until', { value: '', options: [['', d.exams.some(e => e.date > n.date) ? 'The last exam' : '8 weeks from the start'], ['14', '2 weeks'], ['28', '4 weeks'], ['56', '8 weeks'], ['84', '12 weeks'], ['168', '24 weeks']] })}</div>
          ${check('Include practice questions', 'practice', S.practice, 'One session after every two chapters.')}
          ${check('Include revision before exams', 'revision', S.revision, 'In the last days before each exam.')}
          ${check('Adjust the plan when I miss sessions', 'autoAdjust', S.autoAdjust, 'Missed work moves to free times the next day.')}
          <p class="hint">Uses your free times: up to ${S.dailyHours} hours a day in ${S.sessionLen}-minute sessions. <a href="#settings">Change study times</a></p>
          <button class="primary big" type="submit"${any ? '' : ' disabled'}>Create study plan</button>
          <p class="hint">${any ? (store.ai ? 'AI judges how long each chapter needs and how to study it. Then the planner fits the sessions into your free times. You can check the plan before it goes in the calendar.' : 'AI is off in this copy, so chapter times come from the number of topics or pages, the difficulty and your exam dates. You can check the plan before it goes in the calendar.') : 'Confirm the chapters of at least one textbook first.'}</p>
        </form>`;
    },

    books() {
      const d = store.doc;
      const shelves = d.subjects.map(s => {
        const b = d.books.filter(x => x.subjectId === s.id);
        return `<section class="shelf"><h2>${esc(s.name)}</h2>${b.length ? `<ul>${b.map(x => {
          const done = x.chapters.filter(c => c.done).length, t = x.chapters.length, pct = t ? done / t * 100 : 0;
          return `<li><a class="spine" href="#book/${x.id}" style="--c:${s.color};--p:${pct}%"><b>${esc(x.title)}</b><span>${esc([x.author, x.edition].filter(Boolean).join(', ') || 'Author not given')}</span><em>${t ? (x.confirmed ? `${done} of ${t} chapters` : 'Confirm chapters') : 'Add chapters'}</em></a></li>`;
        }).join('')}</ul>` : '<p class="hint">No textbook yet.</p>'}<button type="button" class="quiet" data-act="book-add" data-id="${s.id}">Add a ${esc(s.name)} textbook</button></section>`;
      }).join('');
      return head('My Textbooks', d.subjects.length ? '<button type="button" class="primary" data-act="book-add">Add textbook</button>' : '') + (d.subjects.length ? `<div class="shelves">${shelves}</div>` : '<p class="empty">Textbooks are kept by subject. <a href="#subjects">Add your subjects first</a>.</p>');
    },

    book(id) {
      const d = store.doc, b = C.bookOf(d, id);
      if (!b) return head('My Textbooks') + '<p class="empty">This textbook is no longer in your list. <a href="#books">See all textbooks</a></p>';
      const s = C.subjectOf(d, b.subjectId), done = b.chapters.filter(c => c.done).length;
      const info = [['Subject', s.name], ['Author', b.author], ['Publisher', b.publisher], ['Edition', b.edition], ['Published', b.year], ['ISBN', b.isbn], ['Details from', b.source]].filter(x => x[1]);
      return head(esc(b.title), `<button type="button" data-act="book-edit" data-id="${b.id}">Edit details</button>`) + `<p class="crumb"><a href="#books">All textbooks</a></p>
      <div class="book"><aside>${b.cover ? `<img src="${esc(b.cover)}" alt="Cover of ${esc(b.title)}" loading="lazy">` : ''}<dl class="info">${info.map(x => `<div><dt>${x[0]}</dt><dd>${esc(x[1])}</dd></div>`).join('')}</dl><button type="button" class="danger" data-act="book-del" data-id="${b.id}">Remove textbook</button></aside>
      <section><div class="ch-head"><h2>Chapters</h2>${b.chapters.length ? `<p>${done} of ${b.chapters.length} completed</p>` : ''}</div>
        ${b.chapters.length && !b.confirmed ? `<div class="banner"><p>Compare this list with the contents page of your own copy. Only confirmed chapters go into a plan.</p><div class="row"><button type="button" class="primary" data-act="toc-confirm" data-id="${b.id}">The list is right</button><button type="button" data-act="toc-edit" data-id="${b.id}">Correct it</button></div></div>` : ''}
        ${b.chapters.length ? `<p class="hint">Chapter list from: ${esc(b.chaptersFrom || 'you')}.</p><ul class="chapters">${b.chapters.map(c => `<li class="${c.done ? 'done' : ''}">
            <label class="check"><input type="checkbox" data-act="ch-done" data-id="${c.id}"${c.done ? ' checked' : ''}><span><b>${esc(C.chapterName(c))}</b>${c.topics.length ? `<small>${esc(c.topics.join(', '))}</small>` : ''}${c.objectives.length ? `<small>Objectives: ${esc(c.objectives.join('; '))}</small>` : ''}</span></label>
            <button type="button" class="pill" data-act="ch-revise" data-id="${c.id}" aria-pressed="${c.revise}">${c.revise ? 'Needs revision' : 'Flag for revision'}</button>
            <button type="button" class="quiet" data-act="ch-edit" data-id="${c.id}" aria-label="Edit ${esc(C.chapterName(c))}">Edit</button></li>`).join('')}</ul>
            <div class="row"><button type="button" data-act="ch-add" data-id="${b.id}">Add a chapter</button><button type="button" data-act="toc" data-id="${b.id}">Replace the list</button></div>`
          : `<p>Study Guide doesn't know what is inside this book from its title or ISBN. Give it the contents page from your own copy.</p>${tocOptions(b.id)}`}
      </section></div>`;
    },

    subjects() {
      const d = store.doc, p = C.progress(d, now());
      return head('My Subjects', '<button type="button" class="primary" data-act="subject-add">Add subject</button>') + (d.subjects.length ? `<ul class="subjects">${p.subjects.map(x => {
        const s = x.subject;
        return `<li style="--c:${s.color}"><h2>${esc(s.name)}</h2><dl class="info"><div><dt>Difficulty</dt><dd>${DIFF[s.difficulty - 1][1]}</dd></div><div><dt>Performance</dt><dd>${PERF.find(y => y[0] === s.performance)[1]}</dd></div><div><dt>Grade</dt><dd>${esc(s.current || 'Not set')}${s.target ? `, aiming for ${esc(s.target)}` : ''}</dd></div></dl>
          <p>${x.total ? `${x.done} of ${x.total} chapters completed` : 'No chapters yet. <a href="#books">Add a textbook</a>'}</p>${x.total ? meter(x.pct, `${x.pct}% of ${s.name} chapters completed`) : ''}
          <div class="row"><button type="button" data-act="subject-edit" data-id="${s.id}">Edit</button><button type="button" class="danger" data-act="subject-del" data-id="${s.id}">Remove</button></div></li>`;
      }).join('')}</ul>` : '<p class="empty">Add each subject you are studying. Its colour is used across your calendar.</p>');
    },

    exams() {
      const d = store.doc, n = now(), p = C.progress(d, n), past = d.exams.filter(e => e.date < n.date);
      return head('Examinations', d.subjects.length ? '<button type="button" class="primary" data-act="exam-add">Add exam</button>' : '') + (p.exams.length ? `<ul class="exams">${p.exams.map(x => {
        const s = C.subjectOf(d, x.exam.subjectId);
        return `<li style="--c:${s.color}"><div class="count"><b>${x.days}</b>${x.days === 1 ? 'day' : 'days'}</div><div><h2>${esc(s.name)}${x.exam.name ? ', ' + esc(x.exam.name) : ''}</h2><p>${fmtDate(x.exam.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${x.exam.time ? ', ' + fmtTime(x.exam.time) : ''}</p>
          <p>${x.total ? `${x.done} of ${x.total} chapters ready, ${x.left} remaining` : 'No confirmed chapters for this subject yet.'}</p>${x.total ? meter(x.pct, `${x.pct}% prepared`) : ''}</div>
          <div class="row"><button type="button" data-act="exam-edit" data-id="${x.exam.id}">Edit</button><button type="button" class="danger" data-act="exam-del" data-id="${x.exam.id}">Remove</button></div></li>`;
      }).join('')}</ul>` : `<p class="empty">${d.subjects.length ? 'No upcoming exams. Add one and the plan will finish its chapters before that date.' : '<a href="#subjects">Add your subjects first</a>, then their exam dates.'}</p>`) +
        (past.length ? `<details class="past"><summary>Past exams (${past.length})</summary><ul>${past.map(e => `<li>${esc(C.subjectOf(d, e.subjectId).name)}${e.name ? ', ' + esc(e.name) : ''}, ${fmtDate(e.date, { day: 'numeric', month: 'short', year: 'numeric' })} <button type="button" class="quiet" data-act="exam-del" data-id="${e.id}">Remove</button></li>`).join('')}</ul></details>` : '');
    },

    reminders() {
      const d = store.doc, R = d.settings.reminders, n = now(), t = C.abs(n.date, n.min);
      const next = C.reminders(d, t, t + 7 * 1440).filter(x => x.at > t && !/\.[em]$/.test(x.key)).slice(0, 12); // not the ones that depend on a session being missed
      const supported = 'Notification' in window && 'serviceWorker' in navigator && location.protocol !== 'file:';
      const on = supported && Notification.permission === 'granted' && local.get('sg-notify');
      return head('Study Reminders') + `<section class="sheet"><h2>Notifications on this device</h2>
        ${!supported ? `<p>${location.protocol === 'file:' ? 'Browsers only allow notifications when the app is opened from a web address, not from a file.' : "This browser doesn't support notifications. On iPhone and iPad, add Study Guide to the Home Screen first."} Reminders still appear inside the app.</p>`
          : on ? `<p>On. ${store.server ? 'Reminders arrive even when Study Guide is closed.' : 'Reminders arrive while Study Guide is open in a tab.'}</p><div class="row"><button type="button" data-act="notify-test">Send a test</button><button type="button" data-act="notify-off">Turn off</button></div>`
          : Notification.permission === 'denied' ? '<p>Notifications are blocked. Allow them for this site in your browser settings, then reload the page.</p>'
          : `<p>Get a notification before each session, ${store.server ? 'even when Study Guide is closed' : 'while Study Guide is open in a tab'}.</p><button type="button" class="primary" data-act="notify-on">Turn on notifications</button>`}</section>
      <div class="cols"><form class="sheet" data-form="reminders" novalidate><h2>What to remind you about</h2>
        <fieldset class="befores"><legend>Before a session starts</legend>${[...new Set([60, 30, 15, 10, 5, ...R.before])].sort((a, b) => b - a).map(m => `<label class="check"><input type="checkbox" name="before" value="${m}"${R.before.includes(m) ? ' checked' : ''}><span>${fmtMins(m)}</span></label>`).join('')}
          ${field('Another time, in minutes', 'custom', { type: 'number', attrs: 'min="1" max="1440"', optional: true })}</fieldset>
        ${check('When a session starts', 'start', R.start)}${check('When a session ends', 'after', R.after, 'Asks you to mark the chapter complete or reschedule it.')}${check('When I miss a session', 'missed', R.missed)}
        ${check("The day's plan", 'daily', R.daily)}${check('Upcoming exams', 'exams', R.exams, '30, 14, 7, 3 and 1 days before, and on the day.')}${check('Incomplete chapters', 'chapters', R.chapters, 'Once a week, on Sunday.')}
        ${field('Time for daily reminders', 'dailyAt', { type: 'time', value: R.dailyAt, required: true })}
        <button class="primary" type="submit">Save reminders</button></form>
      <section class="sheet"><h2>Coming up this week</h2>${next.length ? `<ul class="notes">${next.map(x => { const at = new Date(x.at * 60000).toISOString(); return `<li><time>${relDay(at.slice(0, 10))}, ${fmtTime(at.slice(11, 16))}</time><b>${esc(x.title)}</b><p>${esc(x.body)}</p></li>`; }).join('')}</ul>` : '<p class="hint">Reminders come from the sessions and exams in your calendar. There are none in the next 7 days.</p>'}</section></div>`;
    },

    progress() {
      const d = store.doc, n = now(), p = C.progress(d, n), m0 = n.date.slice(0, 8) + '01';
      const mDone = d.sessions.filter(s => s.status === 'done' && (s.doneAt || s.date) >= m0 && (s.doneAt || s.date) <= n.date).length;
      const mAll = d.sessions.filter(s => s.date >= m0 && s.date <= n.date && !s.moved).length;
      const tile = (l, v, s) => `<div><dt>${l}</dt><dd>${v}</dd><small>${s}</small></div>`;
      return head('Progress Tracker') + `<dl class="tiles">
          ${tile('Chapters completed', p.chaptersDone, `${p.chaptersTotal - p.chaptersDone} pending`)}
          ${tile('Today', `${p.today.done} of ${p.today.total}`, 'sessions completed')}
          ${tile('This week', fmtMins(p.week.done), `of ${fmtMins(p.week.planned)} planned`)}
          ${tile('This month', fmtMins(p.minutesBetween(m0, n.date)), `${C.plural(mDone, 'session')} completed${mAll ? `, ${mAll} scheduled so far` : ''}`)}
          ${tile('Streak', C.plural(p.streak, 'day'), 'Days with no sessions planned are skipped')}</dl>
        ${chart()}
        <div class="cols"><section class="sheet"><h2>Subjects</h2>${p.subjects.length ? `<ul class="bars">${p.subjects.map(x => `<li><span class="dot" style="--c:${x.subject.color}"></span><b>${esc(x.subject.name)}</b><span>${x.total ? `${x.pct}%` : 'No chapters'}</span>${meter(x.pct, `${x.done} of ${x.total} chapters completed`)}<small>${x.total ? `${x.done} completed, ${x.total - x.done} pending${x.revise ? `, ${x.revise} to revise` : ''}` : ''}</small></li>`).join('')}</ul>` : '<p class="hint">No subjects yet.</p>'}</section>
        <section class="sheet"><h2>Exam preparation</h2>${p.exams.length ? `<ul class="bars">${p.exams.map(x => { const s = C.subjectOf(d, x.exam.subjectId); return `<li><span class="dot" style="--c:${s.color}"></span><b>${esc(s.name)}${x.exam.name ? ', ' + esc(x.exam.name) : ''}</b><span>${x.pct}%</span>${meter(x.pct, `${x.pct}% prepared`)}<small>${x.total ? C.plural(x.left, 'chapter') + ' left, exam ' : 'No chapters yet, exam '}${inDays(x.days)}</small></li>`; }).join('')}</ul>` : '<p class="hint">No upcoming exams.</p>'}</section></div>
        ${d.books.length ? `<section class="sheet"><h2>Chapters by textbook</h2><div class="scroll"><table class="plain"><thead><tr><th>Textbook</th><th>Completed</th><th>Pending</th><th>Next chapter</th></tr></thead><tbody>${d.books.map(b => { const c = b.chapters.filter(x => x.done).length, nx = b.chapters.find(x => !x.done); return `<tr><th scope="row"><a href="#book/${b.id}">${esc(b.title)}</a></th><td>${c}</td><td>${b.chapters.length - c}</td><td>${nx ? esc(C.chapterName(nx)) : b.chapters.length ? 'All completed' : 'No chapters'}</td></tr>`; }).join('')}</tbody></table></div></section>` : ''}`;
    },

    settings() {
      const d = store.doc;
      return head('Profile and Settings') + `<div class="narrow"><form class="sheet" data-form="profile" novalidate><h2>Profile</h2>${profileFields(d.profile)}<button class="primary" type="submit">Save profile</button></form>
      <form class="sheet" data-form="times" novalidate><h2>Study times</h2>${timeFields(d.settings)}<button class="primary" type="submit">Save study times</button></form>
      <section class="sheet"><h2>Days off</h2><p class="hint">Nothing is scheduled on these dates.</p>${d.settings.daysOff.length ? `<ul class="tags">${d.settings.daysOff.map(x => `<li>${fmtDate(x, { day: 'numeric', month: 'short', year: 'numeric' })} <button type="button" class="quiet" data-act="off-del" data-id="${x}" aria-label="Remove ${fmtDate(x)}">Remove</button></li>`).join('')}</ul>` : ''}<form data-form="dayoff" class="inline" novalidate>${field('Date', 'date', { type: 'date', required: true, attrs: `min="${now().date}"` })}<button type="submit">Add day off</button></form></section>
      <section class="sheet"><h2>Account</h2><p>Signed in as ${esc(store.email)}. ${store.server ? 'Your data is kept in your account on the server.' : 'Your data is kept in this browser only.'}</p>
        <div class="row"><button type="button" data-act="logout">Sign out</button><button type="button" data-act="export">Download my data</button>${store.server ? '<button type="button" data-act="password">Change password</button>' : '<button type="button" data-act="import">Load a data file</button>'}<button type="button" class="danger" data-act="account-del">Delete account</button></div></section></div>`;
    }
  };

  /* ---------- study hours chart ---------- */
  let range = 'week';
  function chartData() {
    const n = now().date, p = C.progress(store.doc, now()), out = [];
    if (range === 'day') for (let i = 13; i >= 0; i--) { const x = C.addDays(n, -i); out.push([fmtDate(x, { day: 'numeric', month: 'short' }), p.minutesBetween(x, x)]); }
    if (range === 'week') for (let i = 7; i >= 0; i--) { const x = C.startOfWeek(C.addDays(n, -7 * i)); out.push([fmtDate(x, { day: 'numeric', month: 'short' }), p.minutesBetween(x, C.addDays(x, 6))]); }
    if (range === 'month') {
      let x = n.slice(0, 8) + '01';
      for (let i = 0; i < 6; i++) { const end = C.addDays(C.addDays(x, 32).slice(0, 8) + '01', -1); out.unshift([fmtDate(x, { month: 'short', year: 'numeric' }), p.minutesBetween(x, end)]); x = C.addDays(x, -1).slice(0, 8) + '01'; }
    }
    return out;
  }
  function chart() {
    const data = chartData(), hours = data.map(x => x[1] / 60), top = Math.max(1, ...hours);
    const step = [0.5, 1, 2, 5, 10, 20, 50].find(s => top / s <= 4) || 100, max = Math.ceil(top / step) * step;
    const W = 760, H = 220, L = 34, B = 26, T = 18, iw = W - L, ih = H - B - T, slot = iw / data.length, bw = Math.min(24, slot - 6);
    const y = h => T + ih - h / max * ih;
    let g = '';
    for (let v = 0; v <= max + 0.001; v += step) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    const last = data.length - 1;
    data.forEach(([l, m], i) => {
      const h = m / 60, x = L + slot * i + (slot - bw) / 2, yy = y(h), r = Math.min(4, T + ih - yy), tip = `${l}: ${fmtMins(m)}`;
      g += `<g tabindex="0" role="img" aria-label="${esc(tip)}" data-tip="${esc(tip)}" class="bar"><rect x="${L + slot * i}" y="${T}" width="${slot}" height="${ih}" fill="transparent"/>${m ? `<path d="M${x},${T + ih}V${yy + r}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}V${T + ih}z"/>` : ''}</g>`;
      if (range !== 'day' || i % 2 === last % 2) g += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`;
    });
    const kind = { day: 'day', week: 'week', month: 'month' }[range];
    return `<section class="sheet chart"><div class="ch-head"><h2>Hours studied per ${kind}</h2><div class="seg" role="group" aria-label="Period">${[['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(x => `<button type="button" data-act="range" data-id="${x[0]}" aria-pressed="${range === x[0]}">${x[1]}</button>`).join('')}</div></div>
      <div class="scroll"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Hours studied per ${kind}">${g}</svg></div>
      <p class="hint">Counted when you mark a session complete.${range === 'week' ? ' Weeks start on the date shown.' : ''}</p><details><summary>Show as a table</summary><table class="plain"><thead><tr><th>${{ day: 'Day', week: 'Week from', month: 'Month' }[range]}</th><th>Time studied</th></tr></thead><tbody>${data.map(x => `<tr><td>${esc(x[0])}</td><td>${fmtMins(x[1])}</td></tr>`).join('')}</tbody></table></details></section>`;
  }

  /* ---------- plan draft ---------- */
  let draft = null;
  const missing = list => (list && list.length ? `<div class="warn"><b>Not in the plan</b><ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '');
  function draftView() {
    const d = store.doc, r = draft.result, weeks = new Map(), tot = {};
    for (const s of r.sessions) {
      const w = C.startOfWeek(s.date);
      if (!weeks.has(w)) weeks.set(w, []);
      weeks.get(w).push(s);
      const t = tot[s.subjectId] = tot[s.subjectId] || { n: 0, m: 0 };
      t.n++; t.m += C.minutesOf(s);
    }
    return `<section class="sheet draft"><h2>Check your plan</h2>${draft.note ? `<p class="warn">${esc(draft.note)}</p>` : ''}${draft.summary ? `<p class="lead">${esc(draft.summary)}</p>` : ''}
      <p>${C.plural(r.sessions.length, 'session')} from ${fmtDate(r.start)} to ${fmtDate(r.until)}: ${d.subjects.filter(s => tot[s.id]).map(s => `${esc(s.name)} ${fmtMins(tot[s.id].m)}`).join(', ') || 'none'}.</p>
      ${missing(r.missing)}
      <div class="row"><button type="button" class="primary" data-act="draft-save"${r.sessions.length ? '' : ' disabled'}>Save to calendar</button><button type="button" data-act="draft-again">Create it again</button><button type="button" class="quiet" data-act="draft-drop">Discard</button></div>
      <p class="hint">Saving replaces upcoming sessions from the old plan. Completed sessions and any you added or edited yourself stay. You can edit every session in the calendar afterwards.</p></section>
      ${[...weeks].map(([w, list], i) => `<details class="sheet wk"${i < 2 ? ' open' : ''}><summary>Week of ${fmtDate(w, { day: 'numeric', month: 'long' })} <span>${C.plural(list.length, 'session')}</span></summary><div class="scroll"><table class="plain"><tbody>${list.map((s, k) => { const x = entryText(s); return `<tr><th scope="row">${k && list[k - 1].date === s.date ? '' : fmtDate(s.date)}</th><td class="nw">${fmtTime(s.start)} – ${fmtTime(s.end)}</td><td><span class="dot" style="--c:${x.sub.color}"></span>${esc(x.sub.name)}</td><td><b>${esc(x.ch)}</b><small>${esc([s.topic, x.book].filter(Boolean).join(', '))}</small></td></tr>`; }).join('')}</tbody></table></div></details>`).join('')}`;
  }
  async function makeDraft(opt, btn) {
    const d = store.doc;
    let engine = 'rules', summary = '', note = '', est = {};
    if (store.ai) {
      busy(btn, 'Reading your chapters and exam dates');
      try {
        await flush();
        const r = await api('POST', 'ai/plan', {});
        for (const c of r.chapters) est[c.id] = c;
        engine = 'ai'; summary = r.summary;
      } catch (e) { note = `${e.message} This draft uses the built-in planning rules instead.`; }
    }
    const copy = structuredClone(d);
    for (const b of copy.books) for (const c of b.chapters) Object.assign(c, est[c.id] ? { minutes: est[c.id].minutes, weight: est[c.id].weight, focus: est[c.id].focus } : engine === 'rules' && store.ai ? {} : { minutes: null, weight: null, focus: '' });
    draft = { opt, est, engine, summary, note, result: C.plan(copy, { now: now(), from: opt.from, until: opt.until }) };
    render();
    window.scrollTo(0, 0);
  }
  function updatePlan(quiet) {
    const d = store.doc, n = now(), old = d.plan || {};
    const until = old.until && old.until > n.date && !d.exams.some(e => e.date > old.until) ? old.until : undefined;
    const r = C.plan(d, { now: n, until });
    C.applyPlan(d, r, n, { engine: old.engine || 'rules', summary: old.summary });
    commit();
    if (!quiet) toast(`Plan updated. ${C.plural(r.sessions.length, 'session')} in your calendar.`);
  }
  // Once a day, work that was missed before today moves into the days ahead.
  function autoAdjust() {
    const d = store.doc, n = now();
    if (!d.plan || !d.settings.autoAdjust || d.plan.stale) return;
    const late = d.sessions.filter(s => s.auto && !s.moved && s.date < n.date && C.statusOf(s, n) === 'missed').length;
    if (!late) return;
    updatePlan(true);
    toast(`${C.plural(late, 'missed session')} moved into the days ahead.`);
  }

  /* ---------- sessions ---------- */
  function showSession(id) {
    const d = store.doc, s = d.sessions.find(x => x.id === id);
    if (!s) return toast('That session is no longer in your calendar.');
    const x = entryText(s), b = C.bookOf(d, s.bookId), done = x.status === 'done';
    dialog(`${x.sub.name}, ${x.ch}`, `<div class="detail" style="--c:${x.sub.color}">
      <p class="when">${fmtDate(s.date, { weekday: 'long', day: 'numeric', month: 'long' })}, ${fmtTime(s.start)} – ${fmtTime(s.end)}</p>
      <dl class="info"><div><dt>Type</dt><dd>${TYPE[s.type]}</dd></div><div><dt>Duration</dt><dd>${fmtMins(C.minutesOf(s))}</dd></div><div><dt>Priority</dt><dd>${PRIORITY[s.priority].split(' ')[0]}</dd></div><div><dt>Status</dt><dd>${STATUS[x.status]}</dd></div>${s.topic ? `<div class="full"><dt>Topic</dt><dd>${esc(s.topic)}</dd></div>` : ''}</dl>
      ${s.steps.length ? `<h3>What to do</h3><ol class="steps">${s.steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}${s.notes ? `<h3>Your notes</h3><p class="pre">${esc(s.notes)}</p>` : ''}
      ${b ? `<h3>Textbook</h3><p><a href="#book/${b.id}" data-act="close-go">${esc(b.title)}</a><br>${esc([b.author, b.publisher, b.edition, b.year].filter(Boolean).join(', '))}${b.isbn ? `<br>ISBN ${esc(b.isbn)}` : ''}</p>` : ''}
      ${done ? '' : `<label class="check"><input type="checkbox" id="needRev"><span>I need to revise this again<small>Adds a revision session the next time the plan updates.</small></span></label>`}
      <div class="row">${done ? `<button type="button" data-act="undone" data-id="${s.id}">Mark as not complete</button>` : `<button type="button" class="primary" data-act="done" data-id="${s.id}">Mark complete</button><button type="button" data-act="session-next" data-id="${s.id}">Move to next free time</button>`}<button type="button" data-act="session-edit" data-id="${s.id}">Edit</button><button type="button" class="danger" data-act="session-del" data-id="${s.id}">Delete</button></div></div>`);
  }
  function sessionForm(s) {
    const d = store.doc, books = d.books.filter(b => b.chapters.length);
    if (!books.length) return dialog('Add a study session', '<p>Each session belongs to a chapter, so add a textbook and its chapters first.</p><div class="row"><a class="btn" href="#books" data-act="close-go">Go to My Textbooks</a></div>');
    const isNew = !s;
    s = s || { date: cal.date < now().date ? now().date : cal.date, start: '16:00', end: C.toTime(960 + d.settings.sessionLen), type: 'study', priority: 'medium', topic: '', notes: '', chapterId: '' };
    const opts = books.map(b => `<optgroup label="${esc(C.subjectOf(d, b.subjectId).name + ': ' + b.title)}">${b.chapters.map(c => `<option value="${c.id}"${c.id === s.chapterId ? ' selected' : ''}>${esc(C.chapterName(c))}</option>`).join('')}</optgroup>`).join('');
    dialog(isNew ? 'Add a study session' : 'Edit study session', `<form data-form="session" data-id="${s.id || ''}" novalidate>
      <div class="field"><label for="f-chapterId">Chapter</label><select id="f-chapterId" name="chapterId" required>${opts}</select><p class="err" hidden></p></div>
      ${field('Topic', 'topic', { value: s.topic, optional: true, attrs: 'maxlength="400"' })}
      <div class="grid3">${field('Date', 'date', { type: 'date', value: s.date, required: true })}${field('Start', 'start', { type: 'time', value: s.start, required: true })}${field('End', 'end', { type: 'time', value: s.end, required: true })}</div>
      <div class="grid3">${field('Type', 'type', { value: s.type, options: Object.entries(TYPE) })}${field('Priority', 'priority', { value: s.priority, options: [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']] })}</div>
      ${field('Notes', 'notes', { value: s.notes, area: 3, optional: true })}
      <div class="row"><button class="primary" type="submit">${isNew ? 'Add session' : 'Save session'}</button></div></form>`);
  }
  const finish = (msg, act) => { commit(); closeDialog(); render(); if (msg) toast(msg, act); };

  /* ---------- textbooks ---------- */
  const tocOptions = id => `<ul class="options">
    <li><button type="button" data-act="toc-type" data-id="${id}">Type or paste the contents</button><span>One chapter per line.</span></li>
    <li><button type="button" data-act="toc-file" data-id="${id}">Upload a PDF or text file</button><span>Only if you are allowed to have the file. It is read on this device and not stored.</span></li>
    ${store.ai ? `<li><button type="button" data-act="toc-photo" data-id="${id}">Upload a photo of the contents page</button><span>AI reads the chapter names from the photo.</span></li>` : ''}</ul>`;
  let found = [];
  function bookDialog(subjectId, tab) {
    found = [];
    const byIsbn = tab !== 'title';
    dialog('Add a textbook', `<div class="seg" role="group" aria-label="Find by"><button type="button" data-act="book-tab" data-id="isbn" aria-pressed="${byIsbn}">ISBN</button><button type="button" data-act="book-tab" data-id="title" aria-pressed="${!byIsbn}">Title</button></div>
      ${byIsbn ? `<form data-form="isbn" novalidate>${field('ISBN-10 or ISBN-13', 'isbn', { required: true, attrs: 'inputmode="text" autocomplete="off" maxlength="20"', hint: 'The number above or below the barcode on the back cover.' })}<button class="primary" type="submit">Find textbook</button></form>`
        : `<form data-form="booktitle" novalidate>${field('Full title', 'title', { required: true, attrs: 'maxlength="300"' })}<div class="grid2">${field('Author', 'author', { optional: true })}${field('Publisher', 'publisher', { optional: true })}${field('Edition', 'edition', { optional: true, attrs: 'placeholder="2nd edition"' })}${field('Year', 'year', { optional: true, attrs: 'inputmode="numeric" maxlength="4"' })}</div><div class="row"><button class="primary" type="submit">Search</button><button type="button" data-act="book-manual">Add without searching</button></div></form>`}
      <div id="results" aria-live="polite"></div>`);
    dlg.dataset.subject = subjectId || '';
  }
  function bookForm(b, isNew) {
    const d = store.doc;
    dialog(isNew ? 'Is this your textbook?' : 'Edit textbook', `<form data-form="book" data-id="${b.id || ''}" novalidate>
      ${isNew && b.source !== 'you' ? `<div class="confirm">${b.cover ? `<img src="${esc(b.cover)}" alt="">` : ''}<p>Check these details against your own copy, especially the edition, and correct anything that differs.</p></div>` : ''}
      ${field('Title', 'title', { value: b.title, required: true, attrs: 'maxlength="300"' })}
      <div class="grid2">${field('Subject', 'subjectId', { value: b.subjectId, required: true, options: [['', 'Choose a subject'], ...d.subjects.map(s => [s.id, s.name])] })}${field('Author', 'author', { value: b.author, optional: true })}${field('Publisher', 'publisher', { value: b.publisher, optional: true })}${field('Edition', 'edition', { value: b.edition, optional: true })}${field('Year', 'year', { value: b.year, optional: true, attrs: 'maxlength="20"' })}${field('ISBN', 'isbn', { value: b.isbn, optional: true })}</div>
      ${isNew && b.toc && b.toc.length ? `<p class="note">The ${esc(b.source)} record for this ISBN lists ${C.plural(b.toc.length, 'chapter')}. You can check them in the next step.</p>` : ''}
      <div class="row"><button class="primary" type="submit">${isNew ? 'Yes, add it' : 'Save details'}</button>${isNew ? '<button type="button" data-act="book-tab" data-id="isbn">No, search again</button>' : ''}</div></form>`);
    dlg._book = b;
  }
  const getJson = async url => { const r = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined }); if (!r.ok) throw new Error(r.status); return r.json(); };
  const yearOf = s => (String(s || '').match(/\b(1[5-9]|20)\d\d\b/) || [''])[0];
  function fromGoogle(v) {
    const i = v.volumeInfo || {}, n = (i.industryIdentifiers || []).find(x => x.type === 'ISBN_13') || (i.industryIdentifiers || []).find(x => x.type === 'ISBN_10');
    return { title: [i.title, i.subtitle].filter(Boolean).join(': '), author: (i.authors || []).join(', '), publisher: i.publisher || '', edition: '', year: yearOf(i.publishedDate), isbn: n ? C.parseIsbn(n.identifier) || '' : '', cover: ((i.imageLinks || {}).thumbnail || '').replace(/^http:/, 'https:'), source: 'Google Books', toc: [] };
  }
  /* Looks an ISBN up in Open Library, then Google Books. Returns null if neither knows it. */
  async function lookupIsbn(isbn) {
    const ol = 'https://openlibrary.org/api/books?format=json&bibkeys=ISBN:' + isbn, key = 'ISBN:' + isbn;
    const [a, b, g] = await Promise.allSettled([getJson(ol + '&jscmd=details'), getJson(ol + '&jscmd=data'), getJson('https://www.googleapis.com/books/v1/volumes?q=isbn:' + isbn)]);
    if (a.status === 'rejected' && b.status === 'rejected' && g.status === 'rejected') throw new Error("The book databases can't be reached right now. Check your connection, or add the textbook by hand.");
    const det = a.value && a.value[key] && a.value[key].details, dat = b.value && b.value[key];
    const goo = g.value && g.value.items && g.value.items[0] && fromGoogle(g.value.items[0]);
    if (!det && !dat) return goo ? { ...goo, isbn } : null;
    const x = det || {}, y = dat || {}, names = l => (l || []).map(p => (typeof p === 'string' ? p : p.name)).filter(Boolean).join(', ');
    const toc = x.table_of_contents || y.table_of_contents || [], lo = Math.min(...toc.map(t => +t.level || 0));
    const cover = (x.covers || []).find(c => c > 0);
    return {
      title: [x.title || y.title, x.subtitle || y.subtitle].filter(Boolean).join(': '), author: names(y.authors) || names(x.authors) || (goo ? goo.author : ''), publisher: names(x.publishers) || names(y.publishers) || (goo ? goo.publisher : ''),
      edition: x.edition_name || '', year: yearOf(x.publish_date || y.publish_date), isbn, source: 'Open Library', cover: cover ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : goo ? goo.cover : '',
      toc: C.parseToc(toc.map(t => `${'  '.repeat((+t.level || 0) - lo)}${t.label ? t.label + ' ' : ''}${t.title || ''}${/^\d+$/.test(t.pagenum || '') ? '\t' + t.pagenum : ''}`).join('\n'), true)
    };
  }
  async function searchTitle(f) {
    const g = [`intitle:${f.title}`, f.author && `inauthor:${f.author}`, f.publisher && `inpublisher:${f.publisher}`].filter(Boolean).map(encodeURIComponent).join('+');
    const o = new URLSearchParams({ title: f.title, limit: '8', fields: 'title,author_name,publisher,first_publish_year,cover_i' });
    if (f.author) o.set('author', f.author);
    if (f.publisher) o.set('publisher', f.publisher);
    const [a, b] = await Promise.allSettled([getJson('https://www.googleapis.com/books/v1/volumes?printType=books&maxResults=10&q=' + g), getJson('https://openlibrary.org/search.json?' + o)]);
    if (a.status === 'rejected' && b.status === 'rejected') throw new Error("The book databases can't be reached right now. Check your connection, or add the textbook without searching.");
    const list = ((a.value && a.value.items) || []).map(fromGoogle);
    // Open Library search results describe a work, not one edition, so edition details are left for the student.
    for (const x of (b.value && b.value.docs) || []) list.push({ title: x.title, author: (x.author_name || []).slice(0, 3).join(', '), publisher: '', edition: '', year: '', isbn: '', cover: x.cover_i ? `https://covers.openlibrary.org/b/id/${x.cover_i}-M.jpg` : '', source: 'Open Library', toc: [], any: x.first_publish_year });
    const seen = new Set();
    return list.filter(x => { const k = (x.title + x.author + x.year).toLowerCase(); return x.title && !seen.has(k) && seen.add(k); }).slice(0, 12);
  }

  /* ---------- reading contents from files ---------- */
  async function readPdf(file) {
    const lib = await import(PDFJS + 'pdf.min.mjs').catch(() => { throw new Error("The PDF reader couldn't load. Check your connection, or paste the contents instead."); });
    lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise.catch(e => { throw new Error(e && e.name === 'PasswordException' ? 'This PDF is locked with a password.' : "This file couldn't be read as a PDF."); });
    const lines = async n => {
      const t = await (await pdf.getPage(n)).getTextContent(), rows = [];
      for (const i of t.items) {
        if (!i.str) continue;
        const y = i.transform[5], last = rows[rows.length - 1];
        if (last && Math.abs(last.y - y) < 3) { last.s += (i.transform[4] - last.x > 12 && !/\s$/.test(last.s) ? '   ' : '') + i.str; last.x = i.transform[4] + i.width; } else rows.push({ y, x: i.transform[4] + i.width, s: i.str });
      }
      return rows.map(r => r.s.trim()).filter(Boolean);
    };
    const out = { how: '', text: '', chapters: [], pages: pdf.numPages };
    let tree = await pdf.getOutline() || [];
    while (tree.length && tree.length <= 2 && tree.some(x => x.items.length > 2)) tree = tree.flatMap(x => x.items);
    if (tree.length >= 3) {
      const rows = [];
      for (const x of tree.slice(0, 150)) {
        let page = '';
        try { const t = typeof x.dest === 'string' ? await pdf.getDestination(x.dest) : x.dest; if (t) page = '\t' + (await pdf.getPageIndex(t[0]) + 1); } catch { /* no page for this entry */ }
        rows.push(x.title.trim() + page, ...x.items.map(k => '  - ' + k.title.trim()));
      }
      out.text = rows.join('\n');
      out.chapters = C.parseToc(out.text);
      out.how = "the PDF's bookmarks";
    }
    if (out.chapters.length < 2) {
      const pages = [];
      for (let i = 1; i <= Math.min(30, pdf.numPages); i++) pages.push(await lines(i));
      const at = pages.findIndex(p => p.slice(0, 8).some(l => /^(table of )?contents$/i.test(l)));
      if (at >= 0) {
        const take = [...pages[at]];
        for (let i = at + 1; i < Math.min(pages.length, at + 8) && pages[i].filter(l => /\d{1,4}$/.test(l)).length >= pages[i].length * 0.4 && pages[i].length > 3; i++) take.push(...pages[i]);
        out.text = take.join('\n');
        out.chapters = C.parseToc(out.text);
        out.how = "the PDF's contents page";
      } else out.text = pages.flat().join('\n').slice(0, 60000);
    }
    if (store.ai) { // The opening page of each chapter often states its objectives.
      for (const c of out.chapters.slice(0, 40)) if (out.how === "the PDF's bookmarks" && c.page) out.text += `\n\n[Opening page of ${c.title}]\n` + (await lines(c.page)).join('\n').slice(0, 1600);
    }
    if (!out.text.trim()) throw new Error('This PDF holds pictures of pages, not text. ' + (store.ai ? 'Upload a photo of the contents page instead.' : 'Type the contents instead.'));
    return out;
  }
  const tocText = list => list.map(c => `Chapter ${c.num}: ${c.title}` + c.topics.map(t => `\n  - ${t}`).join('')).join('\n');
  let pending = null; // { bookId, chapters, how }
  function reviewToc(bookId, chapters, how, note) {
    pending = { bookId, chapters, how };
    dialog('Check the chapter list', `<form data-form="toc" data-id="${bookId}" novalidate>
      <p>${esc(note || 'Compare this with the contents page of your own copy and correct anything that differs.')}</p>
      ${field('Chapters and topics', 'text', { value: tocText(chapters), area: 16, required: true, hint: 'One chapter per line. Put topics under their chapter, each starting with a dash.' })}
      <div class="row"><button class="primary" type="submit">Confirm chapters</button></div></form>`, true);
  }
  async function handleToc(bookId, kind, file) {
    const b = C.bookOf(store.doc, bookId);
    const step = t => dialog('Reading the contents', `<p class="working">${esc(t)}</p>`);
    try {
      if (kind === 'photo') {
        step('AI is reading your photo. This can take up to a minute.');
        const bmp = await createImageBitmap(file).catch(() => { throw new Error("This photo couldn't be opened. Use a JPG or PNG."); });
        const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)), cv = document.createElement('canvas');
        cv.width = bmp.width * k; cv.height = bmp.height * k;
        cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
        const r = await api('POST', 'ai/chapters', { title: b.title, image: cv.toDataURL('image/jpeg', 0.85) });
        if (!r.chapters.length) throw new Error("No chapter list was found in this photo. Try a sharper photo of the contents page.");
        return reviewToc(bookId, r.chapters, 'your photo of the contents page, read by AI');
      }
      const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
      if (file.size > 150e6) throw new Error('This file is larger than 150 MB. Use a smaller PDF, or only its contents pages.');
      step(isPdf ? 'Opening the PDF on this device.' : 'Reading the file.');
      let x = isPdf ? await readPdf(file) : await file.text().then(t => ({ text: t, chapters: C.parseToc(t), how: 'your text file' })), note = '';
      if (store.ai) {
        step('AI is picking out chapters, topics and objectives. This can take up to a minute.');
        try {
          const r = await api('POST', 'ai/chapters', { title: b.title, text: x.text });
          if (r.chapters.length) {
            x = { ...x, chapters: r.chapters, how: (x.how || 'the text of the PDF') + ', organised by AI' };
            if (r.dropped) note = `${C.plural(r.dropped, 'suggested chapter')} left out because ${r.dropped === 1 ? "its title isn't" : "their titles aren't"} in your file. Compare the list with your own copy.`;
          }
        } catch (e) { if (!x.chapters.length) throw e; note = `${e.message} This list was read without AI, so check it closely.`; }
      }
      if (!x.chapters.length) throw new Error("No contents page was found in this file. Type or paste the contents instead.");
      reviewToc(bookId, x.chapters, x.how, note);
    } catch (e) {
      dialog("The contents couldn't be read", `<p>${esc(e.message)}</p>${tocOptions(bookId)}`);
    }
  }
  function pickFile(accept, then) {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.className = 'file-pick'; i.hidden = true;
    i.onchange = () => { if (i.files[0]) then(i.files[0]); i.remove(); };
    document.body.append(i);
    i.click();
  }

  /* ---------- other forms ---------- */
  function subjectRow(i) {
    return `<div class="s-row"><div class="field"><label>Subject<input name="sname" maxlength="80" placeholder="${['Mathematics', 'Biology', 'English'][i] || ''}"></label></div><div class="field"><label>Difficulty<select name="sdiff">${DIFF.map(x => `<option value="${x[0]}"${x[0] === 2 ? ' selected' : ''}>${x[1]}</option>`).join('')}</select></label></div><div class="field"><label>Target grade<input name="starget" maxlength="20"></label></div><div class="field"><label>Exam date<input type="date" name="sexam" min="${now().date}"></label></div></div>`;
  }
  function subjectForm(s) {
    const isNew = !s, used = store.doc.subjects.map(x => x.color);
    s = s || { name: '', difficulty: 2, performance: 'ontrack', current: '', target: '', color: C.COLORS.find(c => !used.includes(c)) || C.COLORS[used.length % 8] };
    dialog(isNew ? 'Add a subject' : 'Edit subject', `<form data-form="subject" data-id="${s.id || ''}" novalidate>${field('Subject', 'name', { value: s.name, required: true, attrs: 'maxlength="80"' })}
      <div class="grid2">${field('How hard it feels', 'difficulty', { value: s.difficulty, options: DIFF })}${field('How you are doing', 'performance', { value: s.performance, options: PERF })}${field('Current grade', 'current', { value: s.current, optional: true, attrs: 'maxlength="20"' })}${field('Target grade', 'target', { value: s.target, optional: true, attrs: 'maxlength="20"' })}</div>
      <fieldset class="colors"><legend>Colour</legend>${C.COLORS.map((c, i) => `<label style="--c:${c}"><input type="radio" name="color" value="${c}"${c === s.color ? ' checked' : ''}><span>${['Blue', 'Orange', 'Aqua', 'Yellow', 'Pink', 'Green', 'Violet', 'Red'][i]}</span></label>`).join('')}</fieldset>
      <p class="hint">Hard subjects, and ones you are behind in, get more study time.</p><div class="row"><button class="primary" type="submit">${isNew ? 'Add subject' : 'Save subject'}</button></div></form>`);
  }
  function examForm(e) {
    const d = store.doc, isNew = !e;
    e = e || { subjectId: d.subjects[0].id, name: '', date: '', time: '', syllabus: '', chapterIds: null };
    dialog(isNew ? 'Add an exam' : 'Edit exam', `<form data-form="exam" data-id="${e.id || ''}" novalidate><div class="grid2">
      ${field('Subject', 'subjectId', { value: e.subjectId, options: d.subjects.map(s => [s.id, s.name]), attrs: 'data-change="exam-subject"' })}${field('Exam name', 'name', { value: e.name, optional: true, attrs: 'placeholder="Paper 1" maxlength="120"' })}
      ${field('Date', 'date', { type: 'date', value: e.date, required: true })}${field('Start time', 'time', { type: 'time', value: e.time, optional: true })}</div>
      <div id="scope">${scope(e.subjectId, e.chapterIds)}</div>
      ${field('Syllabus notes', 'syllabus', { value: e.syllabus, area: 3, optional: true, hint: store.ai ? 'Paste the topics this exam covers. AI uses them to judge which chapters matter most.' : 'For your own reference.' })}
      <div class="row"><button class="primary" type="submit">${isNew ? 'Add exam' : 'Save exam'}</button></div></form>`);
  }
  function scope(subjectId, ids) {
    const books = store.doc.books.filter(b => b.subjectId === subjectId && b.chapters.length);
    if (!books.length) return '<p class="hint">After you add a textbook for this subject you can choose which chapters the exam covers. Until then it covers all of them.</p>';
    return `<fieldset class="scope"><legend>Chapters in this exam</legend><label class="check"><input type="checkbox" name="all" data-change="exam-all"${ids ? '' : ' checked'}><span>All chapters</span></label><div class="scope-list"${ids ? '' : ' hidden'}>${books.map(b => `<b>${esc(b.title)}</b>${b.chapters.map(c => `<label class="check"><input type="checkbox" name="ch" value="${c.id}"${!ids || ids.includes(c.id) ? ' checked' : ''}><span>${esc(C.chapterName(c))}</span></label>`).join('')}`).join('')}</div></fieldset>`;
  }
  function chapterForm(b, c) {
    const isNew = !c;
    c = c || { num: String(b.chapters.length + 1), title: '', topics: [], objectives: [], page: null };
    dialog(isNew ? 'Add a chapter' : 'Edit chapter', `<form data-form="chapter" data-id="${c.id || ''}" data-book="${b.id}" novalidate><div class="grid-ch">${field('Number', 'num', { value: c.num, required: true, attrs: 'maxlength="8"' })}${field('Title', 'title', { value: c.title, required: true, attrs: 'maxlength="200"' })}${field('First page', 'page', { type: 'number', value: c.page, optional: true, attrs: 'min="1" max="9999"' })}</div>
      ${field('Topics', 'topics', { value: c.topics.join('\n'), area: 5, optional: true, hint: 'One per line.' })}${field('Learning objectives', 'objectives', { value: c.objectives.join('\n'), area: 4, optional: true, hint: 'One per line, as your book or teacher gives them.' })}
      <div class="row"><button class="primary" type="submit">${isNew ? 'Add chapter' : 'Save chapter'}</button>${isNew ? '' : `<button type="button" class="danger" data-act="ch-del" data-id="${c.id}">Remove chapter</button>`}</div></form>`);
  }
  // Asks in the app's own dialog before anything is removed.
  function ask(title, text, yes, act, id) { dialog(title, `<p>${esc(text)}</p><div class="row"><button type="button" class="danger solid" data-act="${act}" data-id="${esc(id || '')}" data-sure="1">${esc(yes)}</button><button type="button" data-act="close">Keep it</button></div>`); }

  const val = (f, n) => (f.elements[n] ? f.elements[n].value.trim() : '');
  const busy = (btn, text) => { if (btn) { btn.disabled = true; btn.dataset.text = btn.textContent; btn.textContent = text; } };
  const idle = btn => { if (btn && btn.dataset.text) { btn.disabled = false; btn.textContent = btn.dataset.text; } };
  const chaptersChanged = () => commit({ plan: true });

  const forms = {
    async login(f) { const r = await auth.login({ email: val(f, 'email').toLowerCase(), password: f.elements.password.value }); signedIn(r); },
    async register(f) {
      if (f.elements.password.value.length < 8) return fail(f, 'Use a password of at least 8 characters.', 'password');
      signedIn(await auth.register({ name: val(f, 'name'), email: val(f, 'email').toLowerCase(), password: f.elements.password.value }));
      location.hash = '#dashboard';
    },
    onboarding(f) {
      const d = store.doc, subs = [], exams = [];
      $$('.s-row', f).forEach(r => {
        const g = n => $(`[name=${n}]`, r).value.trim();
        if (!g('sname')) return;
        const id = C.uid();
        subs.push({ id, name: g('sname'), difficulty: +g('sdiff'), performance: 'ontrack', current: '', target: g('starget'), color: C.COLORS[subs.length % 8] });
        if (C.isDate(g('sexam'))) exams.push({ id: C.uid(), subjectId: id, name: '', date: g('sexam'), time: '', syllabus: '', chapterIds: null });
      });
      if (!subs.length) return fail(f, 'Add at least one subject.');
      if (new Set(subs.map(s => s.name.toLowerCase())).size < subs.length) return fail(f, 'Two subjects have the same name.');
      if (!readTimes(f, d.settings)) return;
      saveProfile(f);
      d.profile.onboarded = true;
      d.subjects = subs; d.exams = exams;
      commit();
      go('dashboard');
      toast('Profile saved. Next, add your textbooks.');
    },
    profile(f) { saveProfile(f); finish('Profile saved.'); },
    times(f) { if (readTimes(f, store.doc.settings)) { commit({ plan: true }); finish('Study times saved.'); } },
    dayoff(f) { const s = store.doc.settings; s.daysOff = [...new Set([...s.daysOff, val(f, 'date')])].sort(); commit({ plan: true }); finish('Day off added.'); },
    reminders(f) {
      const R = store.doc.settings.reminders, c = val(f, 'custom');
      R.before = [...new Set($$('[name=before]:checked', f).map(x => +x.value).concat(c ? [Math.round(+c)] : []))].sort((a, b) => b - a);
      for (const k of ['start', 'after', 'missed', 'daily', 'exams', 'chapters']) R[k] = f.elements[k].checked;
      R.dailyAt = val(f, 'dailyAt');
      finish('Reminders saved.');
    },
    async plan(f, btn) {
      const S = store.doc.settings, from = val(f, 'from'), n = val(f, 'until');
      for (const k of ['practice', 'revision', 'autoAdjust']) S[k] = f.elements[k].checked;
      commit();
      await makeDraft({ from, until: n ? C.addDays(from, +n - 1) : undefined }, btn);
    },
    subject(f) {
      const d = store.doc, id = f.dataset.id, name = val(f, 'name');
      if (d.subjects.some(s => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) return fail(f, 'You already have a subject with this name.', 'name');
      const v = { name, difficulty: +val(f, 'difficulty'), performance: val(f, 'performance'), current: val(f, 'current'), target: val(f, 'target'), color: f.elements.color.value };
      if (id) Object.assign(C.subjectOf(d, id), v); else d.subjects.push({ id: C.uid(), ...v });
      commit({ plan: true });
      finish(id ? 'Subject saved.' : `${name} added.`);
    },
    exam(f) {
      const d = store.doc, id = f.dataset.id, date = val(f, 'date');
      if (!id && date < now().date) return fail(f, 'Choose a date from today onwards.', 'date');
      const all = !f.elements.all || f.elements.all.checked, ids = $$('[name=ch]:checked', f).map(x => x.value);
      if (!all && !ids.length) return fail(f, 'Choose at least one chapter, or tick All chapters.');
      const v = { subjectId: val(f, 'subjectId'), name: val(f, 'name'), date, time: val(f, 'time'), syllabus: val(f, 'syllabus'), chapterIds: all ? null : ids };
      if (id) Object.assign(d.exams.find(e => e.id === id), v); else d.exams.push({ id: C.uid(), ...v });
      commit({ plan: true });
      finish(id ? 'Exam saved.' : 'Exam added.');
    },
    async isbn(f, btn) {
      const isbn = C.parseIsbn(val(f, 'isbn'));
      if (!isbn) return fail(f, "That isn't a valid ISBN. Check each digit: there should be 10 or 13.", 'isbn');
      const subjectId = dlg.dataset.subject;
      if (store.doc.books.some(b => b.isbn === isbn)) return fail(f, 'This textbook is already in your list.', 'isbn');
      busy(btn, 'Searching');
      const b = await lookupIsbn(isbn);
      if (!dlg.open) return;
      if (b) return bookForm({ ...b, subjectId }, true);
      idle(btn);
      $('#results').innerHTML = `<div class="warn"><p>No book database has a record for ${esc(isbn)}. Some school textbooks aren't listed.</p><button type="button" data-act="book-manual" data-id="${isbn}">Add the details yourself</button></div>`;
    },
    async booktitle(f, btn) {
      busy(btn, 'Searching');
      const q = Object.fromEntries(['title', 'author', 'publisher', 'edition', 'year'].map(k => [k, val(f, k)]));
      found = await searchTitle(q);
      idle(btn);
      if (!dlg.open) return;
      $('#results').innerHTML = (found.length ? `<h3>Choose your textbook</h3><ul class="found">${found.map((b, i) => `<li>${b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy">` : '<span class="nocover"></span>'}<div><b>${esc(b.title)}</b><small>${esc([b.author, b.publisher, b.year].filter(Boolean).join(', '))}${b.any ? `<br>First published ${esc(b.any)}. Several editions may exist.` : ''}${b.isbn ? `<br>ISBN ${b.isbn}` : ''}</small></div><button type="button" data-act="book-pick" data-id="${i}">Choose</button></li>`).join('')}</ul>` : '<p>Nothing matched. Check the spelling or search with the title only.</p>') + '<p><button type="button" data-act="book-manual">None of these, use what I typed</button></p>';
    },
    book(f) {
      const d = store.doc, id = f.dataset.id, raw = val(f, 'isbn'), isbn = raw ? C.parseIsbn(raw) : '';
      if (raw && !isbn) return fail(f, "That isn't a valid ISBN. Correct it or leave it empty.", 'isbn');
      const v = { title: val(f, 'title'), subjectId: val(f, 'subjectId'), author: val(f, 'author'), publisher: val(f, 'publisher'), edition: val(f, 'edition'), year: val(f, 'year'), isbn };
      if (id) {
        const b = C.bookOf(d, id);
        if (b.subjectId !== v.subjectId) d.sessions.forEach(s => { if (s.bookId === id) s.subjectId = v.subjectId; });
        Object.assign(b, v);
        commit({ plan: true });
        return finish('Textbook saved.');
      }
      const src = dlg._book || {}, same = src.isbn === isbn && src.toc && src.toc.length;
      const b = { id: C.uid(), ...v, cover: src.cover || '', source: src.source || 'you', chapters: same ? src.toc.map(c => ({ id: C.uid(), ...c, done: false, revise: false })) : [], chaptersFrom: same ? `the ${src.source} record for this ISBN` : '', confirmed: false };
      d.books.push(b);
      store.doc = C.clean(d);
      commit();
      closeDialog();
      go('book/' + b.id);
      toast(`${b.title} added. ${same ? 'Check its chapters next.' : 'Add its chapters next.'}`);
    },
    toc(f) {
      const b = C.bookOf(store.doc, f.dataset.id), list = C.parseToc(f.elements.text.value, true);
      if (!list.length) return fail(f, 'Write at least one chapter title.', 'text');
      const key = s => s.toLowerCase().replace(/\W+/g, ''), old = new Map(b.chapters.map(c => [key(c.title), c])), read = new Map(((pending && pending.chapters) || []).map(c => [key(c.title), c]));
      b.chapters = list.map(c => { const o = old.get(key(c.title)), r = read.get(key(c.title)) || {}; return { id: C.uid(), done: false, doneAt: null, revise: false, minutes: null, weight: null, focus: '', ...(o || {}), num: c.num, title: c.title, topics: c.topics, page: r.page || (o && o.page) || null, objectives: r.objectives && r.objectives.length ? r.objectives : (o && o.objectives) || [] }; });
      b.chaptersFrom = (pending && pending.how) || 'you';
      b.confirmed = true;
      // Sessions for chapters that are no longer in the list can't be studied.
      const ids = new Set(b.chapters.map(c => c.id));
      store.doc.sessions = store.doc.sessions.filter(s => s.bookId !== b.id || ids.has(s.chapterId) || s.status === 'done');
      pending = null;
      store.doc = C.clean(store.doc);
      chaptersChanged();
      finish(`${C.plural(list.length, 'chapter')} confirmed.`);
    },
    chapter(f) {
      const b = C.bookOf(store.doc, f.dataset.book), id = f.dataset.id, lines = n => val(f, n).split('\n').map(x => x.trim()).filter(Boolean);
      const v = { num: val(f, 'num'), title: val(f, 'title'), page: +val(f, 'page') || null, topics: lines('topics'), objectives: lines('objectives') };
      if (id) Object.assign(b.chapters.find(c => c.id === id), v, { minutes: null });
      else { b.chapters.push({ id: C.uid(), ...v, done: false, revise: false, minutes: null, weight: null, focus: '' }); if (b.chapters.length === 1) { b.confirmed = true; b.chaptersFrom = 'you'; } }
      chaptersChanged();
      finish(id ? 'Chapter saved.' : 'Chapter added.');
    },
    session(f) {
      const d = store.doc, id = f.dataset.id, old = d.sessions.find(s => s.id === id), chapterId = val(f, 'chapterId'), b = d.books.find(x => x.chapters.some(c => c.id === chapterId)), c = C.chapterOf(d, chapterId);
      const v = { date: val(f, 'date'), start: val(f, 'start'), end: val(f, 'end'), topic: val(f, 'topic'), type: val(f, 'type'), priority: val(f, 'priority'), notes: val(f, 'notes'), chapterId, bookId: b.id, subjectId: b.subjectId };
      if (v.end <= v.start) return fail(f, 'The end time must be later than the start time.', 'end');
      const hit = C.clash(d, { ...v, id });
      if (hit) return fail(f, `This overlaps with ${C.subjectOf(d, hit.subjectId).name} at ${fmtTime(hit.start)} – ${fmtTime(hit.end)}. Choose another time.`, 'start');
      const changed = !old || old.chapterId !== chapterId || old.type !== v.type;
      const base = old || { id: C.uid(), status: 'planned', doneAt: null, examId: '' };
      Object.assign(base, v, { auto: false, moved: false }, changed ? { chapterIds: [chapterId], steps: [`Open ${b.title} at ${C.chapterName(c)}${v.topic ? ` and work on: ${v.topic}` : ''}.`, 'Work through the examples on paper, then try the exercises.', 'Finish with a short summary from memory.'] } : {});
      if (!old) d.sessions.push(base);
      d.sessions.sort(C.bySlot);
      cal.date = v.date;
      finish(old ? 'Session saved.' : 'Session added.');
    },
    async password(f) {
      if (f.elements.password.value.length < 8) return fail(f, 'Use a password of at least 8 characters.', 'password');
      await api('POST', 'password', { current: f.elements.current.value, password: f.elements.password.value });
      closeDialog(); toast('Password changed. Other devices were signed out.');
    },
    async deleteaccount(f) {
      if (store.server) await api('POST', 'delete-account', { password: f.elements.password.value });
      else {
        const all = local.get('sg-accounts'), a = all[store.email];
        if (a.hash !== await hashLocal(f.elements.password.value, a.salt)) return fail(f, "That password isn't right.", 'password');
        delete all[store.email]; local.set('sg-accounts', all); local.set('sg-session', null);
      }
      dirty = false; store.doc = null;
      showAuth('register', 'Your account and its data were deleted.');
    }
  };
  function saveProfile(f) { for (const k of ['name', 'country', 'level', 'curriculum', 'school', 'goals']) store.doc.profile[k] = val(f, k); }

  /* ---------- actions ---------- */
  function complete(id, revise) {
    const d = store.doc, c = C.completeSession(d, id, now(), revise);
    if (revise) commit({ plan: true });
    finish(c ? `${C.chapterName(c)} completed.` : 'Session completed.', { act: 'undone', id, label: 'Undo' });
  }
  function drop(title, text, yes, act, id, sure, then) { if (!sure) return ask(title, text, yes, act, id); then(); }
  const acts = {
    auth: id => showAuth(id),
    menu: (id, el) => { const on = $('.side').classList.toggle('open'); el.setAttribute('aria-expanded', on); },
    close: closeDialog,
    'close-go': closeDialog,
    'row-add': () => { $('#rows').insertAdjacentHTML('beforeend', subjectRow(9)); $('#rows .s-row:last-child input').focus(); },

    'cal-view': id => { cal.view = id; render(); },
    'cal-day': id => { cal.view = 'day'; cal.date = id; render(); },
    'cal-today': () => { cal.date = now().date; render(); },
    'cal-move': id => {
      if (cal.view === 'month') { const f = cal.date.slice(0, 8) + '01'; cal.date = (+id > 0 ? C.addDays(f, 32) : C.addDays(f, -1)).slice(0, 8) + '01'; } else cal.date = C.addDays(cal.date, +id * (cal.view === 'week' ? 7 : 1));
      render();
    },
    'cal-filter': id => { if (!cal.hide.delete(id)) cal.hide.add(id); render(); },

    session: showSession,
    'session-add': () => sessionForm(null),
    'session-edit': id => sessionForm(store.doc.sessions.find(s => s.id === id)),
    'session-del': id => {
      const d = store.doc, i = d.sessions.findIndex(s => s.id === id), s = d.sessions[i];
      d.sessions.splice(i, 1); undo = s;
      finish('Session deleted.', { act: 'session-back', id, label: 'Undo' });
    },
    'session-back': () => { if (undo) { store.doc.sessions.push(undo); store.doc.sessions.sort(C.bySlot); undo = null; finish('Session restored.'); } },
    'session-next': id => {
      const d = store.doc, s = d.sessions.find(x => x.id === id), t = C.nextFree(d, s, now());
      if (!t) return toast('There is no free study time in the next 60 days. Add study times in Settings.');
      Object.assign(s, t, { auto: false, moved: false });
      d.sessions.sort(C.bySlot);
      cal.date = t.date;
      finish(`Moved to ${relDay(t.date).toLowerCase()} at ${fmtTime(t.start)}.`);
    },
    done: id => complete(id, dlg.open && $('#needRev') && $('#needRev').checked),
    undone: id => {
      const d = store.doc, s = d.sessions.find(x => x.id === id), c = s && C.chapterOf(d, s.chapterId);
      if (!s) return;
      s.status = 'planned'; s.doneAt = null;
      if (s.type === 'study' && c && c.done) { c.done = false; c.doneAt = null; }
      finish('Marked as not complete.');
    },

    'plan-update': () => { updatePlan(); render(); },
    'draft-save': () => {
      const d = store.doc;
      for (const b of d.books) for (const c of b.chapters) if (draft.est[c.id]) { const e = draft.est[c.id]; c.minutes = e.minutes; c.weight = e.weight; c.focus = e.focus; }
      C.applyPlan(d, draft.result, now(), draft);
      cal.date = (draft.result.sessions[0] || {}).date || now().date; cal.view = 'week';
      draft = null;
      commit();
      go('calendar');
      toast('Plan saved to your calendar.');
    },
    'draft-again': (id, el) => makeDraft(draft.opt, el).catch(e => toast(e.message)),
    'draft-drop': () => { draft = null; render(); },

    'book-add': id => bookDialog(id),
    'book-tab': id => bookDialog(dlg.dataset.subject, id),
    'book-pick': id => bookForm({ ...found[+id], subjectId: dlg.dataset.subject }, true),
    'book-manual': id => {
      const f = $('form[data-form=booktitle]', dlg), g = n => (f ? val(f, n) : '');
      bookForm({ title: g('title'), author: g('author'), publisher: g('publisher'), edition: g('edition'), year: g('year'), isbn: id || '', subjectId: dlg.dataset.subject, source: 'you' }, true);
    },
    'book-edit': id => bookForm(C.bookOf(store.doc, id), false),
    'book-del': (id, el) => drop('Remove this textbook?', `${C.bookOf(store.doc, id).title}, its chapters and its study sessions will be removed. This can't be undone.`, 'Remove textbook', 'book-del', id, el.dataset.sure, () => {
      const d = store.doc, gone = new Set(C.bookOf(d, id).chapters.map(c => c.id));
      d.books = d.books.filter(b => b.id !== id);
      d.sessions = d.sessions.filter(s => s.bookId !== id);
      d.exams.forEach(e => { if (e.chapterIds) { e.chapterIds = e.chapterIds.filter(c => !gone.has(c)); if (!e.chapterIds.length) e.chapterIds = null; } });
      chaptersChanged(); closeDialog(); go('books'); toast('Textbook removed.');
    }),

    toc: id => dialog('Replace the chapter list', `<p>Chapters with the same title keep their progress.</p>${tocOptions(id)}`),
    'toc-type': id => { const b = C.bookOf(store.doc, id); reviewToc(id, b.chapters, 'you', 'Type or paste the contents from your own copy of the book.'); },
    'toc-edit': id => { const b = C.bookOf(store.doc, id); reviewToc(id, b.chapters, b.chaptersFrom + ', corrected by you'); },
    'toc-confirm': id => { C.bookOf(store.doc, id).confirmed = true; chaptersChanged(); finish('Chapters confirmed.'); },
    'toc-file': id => pickFile('.pdf,.txt,.md,application/pdf,text/plain', f => handleToc(id, 'file', f)),
    'toc-photo': id => pickFile('image/*', f => handleToc(id, 'photo', f)),
    'ch-done': (id, el) => { const n = C.setChapterDone(store.doc, id, el.checked, now()); if (!el.checked && store.doc.plan) store.doc.plan.stale = true; finish(el.checked ? `Chapter completed.${n ? ` ${C.plural(n, 'upcoming session')} removed from your calendar.` : ''}` : ''); },
    'ch-revise': id => { const c = C.chapterOf(store.doc, id); c.revise = !c.revise; chaptersChanged(); finish(); },
    'ch-edit': id => chapterForm(store.doc.books.find(b => b.chapters.some(c => c.id === id)), C.chapterOf(store.doc, id)),
    'ch-add': id => chapterForm(C.bookOf(store.doc, id)),
    'ch-del': (id, el) => drop('Remove this chapter?', `${C.chapterName(C.chapterOf(store.doc, id))} and its study sessions will be removed.`, 'Remove chapter', 'ch-del', id, el.dataset.sure, () => {
      const d = store.doc;
      d.books.forEach(b => { b.chapters = b.chapters.filter(c => c.id !== id); });
      d.sessions = d.sessions.filter(s => s.chapterId !== id);
      chaptersChanged(); finish('Chapter removed.');
    }),

    'subject-add': () => subjectForm(null),
    'subject-edit': id => subjectForm(C.subjectOf(store.doc, id)),
    'subject-del': (id, el) => drop('Remove this subject?', `${C.subjectOf(store.doc, id).name}, its textbooks, exams and study sessions will be removed. This can't be undone.`, 'Remove subject', 'subject-del', id, el.dataset.sure, () => {
      const d = store.doc;
      d.subjects = d.subjects.filter(s => s.id !== id);
      for (const k of ['books', 'exams', 'sessions']) d[k] = d[k].filter(x => x.subjectId !== id);
      commit({ plan: true }); finish('Subject removed.');
    }),
    'exam-add': () => examForm(null),
    'exam-edit': id => examForm(store.doc.exams.find(e => e.id === id)),
    'exam-del': (id, el) => drop('Remove this exam?', 'The plan will stop preparing for it the next time it updates.', 'Remove exam', 'exam-del', id, el.dataset.sure, () => { store.doc.exams = store.doc.exams.filter(e => e.id !== id); commit({ plan: true }); finish('Exam removed.'); }),

    range: id => { range = id; render(); },
    'off-del': id => { const s = store.doc.settings; s.daysOff = s.daysOff.filter(x => x !== id); commit({ plan: true }); finish(); },
    notices: () => {
      const l = store.doc.notices;
      dialog('Reminders', l.length ? `<ul class="notes">${l.slice(0, 40).map(n => `<li class="${n.read ? '' : 'new'}"><time>${esc(new Date(n.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</time><b>${esc(n.title)}</b><p>${esc(n.body)}</p>${n.sessionId && store.doc.sessions.some(s => s.id === n.sessionId) ? `<button type="button" data-act="session" data-id="${n.sessionId}">Open session</button>` : ''}</li>`).join('')}</ul>` : '<p>No reminders yet. They appear here when your study sessions are due.</p>');
      if (l.some(n => !n.read)) { l.forEach(n => { n.read = true; }); commit(); render(); }
    },
    'notify-on': async () => {
      if (await Notification.requestPermission() !== 'granted') return render();
      try {
        const reg = await navigator.serviceWorker.ready;
        if (store.server) {
          const key = Uint8Array.from(atob(store.pushKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
          const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
          await api('POST', 'push/subscribe', { endpoint: sub.endpoint });
          local.set('sg-push', true);
        }
        toast('Notifications are on.');
      } catch (e) { local.set('sg-push', false); toast(`${e.data ? e.message : "This browser's push service didn't accept the request."} Notifications will work while Study Guide is open.`); }
      local.set('sg-notify', true);
      render();
    },
    'notify-off': async () => {
      local.set('sg-notify', false); local.set('sg-push', false);
      const s = await pushSub();
      if (s) { if (store.server) await api('POST', 'push/unsubscribe', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe().catch(() => {}); }
      render(); toast('Notifications are off on this device.');
    },
    'notify-test': () => notify({ key: 'test', title: 'Study Guide', body: 'Notifications work. Your reminders will look like this.', sessionId: '' }),

    logout: async () => { await flush(); try { await auth.logout(); } catch (e) { return toast(e.message); } store.doc = null; draft = null; local.set('sg-push', false); showAuth('login'); },
    export: () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(store.doc, null, 2)], { type: 'application/json' }));
      a.download = 'study-guide-data.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
    import: () => pickFile('.json,application/json', async f => {
      try { const r = JSON.parse(await f.text()); if (!r.profile || !Array.isArray(r.subjects)) throw 0; store.doc = C.clean(r); finish('Data file loaded.'); } catch { toast("That isn't a Study Guide data file."); }
    }),
    password: () => dialog('Change password', `<form data-form="password" novalidate>${field('Current password', 'current', { type: 'password', required: true, attrs: 'autocomplete="current-password"' })}${field('New password', 'password', { type: 'password', required: true, attrs: 'autocomplete="new-password"', hint: 'At least 8 characters.' })}<button class="primary" type="submit">Change password</button></form>`),
    'account-del': () => dialog('Delete your account?', `<form data-form="deleteaccount" novalidate><p>Your profile, textbooks, plans and progress will be deleted. This can't be undone.</p>${field('Password', 'password', { type: 'password', required: true, attrs: 'autocomplete="current-password"' })}<div class="row"><button class="danger solid" type="submit">Delete account</button><button type="button" data-act="close">Keep it</button></div></form>`)
  };
  let undo = null;

  /* ---------- notifications ---------- */
  async function pushSub() {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
    return reg && reg.pushManager ? reg.pushManager.getSubscription().catch(() => null) : null;
  }
  async function notify(n) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification(n.title, { body: n.body, tag: n.key, icon: 'icon.png', data: { session: n.sessionId } });
  }
  let shape = '';
  function tick() {
    const d = store.doc;
    if (!d || !d.profile.onboarded) return;
    const n = now(), known = new Set(d.notices.map(x => x.key));
    const due = C.dueReminders(d, n).filter(x => !known.has(x.key));
    for (const x of due) {
      d.notices.unshift({ key: x.key, title: x.title, body: x.body, at: Date.now(), read: false, sessionId: x.sessionId });
      toast(`${x.title}. ${x.body}`, x.sessionId ? { act: 'session', id: x.sessionId, label: 'Open' } : null);
      if (local.get('sg-notify') && !local.get('sg-push')) notify(x); // with push on, the server sends it
    }
    if (due.length) { d.notices = d.notices.slice(0, 150); commit(); }
    const s = n.date + d.sessions.filter(x => x.date === n.date).map(x => C.statusOf(x, n)).join() + due.length;
    const typing = $('#main').contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if ((s !== shape || due.length) && !dlg.open && !typing && ['dashboard', 'calendar', 'progress'].includes(route()[0])) render();
    shape = s;
  }

  /* ---------- routing and events ---------- */
  const route = () => { const [a, b] = (location.hash.slice(1) || 'dashboard').split('/'); return [a, b]; };
  function go(to) { if (location.hash === '#' + to) render(); else location.hash = '#' + to; }
  function render() {
    const d = store.doc;
    if (!d) return;
    let [r, id] = route();
    if (r === 'session') { history.replaceState(null, '', '#dashboard'); r = 'dashboard'; setTimeout(() => showSession(id), 0); }
    if (!d.profile.onboarded) r = 'onboarding';
    if (!Object.hasOwn(views, r) || (r === 'onboarding' && d.profile.onboarded)) r = 'dashboard';
    const a = document.activeElement, keep = a && $('#main').contains(a) && a.dataset.act ? `[data-act="${a.dataset.act}"][data-id="${a.dataset.id || ''}"]` : '';
    $('#main').innerHTML = views[r](id);
    $('#app').classList.toggle('welcome', r === 'onboarding');
    $$('#nav a').forEach(x => { if (x.hash === '#' + (r === 'book' ? 'books' : r)) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); });
    const h = $('#main h1');
    document.title = (h ? h.textContent + ' - ' : '') + 'Study Guide';
    if (keep && $(keep, $('#main'))) $(keep, $('#main')).focus();
  }
  window.addEventListener('hashchange', () => {
    if (!store.doc) return;
    $('.side').classList.remove('open');
    if (route()[0] !== 'planner') draft = null;
    closeDialog(); render(); window.scrollTo(0, 0); $('#main').focus({ preventScroll: true });
  });
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = acts[el.dataset.act];
    if (fn) Promise.resolve(fn(el.dataset.id, el)).catch(err => { console.error(err); toast(err.message); });
    const t = el.closest('.toast');
    if (t) t.remove();
  });
  document.addEventListener('submit', async e => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    clearErrors(f);
    if (!checkRequired(f)) return;
    const btn = e.submitter || $('[type=submit]', f);
    if (btn && btn.disabled) return;
    try { await forms[f.dataset.form](f, btn); } catch (err) {
      if (!err.data && !err.offline) console.error(err);
      if (f.isConnected) fail(f, err.message, err.data && err.data.field); else toast(err.message);
    } finally { idle(btn); }
  });
  document.addEventListener('change', e => {
    const k = e.target.dataset && e.target.dataset.change;
    if (k === 'exam-subject') $('#scope').innerHTML = scope(e.target.value, null);
    if (k === 'exam-all') $('.scope-list').hidden = e.target.checked;
  });
  const tip = $('#tip');
  const showTip = e => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip; tip.hidden = false;
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    tip.style.top = (r.top - h - 8 > 0 ? r.top - h - 8 : r.bottom + 8) + 'px';
  };
  document.addEventListener('pointerover', showTip);
  document.addEventListener('focusin', showTip);
  document.addEventListener('scroll', () => { tip.hidden = true; }, true);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { if (dirty) flush(); return; }
    if (!store.doc) return;
    if (store.server && !dirty && !saving) { // pick up changes from another device
      const v = store.version, r = await api('GET', 'state').catch(() => null);
      if (r && r.version > v && !dirty && store.version === v && !dlg.open) { store.doc = C.clean(r.doc); store.version = r.version; render(); }
    }
    autoAdjust();
    tick();
  });

  /* ---------- start ---------- */
  (async function start() {
    if (location.protocol !== 'file:') {
      try { const h = await fetch('api/health').then(r => (r.ok ? r.json() : null)); if (h && h.app === 'study-guide') { store.server = true; store.ai = h.ai; store.pushKey = h.push; } } catch { /* no server: keep everything in this browser */ }
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js').catch(() => {});
        navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.session && store.doc) showSession(e.data.session); });
      }
    }
    try { const r = await auth.resume(); if (r) signedIn(r); else showAuth('register'); } catch (e) { showAuth('login', e.message); }
    setInterval(tick, 20000);
  })();
})();
