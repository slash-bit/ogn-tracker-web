// Site group filter (SkySignals fork, slash-bit/ogn-tracker-web).
//
// A trip map such as /brazil2027/ belongs to one site on the airspacearound.me.uk
// buddy-groups API (contract api-buddy-groups.yaml in SRD860-SkySignals-ecosystem).
// Group admins publish their SkySignals Buddies group to the site with a PIN.
// Here a viewer picks a group, enters its PIN, and gets a "Group" filter that
// shows only that group's pilots, labelled with the names from the group.
//
// Everything else on the map stays public, as upstream shows it: the PIN only
// unlocks the filter. The unlocked group is kept in localStorage per site; the
// PIN itself is never stored. To pick up changes the organiser publishes later,
// unlock again ("Change group…").
//
// The site comes from ?site= in the URL, otherwise OGN_GROUP_SITE in conf.php
// (passed through the brandConf JSON island). No site means no group UI.

const API = '/ognfeed/v1/groups';
const SITE_RE = /^[a-z0-9-]{2,24}$/;
const ID_RE = /^[0-9a-f]{16}$/;

let ctx = null;
let site = '';
let group = null;          // { id, name, version, members: [{ id, name }] }
let namesByHex = new Map(); // lowercase 6-hex -> pilot name

function readSite() {
  const fromUrl = (new URLSearchParams(location.search).get('site') || '').trim().toLowerCase();
  if (SITE_RE.test(fromUrl)) return fromUrl;
  try {
    const conf = JSON.parse(document.getElementById('brandConf')?.textContent || '{}');
    const s = String(conf.groupSite || '').trim().toLowerCase();
    if (SITE_RE.test(s)) return s;
  } catch (e) {}
  return '';
}

function storageKey() { return 'siteGroup.' + site; }

function setGroup(g) {
  group = g;
  namesByHex = new Map();
  for (const m of (g?.members || [])) {
    const hex = String(m.id || '').toLowerCase();
    if (/^[0-9a-f]{6}$/.test(hex)) namesByHex.set(hex, String(m.name || '').trim());
  }
  try {
    if (g) localStorage.setItem(storageKey(), JSON.stringify(g));
    else localStorage.removeItem(storageKey());
  } catch (e) {}
  syncUi();
}

function loadSaved() {
  try {
    const g = JSON.parse(localStorage.getItem(storageKey()) || 'null');
    if (g && ID_RE.test(g.id) && Array.isArray(g.members)) setGroup(g);
  } catch (e) {}
}

function hexOf(a) {
  const key = ctx?.deviceGroupKey ? ctx.deviceGroupKey(a) : '';
  return key.startsWith('hex:') ? key.slice(4) : '';
}

/** True when a group is unlocked and its checkbox is ticked. */
export function siteGroupFilterActive() {
  return !!group && !!document.querySelector('#type input[type="checkbox"][value="group"]')?.checked;
}

/** True when the aircraft is one of the unlocked group's pilots. */
export function siteGroupHas(a) {
  const hex = hexOf(a);
  return !!hex && namesByHex.has(hex);
}

/** The group's name for this aircraft, or '' when it isn't a member. */
export function siteGroupName(a) {
  if (!group) return '';
  const hex = hexOf(a);
  return (hex && namesByHex.get(hex)) || '';
}

async function api(path, options) {
  const res = await fetch(API + path, { cache: 'no-store', ...options });
  let body = null;
  try { body = await res.json(); } catch (e) {}
  return { status: res.status, body: body || {} };
}

function errorText(status, body) {
  const code = body?.error || '';
  if (code === 'bad_pin') return 'Wrong PIN.';
  if (code === 'rate_limited' || status === 429) return 'Too many wrong PINs. Try again in 15 minutes.';
  if (code === 'not_found' || status === 404) return 'That group is no longer published.';
  return 'Could not reach the server. Try again.';
}

function syncUi() {
  const option = document.getElementById('siteGroupOption');
  const label = document.getElementById('siteGroupLabel');
  const btn = document.getElementById('siteGroupBtn');
  const mapBtn = document.getElementById('siteGroupMapBtn');
  if (mapBtn) {
    mapBtn.hidden = !site;
    const on = siteGroupFilterActive();
    mapBtn.classList.toggle('active', on);
    mapBtn.title = !group ? 'Group filter' : (on ? `Showing ${group.name}` : `Group: ${group.name} (showing everyone)`);
    mapBtn.setAttribute('aria-label', mapBtn.title);
  }
  if (!option || !btn) return;
  btn.hidden = !site;
  btn.textContent = group ? 'Change group…' : 'Group PIN…';
  option.hidden = !group;
  if (label) label.textContent = group ? `Group: ${group.name}` : 'Group';
  if (!group) {
    const cb = option.querySelector('input');
    if (cb) cb.checked = false;
  }
}

function buildDialog() {
  const dlg = document.createElement('dialog');
  dlg.id = 'siteGroupDialog';
  dlg.className = 'site-group-dialog';
  dlg.innerHTML = `
    <form method="dialog" class="site-group-form">
      <h2>Group filter</h2>
      <p class="site-group-note">Choose your group and enter the PIN its organiser gave you. The map then
        offers a <strong>Group</strong> filter that shows only your group's pilots. Everyone else stays visible
        without it.</p>
      <div class="site-group-pick"><span>Group</span><div id="siteGroupList" class="site-group-list" role="radiogroup" aria-label="Group"></div></div>
      <label>PIN <input id="siteGroupPin" type="password" inputmode="numeric" pattern="[0-9]{4,8}"
        minlength="4" maxlength="8" autocomplete="off" required></label>
      <p id="siteGroupError" class="site-group-error" role="alert"></p>
      <div class="site-group-actions">
        <button type="button" id="siteGroupToggle" class="unit-btn"></button>
        <button type="button" id="siteGroupForget" class="unit-btn">Forget group</button>
        <button type="button" id="siteGroupCancel" class="unit-btn">Cancel</button>
        <button type="submit" id="siteGroupUnlock" class="unit-btn active">Unlock</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const err = dlg.querySelector('#siteGroupError');
  dlg.querySelector('#siteGroupCancel').addEventListener('click', () => dlg.close());
  dlg.querySelector('#siteGroupToggle').addEventListener('click', () => {
    setFilter(!siteGroupFilterActive());
    dlg.close();
  });
  dlg.querySelector('#siteGroupForget').addEventListener('click', () => {
    setGroup(null);
    ctx?.onChange?.();
    dlg.close();
  });
  dlg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = dlg.dataset.groupId || '';
    const pin = dlg.querySelector('#siteGroupPin').value.trim();
    if (!ID_RE.test(id) || !/^[0-9]{4,8}$/.test(pin)) { err.textContent = 'Choose a group and enter its 4–8 digit PIN.'; return; }
    err.textContent = 'Checking…';
    try {
      const { status, body } = await api(`/${id}/unlock`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
      });
      if (status !== 200 || !body.group) { err.textContent = errorText(status, body); return; }
      const g = body.group;
      setGroup({ id: g.id, name: g.name, version: g.version, members: g.members || [] });
      setFilter(true);
      dlg.close();
      ctx?.showToast?.(`Showing ${g.name}: ${namesByHex.size} tracker${namesByHex.size === 1 ? '' : 's'}`);
    } catch (e2) {
      err.textContent = errorText(0, null);
    }
  });
  return dlg;
}

/** Turn the group filter on or off, as if its checkbox were clicked. */
function setFilter(on) {
  const boxes = [...document.querySelectorAll('#type input[type="checkbox"]')];
  const cb = boxes.find(b => b.value === 'group');
  const all = boxes.find(b => b.value === 'all');
  if (!cb) return;
  cb.checked = !!on && !!group;
  if (cb.checked && all) all.checked = false;
  if (!cb.checked && all && !boxes.some(b => b.value !== 'all' && b.checked)) all.checked = true;
  syncUi();
  ctx?.onChange?.();
}

async function openDialog() {
  const dlg = document.getElementById('siteGroupDialog') || buildDialog();
  const list = dlg.querySelector('#siteGroupList');
  const err = dlg.querySelector('#siteGroupError');
  dlg.querySelector('#siteGroupPin').value = '';
  dlg.querySelector('#siteGroupForget').hidden = !group;
  const toggle = dlg.querySelector('#siteGroupToggle');
  toggle.hidden = !group;
  if (group) toggle.textContent = siteGroupFilterActive() ? 'Show everyone' : `Show only ${group.name}`;
  err.textContent = 'Loading groups…';
  list.innerHTML = '';
  dlg.dataset.groupId = '';
  dlg.showModal();
  try {
    const { status, body } = await api(`?site=${encodeURIComponent(site)}`);
    const groups = status === 200 && Array.isArray(body.groups) ? body.groups : null;
    if (!groups) { err.textContent = status === 404 ? 'This trip has ended.' : errorText(status, body); return; }
    if (!groups.length) { err.textContent = 'No groups are published for this trip yet.'; return; }
    // Tappable buttons rather than a native <select>: on some phones the
    // page's touch handlers keep a select inside the dialog from opening.
    const choose = (id) => {
      dlg.dataset.groupId = id;
      for (const b of list.children) {
        const on = b.dataset.id === id;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    };
    for (const g of groups) {
      if (!ID_RE.test(g.id)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'unit-btn site-group-choice';
      b.dataset.id = g.id;
      b.setAttribute('role', 'radio');
      b.textContent = `${g.name} · ${g.memberCount} ${g.memberCount === 1 ? 'tracker' : 'trackers'}`;
      b.addEventListener('click', () => { choose(g.id); dlg.querySelector('#siteGroupPin').focus(); });
      list.appendChild(b);
    }
    choose(group && groups.some(g => g.id === group.id) ? group.id : (groups.length === 1 ? groups[0].id : ''));
    err.textContent = '';
  } catch (e) {
    err.textContent = errorText(0, null);
  }
}

export function initSiteGroup(c) {
  ctx = c;
  site = readSite();
  if (!site) { syncUi(); return; }
  loadSaved();
  syncUi();
  document.getElementById('siteGroupBtn')?.addEventListener('click', openDialog);
  document.getElementById('siteGroupMapBtn')?.addEventListener('click', openDialog);
  // Keep the map button's state in step when the checkbox is used in the list.
  document.getElementById('type')?.addEventListener('change', () => setTimeout(syncUi, 0));
}

