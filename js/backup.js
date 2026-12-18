/*
 * GitX Backup (t-592ad888f2): the active project's .gitx against its private
 * GitHub copy, and the button that updates it.
 *
 * Two servers answer this view, and each does what it already could:
 *   - ter-manager, which serves this page, holds the GitHub connection. It
 *     lists the user's repositories and creates one. Its token never comes
 *     here, nor to the broker.
 *   - the broker does the git work (mcp/tools/backup.js) and decides what it
 *     refuses. Nothing here is a safeguard; this is only what is shown.
 */
(function () {
  'use strict';

  let base = '', body = null;
  let status = null;        // the broker's last answer
  let problem = '';         // what the last press came to, when it was refused
  let busy = '';            // what is being done, while it is
  let choosing = false;     // picking another repository for a project that has one
  let host = null;          // { connected, login, repos } from ter-manager
  let form = { mode: 'create', name: null, pick: '' };
  let active = '';          // the project of ter-manager's session, as the broker last said
  let asked = 0, timer = null;

  const shown = () => document.documentElement.getAttribute('data-gitx-view') === 'backup';
  const same = (a, b) => String(a || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase() === String(b || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
  const s = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

  /* Text is always text: names come from folders, repositories and errors. */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'onclick' || k === 'oninput' || k === 'onchange') el[k] = v;
      else if (k === 'checked' || k === 'value') el[k] = v;
      else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }
  const button = (cls, text, onclick) => h('button', { type: 'button', class: cls, onclick: () => { if (!busy) onclick(); }, 'aria-disabled': busy ? 'true' : null }, text);

  const suggested = (name) => String(name || 'project').replace(/^project[\s_-]+/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') + '-gitx';

  // ------------------------------------------------------------ asking
  async function load() {
    const mine = ++asked;
    let v;
    try {
      const r = await fetch(base + '/api/backup', { cache: 'no-store' });
      /* The page is read from disk and the broker keeps running: after an
       * update the one can be newer than the other. */
      v = r.status === 404 ? { ok: false, error: 'GitX\'s broker is older than this page. Restart it in ter-manager, under Local Hosts.' } : await r.json();
    } catch (_) { v = null; }
    if (mine !== asked || busy) return;          // a newer question, or a press in progress, owns the view
    take(v);
  }

  function take(v) {
    if (v && !v.ok) { problem = v.error || ''; v = null; }
    if (!status || !v || !same(status.repo, v.repo)) { form = { mode: 'create', name: null, pick: '' }; choosing = false; if (v) problem = ''; }
    status = v;
    badge();
    if (shown()) { if (needsHost()) askHost(); render(); }
  }

  const needsHost = () => !!status && status.has_record && (!status.linked || choosing);

  async function askHost(again) {
    if (host && !again) return;
    host = { waiting: true };
    const get = async (p) => { const r = await fetch(p, { cache: 'no-store' }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
    try {
      const cfg = await get('/api/github/config');
      if (!cfg.hasToken) { host = { connected: false }; render(); return; }
      const { repos } = await get('/api/github/repos');
      const login = (cfg.user && cfg.user.login) || '';
      host = { connected: true, login, repos: repos.filter((r) => r.private && r.canPush).map((r) => r.full_name)
        .sort((a, b) => /gitx/i.test(b) - /gitx/i.test(a) || a.localeCompare(b)) };
    } catch (_) { host = { absent: true }; }
    if (shown()) render();
  }

  async function post(action, extra) {
    const r = await fetch(base + '/api/backup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, repo: status.repo, ...extra }) });
    const v = await r.json();
    if (!v.ok) throw new Error(v.error);
    return v;
  }

  /* One press, start to end. What it was for is kept aside: a session switch
   * while it runs changes the project on the page, not the one going up. */
  async function doing(what, work) {
    const repo = status.repo;
    busy = what; problem = ''; render();
    let v = null, said = '';
    try { v = await work(); } catch (err) { said = err instanceof TypeError ? 'GitX\'s broker did not answer.' : err.message; }
    busy = '';
    /* Another project is open now. What this came to is not about that one;
     * a refusal leaves this one's changes counted, there to see on return. */
    if (active && !same(active, repo)) { status = null; problem = ''; badge(); render(); load(); return; }
    if (v && same(v.repo, repo)) { choosing = false; problem = ''; take(v); return; }
    await load();
    if (status && same(status.repo, repo)) { problem = said; render(); }
  }

  function create() {
    const name = (form.name === null ? suggested(status.name) : form.name).trim();
    if (!/^[A-Za-z0-9._-]+$/.test(name)) { problem = 'Use letters, digits, dots, hyphens and underscores in the name.'; render(); return; }
    doing('Creating ' + name, async () => {
      const r = await (await fetch('/api/github/create', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description: 'Private backup of ' + status.name + '\'s .gitx record', private: true }) })).json();
      if (!r.success) throw new Error(/already exists/i.test(r.error || '') ? 'You already have a repository called ' + name + '. Pick it below, or use another name.' : r.error || 'GitHub did not create the repository.');
      /* From here it exists, so a later refusal must not create a second. */
      form = { mode: 'pick', name: null, pick: r.repo.full_name };
      if (host && host.repos && !host.repos.includes(r.repo.full_name)) host.repos.unshift(r.repo.full_name);
      return send(r.repo.full_name);
    });
  }
  async function send(full) {
    busy = 'Backing up to ' + full; render();
    await post('link', { full_name: full });
    return post('update');
  }
  function pick() {
    const full = form.pick || host.repos[0];
    if (full) doing('Checking ' + full, () => send(full));
  }

  // ------------------------------------------------------------ drawing
  function badge() {
    const el = document.getElementById('nav-backup-count');
    if (!el) return;
    const n = status && status.linked ? status.changes.total || (status.unpushed ? 1 : 0) : 0;
    el.hidden = !n;
    el.textContent = n > 99 ? '99+' : String(n);
    el.title = s(n, 'change') + ' not backed up';
  }

  const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function render() {
    if (!body || !shown()) return;
    /* Typing must survive a redraw a commit elsewhere sets off. */
    const typing = document.activeElement && document.activeElement.id === 'bk-name' ? document.activeElement.selectionStart : null;
    body.replaceChildren(h('div', { class: 'bk' }, ...view()));
    if (typing !== null) { const i = document.getElementById('bk-name'); if (i) { i.focus(); i.setSelectionRange(typing, typing); } }
  }

  const footer = () => [
    busy && h('p', { class: 'bk-dim', role: 'status' }, busy + '…'),
    problem && !busy && h('p', { class: 'bk-error', role: 'alert' }, problem),
  ];

  function view() {
    if (!status) return [h('h2', null, 'Backup'), problem ? h('p', { class: 'bk-error' }, problem) : h('p', { class: 'bk-dim' }, 'Waiting for GitX\'s broker. It starts with ter-manager.')];
    if (!status.has_record) return [h('h2', null, status.name), h('p', { class: 'bk-dim' }, 'This project has no thoughts recorded yet, so there is nothing to back up.')];
    return status.linked && !choosing ? linked() : setup();
  }

  function linked() {
    const c = status.changes, due = c.total > 0 || status.unpushed;
    const tag = due ? (c.total ? s(c.total, 'change') + ' not backed up' : 'Not sent yet') : 'Backed up';
    return [
      h('div', { class: 'bk-row' }, h('h2', null, status.name), h('span', { class: 'bk-tag' + (due ? ' is-due' : '') }, tag)),
      h('div', { class: 'bk-row bk-dim' }, 'Private repository', h('a', { href: status.linked.url, target: '_blank', rel: 'noopener' }, status.linked.full_name)),
      c.total > 0 && h('div', { class: 'bk-counts' },
        [['New thoughts', c.fresh], ['Settled', c.settled], ['Edited', c.edited], ['Removed', c.removed], ['Other files', c.other]].filter(([, n], i) => i < 3 || n)
          .map(([label, n]) => h('div', null, h('span', { class: 'bk-dim' }, label), h('b', null, String(n))))),
      h('div', { class: 'bk-row' },
        button('btn-primary', 'Update backup', () => (due ? doing('Backing up', () => post('update')) : load())),
        button('bk-link', 'Use another repository', () => { choosing = true; problem = ''; askHost(true); render(); })),
      h('p', { class: 'bk-dim' }, status.last ? 'Last backup: ' + when(status.last) : 'Nothing has been backed up yet.'),
      ...footer(),
    ];
  }

  function option(mode, label, ...inside) {
    const on = form.mode === mode;
    return h('div', { class: 'bk-option' + (on ? ' is-on' : '') },
      h('label', null, h('input', { type: 'radio', name: 'bk-mode', checked: on, onchange: () => { form.mode = mode; problem = ''; render(); } }), label),
      on && inside);
  }

  function setup() {
    const head = [
      h('h2', null, choosing ? 'Use another repository for ' + status.name : 'Back up ' + status.name),
      h('p', { class: 'bk-dim' }, choosing ? 'The backups made so far stay in ' + status.linked.full_name + '.'
        : s(status.thoughts, 'thought') + (status.waiting ? ' and ' + status.waiting + ' waiting' : '') + ' exist only on this PC. The whole .gitx folder goes to a private GitHub repository.'),
    ];
    const back = choosing && button('bk-link', 'Cancel', () => { choosing = false; problem = ''; render(); });
    if (!host || host.waiting) return [...head, h('p', { class: 'bk-dim' }, 'Asking ter-manager for your repositories…'), back];
    if (host.absent) return [...head, h('p', null, 'Open GitX inside ter-manager to choose a repository: it holds your GitHub connection.'), back];
    if (!host.connected) return [...head, h('p', null, 'Connect GitHub in ter-manager\'s Settings first.'), h('div', { class: 'bk-row' }, button('btn-secondary', 'Check again', () => { askHost(true); render(); }), back)];
    return [
      ...head,
      option('create', 'Create a private repository',
        h('div', { class: 'bk-row' }, h('span', { class: 'bk-dim' }, host.login + ' /'),
          h('input', { class: 'form-input', id: 'bk-name', type: 'text', 'aria-label': 'Repository name', spellcheck: 'false', autocomplete: 'off', value: form.name === null ? suggested(status.name) : form.name, oninput: (e) => { form.name = e.target.value; } }),
          h('span', { class: 'bk-tag' }, 'Private'))),
      option('pick', 'Use a repository you have',
        host.repos.length
          ? h('select', { class: 'form-input', 'aria-label': 'Your private repositories', onchange: (e) => { form.pick = e.target.value; } },
            host.repos.map((r) => h('option', { value: r, selected: r === form.pick }, r)))
          : h('p', { class: 'bk-dim' }, 'You have no private repositories yet.'),
        h('p', { class: 'bk-dim' }, 'It has to be empty, or already hold a backup of this project.')),
      h('div', { class: 'bk-row' },
        form.mode === 'create' ? button('btn-primary', 'Create and back up', create) : host.repos.length > 0 && button('btn-primary', 'Back up here', pick), back),
      ...footer(),
    ];
  }

  // ------------------------------------------------------------ the page
  window.GitxBackup = {
    init(o) { base = o.httpBase; body = document.getElementById('backup-body'); load(); },
    show() { render(); load(); },
    onStatus(v) { if (v && status && same(v.repo, status.repo) && !busy) take(v); },
    /* A thought recorded, a commit, another session: the count may have moved.
     * Settled first - a batch of thoughts is many messages. */
    onState(st) {
      active = st.activeRepo || '';
      if (status && st.activeRepo && !same(status.repo, st.activeRepo) && !busy) { status = null; problem = ''; badge(); render(); }
      clearTimeout(timer);
      timer = setTimeout(load, status ? 1500 : 50);
    },
  };
})();
