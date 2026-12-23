/**
 * 晓山青 · 后台前端。
 *
 * 无框架、无 CDN、无构建：后台一共三个视图，引 React 的收益抵不上依赖负担。
 * 口令存 sessionStorage，关标签页即失效；所有数据请求都带 Bearer，
 * 页面本身是空壳，拿不到口令就打不开任何数据。
 */
(() => {
  'use strict';

  const TOKEN_KEY = 'mossy.admin.token';
  const COLUMN_FIELDS = [
    'id',
    'name',
    'area',
    'elevation',
    'lat',
    'lon',
    'difficulty',
    'published',
    'sortOrder',
    'updatedAt'
  ];

  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let mountains = [];

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const fmtPct = (v) => (v == null ? '—' : `${(Number(v) * 100).toFixed(1)}%`);
  const fmtNum = (v) => (v == null ? '—' : Number(v).toFixed(4));

  let toastTimer = 0;
  function toast(msg, kind = 'ok') {
    const node = $('#toast');
    node.textContent = msg;
    node.className = `toast${kind === 'err' ? ' is-err' : ''}`;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.hidden = true;
    }, 2600);
  }

  async function api(path, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, Object.assign({}, options, { headers }));
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { message: text };
    }
    if (!res.ok) {
      if (res.status === 401) logout();
      throw new Error((data && data.message) || `HTTP ${res.status}`);
    }
    return data;
  }

  /* ---------------- 登录闸门 ---------------- */

  function enter() {
    $('#gate').hidden = true;
    $('#app').hidden = false;
  }

  function logout() {
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    $('#app').hidden = true;
    $('#gate').hidden = false;
    $('#token').value = '';
  }

  /* ---------------- 看板 ---------------- */

  async function renderDashboard() {
    const view = $('#view');
    view.innerHTML = '<p class="empty">读取中…</p>';
    const data = await api('/api/admin/stats');
    const fb = data.feedback || {};
    const modes = fb.modes || [];

    const modeRows = modes.length
      ? modes
          .map(
            (m) => `<tr>
              <td>${esc(m.mode)}</td>
              <td>${m.samples}</td>
              <td>${m.hits}</td>
              <td>${fmtPct(m.hitRate)}</td>
              <td>${fmtNum(m.brier)}</td>
            </tr>`
          )
          .join('')
      : '<tr><td colspan="5" class="empty">还没有反馈样本</td></tr>';

    const dateRows = (data.byDate || []).length
      ? data.byDate.map((d) => `<tr><td>${esc(d.date)}</td><td>${d.n}</td></tr>`).join('')
      : '<tr><td colspan="2" class="empty">还没有数据</td></tr>';

    view.innerHTML = `
      <div class="cards">
        <div class="card"><div class="card__label">山峰</div><div class="card__value">${data.mountains.total}</div><div class="card__sub">已上架 ${data.mountains.published}</div></div>
        <div class="card"><div class="card__label">反馈样本</div><div class="card__value">${fb.total ?? 0}</div><div class="card__sub">命中 ${fb.hits ?? 0}</div></div>
        <div class="card"><div class="card__label">命中率</div><div class="card__value">${fmtPct(fb.hitRate)}</div><div class="card__sub">判据成立的比例</div></div>
        <div class="card"><div class="card__label">Brier</div><div class="card__value">${fmtNum(fb.brier)}</div><div class="card__sub">越小越准</div></div>
      </div>

      <div class="section">
        <div class="section__head"><h2>按模式</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>模式</th><th>样本</th><th>命中</th><th>命中率</th><th>Brier</th></tr></thead>
            <tbody>${modeRows}</tbody>
          </table>
        </div>
      </div>

      <div class="section">
        <div class="section__head"><h2>最近有样本的日期</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>日期</th><th>样本数</th></tr></thead>
            <tbody>${dateRows}</tbody>
          </table>
        </div>
      </div>`;
  }

  /* ---------------- 山峰 ---------------- */

  function splitPayload(m) {
    const extra = {};
    for (const [k, v] of Object.entries(m)) {
      if (!COLUMN_FIELDS.includes(k)) extra[k] = v;
    }
    return extra;
  }

  async function renderMountains() {
    const view = $('#view');
    view.innerHTML = '<p class="empty">读取中…</p>';
    const data = await api('/api/admin/mountains');
    mountains = data.mountains || [];

    const rows = mountains.length
      ? mountains
          .map(
            (m) => `<tr>
              <td><code>${esc(m.id)}</code></td>
              <td>${esc(m.name)}</td>
              <td>${esc(m.area || '—')}</td>
              <td>${m.elevation ?? '—'}</td>
              <td>${m.difficulty ?? '—'}</td>
              <td>${m.sortOrder ?? 0}</td>
              <td><span class="pill ${m.published ? 'pill--on' : 'pill--off'}">${m.published ? '已上架' : '未上架'}</span></td>
              <td>
                <button class="btn btn--sm" data-edit="${esc(m.id)}">编辑</button>
                <button class="btn btn--sm btn--ghost" data-del="${esc(m.id)}">下架</button>
              </td>
            </tr>`
          )
          .join('')
      : '<tr><td colspan="8" class="empty">还没有数据，点「新建」，或先跑 worker/scripts/import-mountains.mjs</td></tr>';

    view.innerHTML = `
      <div class="section">
        <div class="section__head">
          <h2>山峰（${mountains.length}）</h2>
          <button class="btn btn--primary btn--sm" data-new="1">新建</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>id</th><th>名称</th><th>区域</th><th>海拔</th><th>难度</th><th>排序</th><th>状态</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  function openEditor(m) {
    const dialog = $('#editor');
    const form = $('#editorForm');
    form.reset();
    $('#editorErr').textContent = '';
    $('#editorTitle').textContent = m ? `编辑：${m.name}` : '新建山峰';

    if (m) {
      form.elements.id.value = m.id;
      form.elements.id.readOnly = true;
      form.elements.name.value = m.name || '';
      form.elements.area.value = m.area || '';
      form.elements.elevation.value = m.elevation ?? '';
      form.elements.lat.value = m.lat ?? '';
      form.elements.lon.value = m.lon ?? '';
      form.elements.difficulty.value = m.difficulty ?? '';
      form.elements.sortOrder.value = m.sortOrder ?? 0;
      form.elements.published.checked = !!m.published;
      form.elements.payload.value = JSON.stringify(splitPayload(m), null, 2);
    } else {
      form.elements.id.readOnly = false;
      form.elements.published.checked = true;
      form.elements.sortOrder.value = 0;
      form.elements.payload.value = JSON.stringify(
        { valleyElevation: 60, tags: [], desc: '', season: '' },
        null,
        2
      );
    }
    dialog.showModal();
  }

  async function saveMountain(form) {
    const fd = new FormData(form);
    const id = String(fd.get('id') || '').trim();

    let payload = {};
    const raw = String(fd.get('payload') || '').trim();
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new Error('附加字段不是合法 JSON');
      }
    }

    const num = (v) => (v === '' || v == null ? null : Number(v));
    const body = {
      id,
      name: fd.get('name'),
      area: fd.get('area'),
      elevation: num(fd.get('elevation')),
      lat: num(fd.get('lat')),
      lon: num(fd.get('lon')),
      difficulty: num(fd.get('difficulty')),
      sortOrder: num(fd.get('sortOrder')) ?? 0,
      published: fd.get('published') === 'on',
      payload
    };

    await api(`/api/admin/mountains/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  }

  /* ---------------- 反馈样本 ---------------- */

  async function renderFeedback() {
    const view = $('#view');
    view.innerHTML = '<p class="empty">读取中…</p>';
    const data = await api('/api/admin/feedback?limit=100');
    const items = data.items || [];

    const rows = items.length
      ? items
          .map(
            (r) => `<tr>
              <td>${esc(r.date)}</td>
              <td><code>${esc(r.mountainId)}</code></td>
              <td>${esc(r.mode)}</td>
              <td>${r.predicted}%</td>
              <td><span class="pill ${r.observed ? 'pill--on' : 'pill--off'}">${r.observed ? '成立' : '未成立'}</span></td>
              <td>${esc(r.source)}</td>
              <td>${esc(r.receivedAt)}</td>
            </tr>`
          )
          .join('')
      : '<tr><td colspan="7" class="empty">还没有样本。App 里点「看到了 / 白跑一趟」后会上报</td></tr>';

    view.innerHTML = `
      <div class="section">
        <div class="section__head"><h2>最近 ${items.length} 条（最多 100）</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>日期</th><th>山峰</th><th>模式</th><th>预测</th><th>实际</th><th>来源</th><th>收到时间</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  /* ---------------- 路由 ---------------- */

  const VIEWS = { dashboard: renderDashboard, mountains: renderMountains, feedback: renderFeedback };

  async function navigate(name) {
    for (const btn of document.querySelectorAll('[data-nav]')) {
      btn.classList.toggle('is-active', btn.dataset.nav === name);
    }
    try {
      await VIEWS[name]();
    } catch (err) {
      $('#view').innerHTML = `<p class="empty">读取失败：${esc(err.message)}</p>`;
    }
  }

  /* ---------------- 事件绑定 ---------------- */

  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = $('#token').value.trim();
    if (!value) return;
    token = value;
    try {
      await api('/api/admin/stats');
      sessionStorage.setItem(TOKEN_KEY, token);
      $('#loginErr').textContent = '';
      enter();
      navigate('dashboard');
    } catch (err) {
      token = '';
      $('#loginErr').textContent = err.message;
    }
  });

  $('#logout').addEventListener('click', () => logout());

  document.querySelector('.tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-nav]');
    if (btn) navigate(btn.dataset.nav);
  });

  $('#editorCancel').addEventListener('click', () => $('#editor').close());

  $('#editorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#editorErr').textContent = '';
    try {
      await saveMountain(e.target);
      $('#editor').close();
      toast('已保存');
      await renderMountains();
    } catch (err) {
      $('#editorErr').textContent = err.message;
    }
  });

  $('#view').addEventListener('click', async (e) => {
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const m = mountains.find((x) => x.id === edit.dataset.edit);
      if (m) openEditor(m);
      return;
    }
    if (e.target.closest('[data-new]')) {
      openEditor(null);
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const id = del.dataset.del;
      if (!confirm(`下架「${id}」？App 里将不再显示，数据保留。`)) return;
      try {
        await api(`/api/admin/mountains/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('已下架');
        await renderMountains();
      } catch (err) {
        toast(err.message, 'err');
      }
    }
  });

  /* ---------------- 启动 ---------------- */

  if (token) {
    enter();
    navigate('dashboard');
  } else {
    $('#gate').hidden = false;
  }
})();