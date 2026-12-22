// Profile picker shared by every page (Hub, Import, Market data). YouTube-style, no login:
// pick who is using Investor Buddy and everything shown is that profile's data only.
//   IBProfile.ready      -> Promise<profile>, resolves once a profile is selected (pages load their data after it)
//   IBProfile.chipHTML() -> avatar + name button for headers; [data-profile-chip] elements are filled automatically
//   IBProfile.open()     -> the "Who's using Investor Buddy?" screen (switch / add / manage)
(() => {
  // Avatar colours: fixed order by creation, white initials (all ≥ 4.5:1 contrast).
  const COLORS = ['#2f5fb3', '#1f7a4a', '#9a3f8a', '#b4521e', '#5b4fc4', '#0f7a80', '#a3354b', '#5c6b2e'];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const state = { profiles: [], current: null, manage: false, adding: false, error: '', busy: false, blocking: false };
  let resolveReady;
  const ready = new Promise((r) => { resolveReady = r; });

  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) throw new Error(data.error || `Server error (HTTP ${r.status})`);
    return data;
  }
  const colorOf = (p) => COLORS[Math.max(0, state.profiles.findIndex((x) => x.id === p.id)) % COLORS.length];
  const initials = (name) => name.split(' ').filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase() || '?';
  const avatar = (p, size = 32) => `<span class="ibp-av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px;background:${colorOf(p)}" aria-hidden="true">${esc(initials(p.name))}</span>`;
  const currentProfile = () => state.profiles.find((p) => p.id === state.current) || null;

  function chipHTML() {
    const p = currentProfile();
    if (!p) return '';
    return `<button class="ibp-chip" onclick="IBProfile.open()" title="Switch profile">${avatar(p, 26)}<span class="ibp-chip-name">${esc(p.name)}</span><span class="ibp-chip-sw">Switch</span></button>`;
  }
  function fillChips() { document.querySelectorAll('[data-profile-chip]').forEach((el) => { el.innerHTML = chipHTML(); }); }

  // Reload into the new profile. The Hub goes back to its home screen (the stock you were on may not be theirs).
  function enter() {
    if (location.pathname.startsWith('/mock/')) history.replaceState(null, '', '/mock/index.html#/home');
    location.reload();
  }

  function render() {
    let root = document.getElementById('ibp-root');
    if (!root) { root = document.createElement('div'); root.id = 'ibp-root'; document.body.appendChild(root); }
    const tiles = state.profiles.map((p) => `<div class="ibp-tile ${p.id === state.current ? 'cur' : ''}">
        <button class="ibp-pick" ${state.manage ? '' : `onclick="IBProfile.select('${p.id}')"`} aria-label="${state.manage ? '' : 'Use profile '}${esc(p.name)}">${avatar(p, 84)}</button>
        ${state.manage && state.renaming === p.id
          ? `<form class="ibp-form" onsubmit="event.preventDefault();IBProfile.rename('${p.id}', this.n.value)"><input name="n" maxlength="40" value="${esc(p.name)}" aria-label="New name"><button class="ibp-btn primary">Save</button></form>`
          : `<div class="ibp-name">${esc(p.name)}${p.id === state.current ? ' <span class="ibp-you">current</span>' : ''}</div>`}
        ${state.manage && state.renaming !== p.id ? `<div class="ibp-tools"><button class="ibp-link" onclick="IBProfile.startRename('${p.id}')">Rename</button><button class="ibp-link danger" onclick="IBProfile.remove('${p.id}')">Delete</button></div>` : ''}
      </div>`).join('');
    const add = state.adding || !state.profiles.length
      ? `<div class="ibp-tile"><form class="ibp-form col" onsubmit="event.preventDefault();IBProfile.create(this.n.value)">
          <input name="n" maxlength="40" placeholder="Name, e.g. Varun" aria-label="Profile name" autofocus>
          <button class="ibp-btn primary" ${state.busy ? 'disabled' : ''}>Create profile</button>
          ${state.profiles.length ? '<button type="button" class="ibp-link" onclick="IBProfile.cancelAdd()">Cancel</button>' : ''}</form></div>`
      : state.manage ? '' : `<div class="ibp-tile"><button class="ibp-pick add" onclick="IBProfile.startAdd()" aria-label="Add profile"><span>＋</span></button><div class="ibp-name">Add profile</div></div>`;
    root.innerHTML = `<div class="ibp-overlay" role="dialog" aria-modal="true" aria-labelledby="ibp-title">
      ${state.blocking ? '' : '<button class="ibp-close" onclick="IBProfile.close()" aria-label="Close">✕</button>'}
      <div class="ibp-box">
        <div class="ibp-logo">IB</div>
        <h1 id="ibp-title">${state.manage ? 'Manage profiles' : state.profiles.length ? 'Who’s using Investor Buddy?' : 'Create your first profile'}</h1>
        <p class="ibp-sub">${state.manage ? 'Deleting a profile deletes its holdings, imports, notes and Hub.' : 'Each profile has its own portfolio, notes and Hub. Nobody else’s data is shown.'}</p>
        ${state.error ? `<div class="ibp-err">${esc(state.error)}</div>` : ''}
        <div class="ibp-grid">${tiles}${add}</div>
        ${state.profiles.length ? `<button class="ibp-btn" onclick="IBProfile.toggleManage()">${state.manage ? 'Done' : 'Manage profiles'}</button>` : ''}
        <p class="ibp-note">No sign-in yet: anyone using this server can open any profile.</p>
      </div></div>`;
    const input = root.querySelector('input[name=n]');
    if (input) setTimeout(() => { input.focus(); input.select(); }, 0);
  }
  const close = () => { if (state.blocking) return; Object.assign(state, { manage: false, adding: false, renaming: null, error: '' }); const r = document.getElementById('ibp-root'); if (r) r.innerHTML = ''; };
  const fail = (e) => { state.busy = false; state.error = e.message; render(); };

  const actions = {
    ready, chipHTML,
    get current() { return currentProfile(); },
    open() { state.error = ''; render(); },
    close,
    async select(id) {
      if (id === state.current && !state.blocking) return close();
      try { await api('/api/profiles/select', { id }); enter(); } catch (e) { fail(e); }
    },
    startAdd() { state.adding = true; state.error = ''; render(); },
    cancelAdd() { state.adding = false; render(); },
    async create(name) {
      state.busy = true;
      try { await api('/api/profiles', { name }); enter(); } catch (e) { fail(e); } // the new profile is selected
    },
    toggleManage() { state.manage = !state.manage; state.renaming = null; state.adding = false; state.error = ''; render(); },
    startRename(id) { state.renaming = id; render(); },
    async rename(id, name) {
      try {
        const { profile } = await api('/api/profiles/rename', { id, name });
        Object.assign(state.profiles.find((p) => p.id === id), profile);
        state.renaming = null; state.error = ''; render(); fillChips();
        window.dispatchEvent(new CustomEvent('ib-profile-renamed', { detail: profile }));
      } catch (e) { fail(e); }
    },
    async remove(id) {
      const p = state.profiles.find((x) => x.id === id);
      if (!p || !confirm(`Delete the profile “${p.name}”?\n\nIts holdings, imports, notes and Hub are deleted too. This can’t be undone.`)) return;
      try {
        await api('/api/profiles/delete', { id });
        if (id === state.current) { enter(); return; } // back to the picker
        state.profiles = state.profiles.filter((x) => x.id !== id); render();
      } catch (e) { fail(e); }
    },
  };
  window.IBProfile = actions;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.querySelector('.ibp-overlay')) close(); });

  const css = document.createElement('style');
  css.textContent = `
  .ibp-overlay { position: fixed; inset: 0; z-index: 1000; background: #f4f6fa; display: grid; place-items: center; overflow: auto; padding: 40px 16px; font-family: inherit; }
  .ibp-box { text-align: center; max-width: 760px; }
  .ibp-logo { width: 44px; height: 44px; margin: 0 auto 14px; border-radius: 12px; background: #2a5bd7; color: #fff; display: grid; place-items: center; font-weight: 700; }
  .ibp-box h1 { margin: 0 0 6px; font-size: 28px; color: #16181d; }
  .ibp-sub { margin: 0 0 26px; color: #5b6170; font-size: 14px; }
  .ibp-grid { display: flex; flex-wrap: wrap; justify-content: center; gap: 22px; margin-bottom: 26px; }
  .ibp-tile { width: 130px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .ibp-pick { border: 3px solid transparent; border-radius: 22px; padding: 0; background: none; cursor: pointer; line-height: 0; }
  .ibp-pick:hover, .ibp-pick:focus-visible { border-color: #2a5bd7; outline: none; }
  .ibp-tile.cur .ibp-pick { border-color: #c9d6f5; }
  .ibp-pick .ibp-av { border-radius: 18px; }
  .ibp-pick.add { width: 90px; height: 90px; border: 2px dashed #b8c0d0; border-radius: 22px; display: grid; place-items: center; font-size: 34px; color: #5b6170; line-height: 1; }
  .ibp-av { display: inline-grid; place-items: center; border-radius: 50%; color: #fff; font-weight: 700; flex-shrink: 0; letter-spacing: .02em; }
  .ibp-name { font-size: 14px; color: #2b2f38; font-weight: 600; word-break: break-word; }
  .ibp-you { display: inline-block; font-size: 10px; font-weight: 600; color: #2a5bd7; background: #e8eefc; border-radius: 6px; padding: 1px 5px; vertical-align: 1px; }
  .ibp-tools { display: flex; gap: 10px; }
  .ibp-form { display: flex; gap: 6px; } .ibp-form.col { flex-direction: column; width: 160px; }
  .ibp-form input { font: inherit; font-size: 14px; padding: 7px 9px; border: 1px solid #cfd5e1; border-radius: 8px; width: 100%; box-sizing: border-box; }
  .ibp-btn { font: inherit; font-size: 13px; font-weight: 600; padding: 8px 14px; border-radius: 9px; border: 1px solid #cfd5e1; background: #fff; color: #2b2f38; cursor: pointer; }
  .ibp-btn.primary { background: #2a5bd7; border-color: #2a5bd7; color: #fff; }
  .ibp-link { font: inherit; font-size: 12px; background: none; border: 0; color: #2a5bd7; cursor: pointer; padding: 2px; }
  .ibp-link.danger { color: #c23a3a; }
  .ibp-err { margin: -10px auto 18px; color: #c23a3a; background: #fbe6e6; border-radius: 8px; padding: 8px 12px; font-size: 13px; display: inline-block; }
  .ibp-note { margin-top: 22px; font-size: 12px; color: #8a90a0; }
  .ibp-close { position: fixed; top: 18px; right: 22px; font-size: 18px; background: none; border: 0; cursor: pointer; color: #5b6170; }
  .ibp-chip { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; font: inherit; font-size: 13px; padding: 4px 10px 4px 4px; border: 1px solid #dfe3ea; border-radius: 999px; background: #fff; cursor: pointer; color: #2b2f38; }
  .ibp-chip:hover { border-color: #2a5bd7; }
  .ibp-chip-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ibp-chip-sw { color: #2a5bd7; font-size: 12px; margin-left: auto; }`;
  document.head.appendChild(css);

  (async () => {
    try {
      const d = await api('/api/profiles');
      state.profiles = d.profiles; state.current = d.current;
      if (state.current) { fillChips(); resolveReady(currentProfile()); return; }
      state.blocking = true; render(); // nobody selected yet: ask first, load nothing
    } catch (e) {
      state.blocking = true; state.error = `Couldn’t load profiles: ${e.message}`; render();
    }
  })();
})();
