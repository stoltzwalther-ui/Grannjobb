import './style.css';
import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Konfiguration
// ---------------------------------------------------------------------------

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const sb = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const CATS = ['Snöskottning', 'Gräsklippning', 'Lövkrattning', 'Hundpromenad', 'Handla åt någon', 'Städning', 'Läxhjälp', 'Övrigt'];
const STATUS = { open: 'Ledigt', taken: 'Bokat', done: 'Klart, väntar på betalning', paid: 'Betalt' };
const VIEWS = ['hitta', 'lagg-upp', 'mina', 'konto'];

const ERRORS = {
  not_signed_in: 'Du behöver logga in först.',
  only_youth: 'Bara konton för ungdomar kan ta jobb.',
  missing_birth_year: 'Ditt konto saknar födelseår.',
  not_available: 'Någon hann före dig. Jobbet är redan bokat.',
  own_job: 'Du kan inte ta ditt eget jobb.',
  too_young: 'Du är för ung för det här jobbet.',
  needs_guardian: 'Du behöver målsmans godkännande för att ta jobb.',
  date_in_past: 'Datumet har redan passerat.',
  not_allowed: 'Det går inte att göra det med det här jobbet just nu.',
};

const state = {
  view: 'hitta',
  cat: 'Alla',
  jobs: [],
  privates: {},
  session: null,
  profile: null,
  loaded: false,
  authMode: 'login',
};

// ---------------------------------------------------------------------------
// Hjälpfunktioner
// ---------------------------------------------------------------------------

const $ = (s) => document.querySelector(s);
const nf = new Intl.NumberFormat('sv-SE');
const kr = (n) => nf.format(n) + ' kr';
const me = () => state.session?.user?.id ?? null;
const thisYear = new Date().getFullYear();

function fmtDate(d) {
  try {
    return new Date(d + 'T12:00').toLocaleDateString('sv-SE', { weekday: 'short', day: 'numeric', month: 'short' });
  } catch {
    return d;
  }
}

function tomorrow() {
  const d = new Date(Date.now() + 864e5);
  return d.toISOString().slice(0, 10);
}

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return e;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 3000);
}

function banner(msg) {
  const b = $('#banner');
  b.textContent = msg || '';
  b.hidden = !msg;
}

function errText(e) {
  const m = String(e?.message || '');
  for (const [code, text] of Object.entries(ERRORS)) if (m.includes(code)) return text;
  if (m.includes('Invalid login credentials')) return 'Fel e-post eller lösenord.';
  if (m.includes('Email not confirmed')) return 'Bekräfta din e-post först. Kolla inkorgen.';
  if (m.includes('already registered')) return 'Det finns redan ett konto med den e-postadressen.';
  if (m.includes('Password should be')) return 'Lösenordet måste vara minst 6 tecken.';
  return 'Något gick fel. Försök igen.';
}

// ---------------------------------------------------------------------------
// Navigering (#hitta, #lagg-upp, #mina, #konto)
// ---------------------------------------------------------------------------

function route() {
  const v = location.hash.slice(1);
  state.view = VIEWS.includes(v) ? v : 'hitta';
  for (const id of VIEWS) $('#view-' + id).hidden = id !== state.view;
  document.querySelectorAll('nav a').forEach((a) => {
    if (a.dataset.view === state.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  render();
  if (state.view === 'konto') renderAccount();
}
window.addEventListener('hashchange', route);

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const JOB_SELECT = '*, creator:profiles!jobs_created_by_fkey(display_name), taker:profiles!jobs_taken_by_fkey(display_name)';

async function loadJobs() {
  const { data, error } = await sb.from('jobs').select(JOB_SELECT).order('created_at', { ascending: false }).limit(300);
  state.loaded = true;
  if (error) {
    banner('Jobben kunde inte hämtas just nu. Ladda om sidan om en stund.');
    render();
    return;
  }
  banner('');
  state.jobs = data;
  await loadPrivates();
  render();
}

// Adress och telefon för jobb man själv lagt upp eller bokat.
async function loadPrivates() {
  state.privates = {};
  if (!me()) return;
  const ids = state.jobs
    .filter((j) => j.created_by === me() || (j.taken_by === me() && j.status !== 'open'))
    .map((j) => j.id);
  if (!ids.length) return;
  const { data } = await sb.from('job_private').select('*').in('job_id', ids);
  for (const row of data || []) state.privates[row.job_id] = row;
}

async function loadProfile() {
  state.profile = null;
  if (!me()) return;
  const { data } = await sb.from('profiles').select('*').eq('id', me()).maybeSingle();
  state.profile = data;
}

async function rpc(name, args, msg) {
  const { error } = await sb.rpc(name, args);
  if (error) throw error;
  if (msg) toast(msg);
  await loadJobs();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function nameOf(p, id) {
  if (id && id === me()) return 'dig';
  return p?.display_name || 'en granne';
}

function card(j) {
  const mineP = j.created_by === me();
  const mineT = j.taken_by === me();
  const isYouth = state.profile?.role === 'ungdom';
  const acts = el('div', { class: 'actions' });

  const act = (label, fn, ghost) =>
    acts.append(
      el('button', {
        class: 'btn' + (ghost ? ' ghost' : ''),
        type: 'button',
        onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            await fn();
          } catch (err) {
            toast(errText(err));
            render();
          }
        },
      }, label),
    );

  if (j.status === 'open' && !mineP) {
    if (!me()) acts.append(el('a', { class: 'btn', href: '#konto' }, 'Logga in för att ta jobbet'));
    else if (isYouth) act('Ta jobbet', () => rpc('take_job', { p_job: j.id }, 'Jobbet är ditt! Adress och telefon finns under Mina jobb.'));
  }
  if (j.status === 'open' && mineP) act('Ta bort', () => rpc('delete_job', { p_job: j.id }, 'Jobbet är borttaget.'), true);
  if (j.status === 'taken' && mineT) {
    act('Markera som klart', () => rpc('complete_job', { p_job: j.id }, 'Bra jobbat! Grannen kan nu Swisha dig.'));
    act('Avboka', () => rpc('cancel_job', { p_job: j.id }, 'Jobbet är ledigt igen.'), true);
  }
  if (j.status === 'done' && mineP) act('Jag har Swishat ' + kr(j.price), () => rpc('mark_paid', { p_job: j.id }, 'Markerat som betalt. Tack!'));

  let who = 'Upplagt av ' + nameOf(j.creator, j.created_by);
  if (j.taken_by) who += ' · utförs av ' + nameOf(j.taker, j.taken_by);

  const priv = state.privates[j.id];
  const privBox = priv
    ? el('div', { class: 'private' },
        el('strong', {}, mineP ? 'Dina kontaktuppgifter' : 'Adress och kontakt'),
        el('span', {}, priv.address),
        el('span', {}, 'Tel/Swish: ' + priv.phone))
    : null;

  return el('article', { class: 'card' },
    el('div', { class: 'top' },
      el('div', {}, el('div', { class: 'cat' }, j.category), el('h3', {}, j.title)),
      el('div', { class: 'price' }, nf.format(j.price), el('small', {}, ' kr'))),
    j.description ? el('p', {}, j.description) : null,
    el('div', { class: 'meta' },
      el('span', {}, j.area),
      el('span', {}, fmtDate(j.job_date)),
      el('span', {}, j.duration),
      el('span', {}, 'Från ' + j.min_age + ' år')),
    el('span', { class: 'status s-' + j.status }, STATUS[j.status] || j.status),
    privBox,
    el('div', { class: 'who' }, who),
    acts);
}

function emptyBox(title, text, cta, href) {
  return el('div', { class: 'empty' },
    el('h3', {}, title),
    el('p', {}, text),
    cta ? el('a', { class: 'btn', href }, cta) : null);
}

function grid(jobs) {
  return el('div', { class: 'grid' }, jobs.map(card));
}

function renderFind() {
  const f = $('#filters');
  f.replaceChildren(...['Alla', ...CATS].map((c) =>
    el('button', { type: 'button', 'aria-pressed': String(state.cat === c), onclick: () => { state.cat = c; render(); } }, c)));

  const box = $('#find-list');
  if (!state.loaded) return box.replaceChildren(emptyBox('Hämtar jobb…', 'Lediga uppdrag i grannskapet visas här.'));
  const open = state.jobs.filter((j) => j.status === 'open' && (state.cat === 'Alla' || j.category === state.cat));
  box.replaceChildren(open.length
    ? grid(open)
    : emptyBox(
        state.cat === 'Alla' ? 'Inga lediga jobb just nu' : 'Inga lediga jobb i ' + state.cat.toLowerCase(),
        'Har du något som behöver göras? Lägg upp det så ser ungdomar i området det direkt.',
        'Lägg upp ett jobb', '#lagg-upp'));
}

function renderPost() {
  const gate = $('#post-gate');
  const form = $('#post-form');
  if (!me()) {
    form.hidden = true;
    gate.replaceChildren(emptyBox('Logga in för att lägga upp jobb', 'Du behöver ett konto så att ungdomen vet vem jobbet är åt.', 'Logga in eller skapa konto', '#konto'));
  } else {
    gate.replaceChildren();
    form.hidden = false;
  }
}

function renderMine() {
  const box = $('#mine-list');
  if (!me()) return box.replaceChildren(emptyBox('Logga in för att se dina jobb', 'Här samlas jobben du lagt upp och jobben du tagit.', 'Logga in', '#konto'));
  const taken = state.jobs.filter((j) => j.taken_by === me());
  const posted = state.jobs.filter((j) => j.created_by === me());
  const parts = [];
  if (state.profile?.role === 'ungdom') {
    parts.push(el('h2', { class: 'section-h' }, 'Jobb jag utför'));
    parts.push(taken.length ? grid(taken) : emptyBox('Du har inte tagit något jobb än', 'Gå till Hitta jobb och välj ett uppdrag nära dig.', 'Hitta jobb', '#hitta'));
  }
  parts.push(el('h2', { class: 'section-h' }, 'Jobb jag lagt upp'));
  parts.push(posted.length ? grid(posted) : emptyBox('Du har inte lagt upp något jobb', 'Behöver du hjälp med snön eller gräset?', 'Lägg upp ett jobb', '#lagg-upp'));
  box.replaceChildren(...parts);
}

function renderEarnings() {
  const panel = $('#earn-panel');
  const youth = state.profile?.role === 'ungdom';
  panel.hidden = !!me() && !youth;
  const taken = state.jobs.filter((j) => j.taken_by && j.taken_by === me());
  const sum = (s) => taken.filter((j) => j.status === s).reduce((a, j) => a + j.price, 0);
  $('#earn').textContent = kr(sum('paid'));
  $('#earn-sub').textContent = taken.length
    ? `${kr(sum('done'))} väntar på betalning · ${kr(sum('taken'))} bokat`
    : me() ? 'Ta ditt första jobb för att börja tjäna.' : 'Skapa ett konto som ungdom för att börja tjäna.';
}

// ---------------------------------------------------------------------------
// Konto: logga in, skapa konto, profil
// ---------------------------------------------------------------------------

function field(label, input, hint) {
  return el('label', {}, label, hint ? el('span', { class: 'hint' }, ' ' + hint) : null, input);
}

function renderAccount() {
  const box = $('#account');
  $('#nav-konto').textContent = me() ? 'Mitt konto' : 'Logga in';

  if (me()) {
    const p = state.profile;
    const roleTxt = p?.role === 'ungdom' ? 'Ungdom som tar jobb' : 'Beställare';
    const nameInput = el('input', { id: 'p-name', maxlength: '40', value: p?.display_name || '' });
    const msg = el('div', { class: 'ok', hidden: true });
    const items = [
      el('h2', {}, 'Mitt konto'),
      el('div', { class: 'meta' },
        el('span', {}, roleTxt),
        p?.birth_year ? el('span', {}, 'Född ' + p.birth_year) : null,
        p?.role === 'ungdom' && thisYear - (p?.birth_year || 0) < 16
          ? el('span', {}, p.guardian_ok ? 'Målsman har godkänt' : 'Saknar målsmans godkännande')
          : null),
      el('div', { class: 'who' }, state.session.user.email),
      el('form', {
        class: 'grid-form',
        onsubmit: async (e) => {
          e.preventDefault();
          const name = nameInput.value.trim();
          if (!name) return;
          const { error } = await sb.from('profiles').update({ display_name: name }).eq('id', me());
          msg.hidden = false;
          msg.textContent = error ? errText(error) : 'Namnet är sparat.';
          if (!error) { await loadProfile(); await loadJobs(); nameInput.value = state.profile?.display_name || name; }
        },
      }, field('Förnamn som visas för andra', nameInput), el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'submit' }, 'Spara'))),
      msg,
      el('div', { class: 'actions' }, el('button', {
        class: 'btn ghost', type: 'button',
        onclick: async () => { await sb.auth.signOut(); location.hash = '#hitta'; toast('Du är utloggad.'); },
      }, 'Logga ut')),
    ];
    return box.replaceChildren(el('div', { class: 'auth' }, items));
  }

  const mode = state.authMode;
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Välj' },
    el('button', { type: 'button', 'aria-pressed': String(mode === 'login'), onclick: () => { state.authMode = 'login'; renderAccount(); } }, 'Logga in'),
    el('button', { type: 'button', 'aria-pressed': String(mode === 'signup'), onclick: () => { state.authMode = 'signup'; renderAccount(); } }, 'Skapa konto'));

  const email = el('input', { id: 'a-email', type: 'email', autocomplete: 'email', required: true });
  const pass = el('input', { id: 'a-pass', type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', minlength: '6', required: true });
  const err = el('div', { class: 'note', hidden: true });
  const ok = el('div', { class: 'ok', hidden: true });
  const btn = el('button', { class: 'btn', type: 'submit' }, mode === 'login' ? 'Logga in' : 'Skapa konto');

  const fields = [field('E-post', email), field('Lösenord', pass, mode === 'signup' ? 'Minst 6 tecken' : null)];

  let name, role = 'ungdom', year, guardian, guardianWrap, yearWrap;
  if (mode === 'signup') {
    name = el('input', { id: 'a-name', maxlength: '40', autocomplete: 'given-name', required: true });
    year = el('input', { id: 'a-year', type: 'number', inputmode: 'numeric', min: '1900', max: String(thisYear - 13), placeholder: String(thisYear - 15) });
    guardian = el('input', { id: 'a-guardian', type: 'checkbox' });
    guardianWrap = el('label', { class: 'check', hidden: true }, guardian, 'Min målsman vet om att jag använder Grannjobb och har godkänt det.');
    yearWrap = field('Födelseår', year, 'Du måste vara minst 13 år');
    const roleSeg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Jag vill' });
    const setRole = (r) => {
      role = r;
      roleSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.role === r)));
      yearWrap.hidden = r !== 'ungdom';
      updateGuardian();
    };
    const updateGuardian = () => {
      const y = Number(year.value);
      guardianWrap.hidden = !(role === 'ungdom' && y && thisYear - y < 16);
    };
    year.addEventListener('input', updateGuardian);
    roleSeg.append(
      el('button', { type: 'button', 'data-role': 'ungdom', onclick: () => setRole('ungdom') }, 'Tjäna pengar'),
      el('button', { type: 'button', 'data-role': 'bestallare', onclick: () => setRole('bestallare') }, 'Få hjälp'));
    fields.unshift(el('div', { class: 'grid-form' }, el('span', { class: 'label' }, 'Jag vill'), roleSeg), field('Förnamn', name));
    fields.push(yearWrap, guardianWrap);
    setRole('ungdom');
  }

  const form = el('form', {
    class: 'grid-form',
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      ok.hidden = true;
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      if (!email.value.includes('@')) return fail('Skriv en giltig e-postadress.');
      if (pass.value.length < 6) return fail('Lösenordet måste vara minst 6 tecken.');
      btn.disabled = true;
      try {
        if (mode === 'login') {
          const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
          if (error) throw error;
          toast('Välkommen tillbaka!');
          location.hash = '#hitta';
        } else {
          if (!name.value.trim()) return fail('Skriv ditt förnamn.');
          const y = Number(year.value);
          if (role === 'ungdom') {
            if (!y) return fail('Skriv ditt födelseår.');
            if (thisYear - y < 13) return fail('Du måste vara minst 13 år för att ta jobb.');
            if (thisYear - y < 16 && !guardian.checked) return fail('Under 16 år behöver du målsmans godkännande.');
          }
          const { data, error } = await sb.auth.signUp({
            email: email.value.trim(),
            password: pass.value,
            options: {
              emailRedirectTo: location.origin,
              data: {
                display_name: name.value.trim(),
                role,
                birth_year: role === 'ungdom' ? String(y) : '',
                guardian_ok: role === 'ungdom' && thisYear - y < 16 ? String(guardian.checked) : 'false',
              },
            },
          });
          if (error) throw error;
          if (data.session) {
            toast('Ditt konto är skapat!');
            location.hash = '#hitta';
          } else {
            ok.textContent = 'Nästan klart! Vi har skickat ett mejl till ' + email.value.trim() + '. Klicka på länken i mejlet för att aktivera kontot.';
            ok.hidden = false;
          }
        }
      } catch (x) {
        fail(errText(x));
      } finally {
        btn.disabled = false;
      }
    },
  }, fields, err, ok, el('div', { class: 'actions' }, btn));

  box.replaceChildren(el('div', { class: 'auth' },
    el('h2', {}, mode === 'login' ? 'Logga in' : 'Skapa konto'),
    seg,
    form));
}

function render() {
  renderFind();
  renderPost();
  renderMine();
  renderEarnings();
  $('#nav-konto').textContent = me() ? 'Mitt konto' : 'Logga in';
}

// ---------------------------------------------------------------------------
// Lägg upp jobb
// ---------------------------------------------------------------------------

CATS.forEach((c) => $('#f-cat').append(el('option', {}, c)));
$('#f-when').value = tomorrow();
$('#f-when').min = new Date().toISOString().slice(0, 10);

$('#post-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#form-err');
  err.hidden = true;
  const v = {
    p_title: $('#f-title').value.trim(),
    p_category: $('#f-cat').value,
    p_price: Math.round(Number($('#f-price').value)),
    p_area: $('#f-area').value.trim(),
    p_job_date: $('#f-when').value,
    p_duration: $('#f-dur').value,
    p_min_age: Number($('#f-age').value),
    p_description: $('#f-desc').value.trim(),
    p_address: $('#f-address').value.trim(),
    p_phone: $('#f-phone').value.trim(),
  };
  const problems = [];
  if (v.p_title.length < 3) problems.push('vad som ska göras');
  if (!(v.p_price >= 20 && v.p_price <= 5000)) problems.push('en ersättning mellan 20 och 5 000 kr');
  if (v.p_area.length < 2) problems.push('område');
  if (!v.p_job_date) problems.push('datum');
  if (v.p_address.length < 3) problems.push('adress');
  if (v.p_phone.replace(/\D/g, '').length < 6) problems.push('telefonnummer');
  if (!$('#f-ok').checked) problems.push('att du godkänner betalning via Swish');
  if (problems.length) {
    err.textContent = 'Fyll i ' + problems.join(', ') + '.';
    err.hidden = false;
    return;
  }
  const btn = $('#f-submit');
  btn.disabled = true;
  try {
    const { error } = await sb.rpc('create_job', v);
    if (error) throw error;
    e.target.reset();
    $('#f-when').value = tomorrow();
    toast('Jobbet är publicerat.');
    location.hash = '#hitta';
    await loadJobs();
  } catch (x) {
    err.textContent = errText(x);
    err.hidden = false;
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function start() {
  route();
  if (!sb) {
    state.loaded = true;
    banner('Sidan är inte kopplad till någon databas än. Fyll i VITE_SUPABASE_URL och VITE_SUPABASE_ANON_KEY (se README).');
    render();
    return;
  }

  const { data } = await sb.auth.getSession();
  state.session = data.session;
  await loadProfile();
  await loadJobs();

  sb.auth.onAuthStateChange((_event, session) => {
    const changed = (session?.user?.id ?? null) !== me();
    state.session = session;
    if (changed) {
      // Kör utanför callbacken, enligt Supabase rekommendation.
      setTimeout(async () => {
        await loadProfile();
        await loadJobs();
        renderAccount();
      }, 0);
    }
  });

  // Realtid: uppdatera listan när något ändras.
  let pending;
  sb.channel('jobs-feed')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'jobs' }, () => {
      clearTimeout(pending);
      pending = setTimeout(loadJobs, 300);
    })
    .subscribe();
}

start();
