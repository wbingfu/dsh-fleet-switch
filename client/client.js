/**
 * dsh-fleet-switch browser client.
 * Registers a `settings.section` panel + a `shell.overlay` dock/top-tabs layer.
 * Devices are added via Host API; remote Web UI is opened in an iframe, defaulting to the
 * local same-origin proxy (/dsh-fleet-switch/proxy/<id>/) so the remote needs nothing installed.
 * The dock header has a collapse/expand button (» / «).
 */
window.__ModuleLoader__.load({
  id: 'dsh-fleet-switch',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const API = '/dsh-fleet-switch/api';
    const SECTION_ID = 'fleet-switch';
    const SECTION_LABEL = 'Fleet Switch';

    function requestJson(path, init) {
      return fetch(API + '/' + path, init).then(function (r) {
        return r.text().then(function (text) {
          let p = null;
          try { p = text ? JSON.parse(text) : null; } catch (e) {}
          if (!r.ok || !p || p.ok !== true) {
            if (p && p.error) throw new Error(String(p.error));
            if (r.status === 404) throw new Error('HTTP 404（接口不存在；宿主插件版本可能低于 v0.4.0，请重启 dsh web 或切换插件启用状态一次）');
            throw new Error('HTTP ' + r.status + (text ? ' · ' + String(text).slice(0, 120) : ''));
          }
          return p;
        });
      });
    }
    function get(path) { return requestJson(path); }
    function post(action, body) { return requestJson(action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); }

    const styles = {
      panel: { display: 'flex', flexDirection: 'column', gap: 12, padding: 4 },
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      input: { border: '1px solid var(--dsw-alias-border-l2, #d0d7de)', background: 'var(--dsw-alias-bg-layer-2, #fff)', color: 'var(--dsw-alias-label-primary, #111)', borderRadius: 6, padding: '6px 8px', fontSize: 13, minWidth: 180 },
      button: { border: '1px solid var(--dsw-alias-border-l2, #d0d7de)', background: 'var(--dsw-alias-bg-layer-3, #f6f8fa)', color: 'var(--dsw-alias-label-primary, #111)', borderRadius: 6, padding: '6px 10px', fontSize: 13, cursor: 'pointer' },
      card: { border: '1px solid var(--dsw-alias-border-l2, #d0d7de)', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 },
      hint: { fontSize: 12, opacity: 0.75 },
      err: { color: '#dc2626', fontSize: 12 },
    };

    const store = { listeners: [], current: { open: false, remote: null }, remotes: [] };
    function emit() { for (const fn of store.listeners) { try { fn(); } catch {} } }
    function setCurrent(next) { store.current = next; emit(); }
    function useStore() {
      const s = React.useState(0);
      React.useEffect(function () { const fn = function () { s[1](Date.now()); }; store.listeners.push(fn); return function () { store.listeners = store.listeners.filter(function (x) { return x !== fn; }); }; }, []);
      return store.current;
    }

    const appearance = { color: '', opacity: 0.9, width: 176, listeners: [] };
    try { appearance.color = window.localStorage.getItem('dsh-fleet-switch.bgColor') || ''; const o = Number(window.localStorage.getItem('dsh-fleet-switch.bgOpacity')); if (Number.isFinite(o) && o >= 0.15 && o <= 1) appearance.opacity = o; const w = Number(window.localStorage.getItem('dsh-fleet-switch.width')); if (Number.isFinite(w) && w >= 150 && w <= 280) appearance.width = w; } catch (e) {}
    function emitAppearance() { for (const fn of appearance.listeners) { try { fn(); } catch (e) {} } }
    function setAppearance(patch) {
      if ('color' in patch) appearance.color = patch.color || '';
      if ('opacity' in patch) appearance.opacity = Math.min(1, Math.max(0.15, Number(patch.opacity) || 0.9));
      if ('width' in patch) appearance.width = Math.min(280, Math.max(150, Math.round(Number(patch.width) || 176)));
      try { window.localStorage.setItem('dsh-fleet-switch.bgColor', appearance.color); window.localStorage.setItem('dsh-fleet-switch.bgOpacity', String(appearance.opacity)); window.localStorage.setItem('dsh-fleet-switch.width', String(appearance.width)); } catch (e) {}
      emitAppearance();
    }
    function useAppearance() {
      const s = React.useState(0);
      React.useEffect(function () { const fn = function () { s[1](Date.now()); }; appearance.listeners.push(fn); return function () { appearance.listeners = appearance.listeners.filter(function (x) { return x !== fn; }); }; }, []);
      return appearance;
    }
    function hexToRgba(hex, alpha) { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim()); if (!m) return null; const n = parseInt(m[1], 16); return 'rgba(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', ' + alpha + ')'; }
    function dockBackground(ap) { const pct = Math.round(ap.opacity * 100); if (ap.color) { const rgba = hexToRgba(ap.color, ap.opacity); if (rgba) return rgba; } return 'color-mix(in srgb, var(--dsw-alias-bg-layer-2, #ffffff) ' + pct + '%, transparent)'; }
    function versionLess(a, b) { const x = String(a || '').split(/[.-]/).map(function (n) { return parseInt(n, 10) || 0; }); const y = String(b || '').split(/[.-]/).map(function (n) { return parseInt(n, 10) || 0; }); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d !== 0) return d < 0; } return false; }

    function FleetSettings() {
      const dState = React.useState([]); const [remotes, setRemotes] = dState;
      const eState = React.useState(''); const [error, setError] = eState;
      const bState = React.useState(false); const [busy, setBusy] = bState;
      const nState = React.useState(''); const [name, setName] = nState;
      const oState = React.useState(''); const [origin, setOrigin] = oState;
      const tState = React.useState(''); const [token, setToken] = tState;
      const iState = React.useState(false); const [insecure, setInsecure] = iState;
      const sState = React.useState(''); const [serveToken, setServeToken] = sState;
      const gState = React.useState({ enabled: false, host: '127.0.0.1', port: 33181 }); const [gateway, setGateway] = gState;
      const pmState = React.useState(function () { try { return window.localStorage.getItem('dsh-fleet-switch.proxyMode') !== '0'; } catch (e) { return true; } }); const [proxyPref, setProxyPref] = pmState;
      const ap = useAppearance();
      const uState = React.useState({ checked: false, checking: false, current: '', latest: '', hasUpdate: false, error: '', message: '', autoUpdate: false, updating: false, releaseUrl: '' });
      const [updateInfo, setUpdateInfo] = uState;
      const hostOld = !!(updateInfo.current && versionLess(updateInfo.current, '0.4.0'));
      function load() {
        get('state').then(function (p) { setRemotes(p.remotes || []); if (p.gateway) setGateway(p.gateway); }).catch(function (e) { setError(String(e.message || e)); });
      }
      React.useEffect(function () { load(); checkUpdate(); const t = setInterval(load, 10000); return function () { clearInterval(t); }; }, []);
      function add(e) {
        e.preventDefault(); if (!origin.trim()) { setError('请输入远程地址'); return; }
        setBusy(true); setError('');
        post('add-remote', { name: name.trim(), origin: origin.trim(), token: token.trim(), insecure: insecure }).then(function () { setName(''); setOrigin(''); setToken(''); setInsecure(false); load(); }).catch(function (err) { setError(String(err.message || err)); }).finally(function () { setBusy(false); });
      }
      function remove(id) {
        if (!window.confirm('移除该远程设备？')) return;
        post('remove-remote', { id: id }).then(load).catch(function (err) { setError(String(err.message || err)); });
      }
      function toggleInsecure(r) {
        post('set-insecure', { id: r.id, insecure: !r.insecure }).then(load).catch(function (err) { setError(String(err.message || err)); });
      }
      function saveToken() {
        post('set-serve-token', { token: serveToken.trim() }).then(function () { setServeToken(''); load(); }).catch(function (err) { setError(String(err.message || err)); });
      }
      function saveGateway() {
        post('set-gateway', gateway).then(load).catch(function (err) { setError(String(err.message || err)); });
      }
      function checkUpdate() {
        setUpdateInfo(function (u) { return { ...u, checking: true, error: '', message: '' }; });
        get('update-check').then(function (p) { setUpdateInfo(function (u) { return { ...u, checked: true, checking: false, current: p.current, latest: p.latest, hasUpdate: p.hasUpdate, error: p.error || '', autoUpdate: p.autoUpdate === true, updating: p.updating === true, releaseUrl: p.releaseUrl || '' }; }); }).catch(function (e) { setUpdateInfo(function (u) { return { ...u, checking: false, checked: true, error: String(e.message || e) }; }); });
      }
      function applyUpdate() {
        if (!window.confirm('更新插件到最新版本？更新完成后会自动热重载，无需重启 DSH。')) return;
        setUpdateInfo(function (u) { return { ...u, updating: true, message: '', error: '' }; });
        post('update-apply', {}).then(function (p) { setUpdateInfo(function (u) { return { ...u, updating: false, message: p.message || '已更新', hasUpdate: false, latest: p.updatedTo || u.latest }; }); }).catch(function (e) { setUpdateInfo(function (u) { return { ...u, updating: false, error: String(e.message || e) }; }); });
      }
      function hotReload() {
        setUpdateInfo(function (u) { return { ...u, message: '正在热重载…', error: '' }; });
        post('hot-reload', {}).then(function (p) { setUpdateInfo(function (u) { return { ...u, message: p.scheduled ? '已触发热重载（无需重启 DSH）' : ('热重载失败：' + (p.error || '未知')) }; }); }).catch(function (e) { setUpdateInfo(function (u) { return { ...u, error: String(e.message || e) }; }); });
      }
      function toggleAutoUpdate(v) {
        setUpdateInfo(function (u) { return { ...u, autoUpdate: v }; });
        post('set-auto-update', { enabled: v }).catch(function (e) { setUpdateInfo(function (u) { return { ...u, autoUpdate: !v, error: String(e.message || e) }; }); });
      }
      return h('div', { style: styles.panel },
        h('div', { style: { fontWeight: 600, fontSize: 15 } }, SECTION_LABEL),
        error ? h('div', { style: styles.err }, error) : null,
        h('div', { style: styles.card },
          h('div', { style: { fontWeight: 600 } }, '添加远程设备'),
          h('div', { style: styles.row },
            h('input', { style: styles.input, value: name, placeholder: '名称（可选）', onChange: function (e) { setName(e.target.value); } }),
            h('input', { style: styles.input, value: origin, placeholder: 'http://192.168.x.x:3080', onChange: function (e) { setOrigin(e.target.value); } }),
            h('input', { style: styles.input, value: token, placeholder: '会话令牌（可选）', type: 'password', onChange: function (e) { setToken(e.target.value); } }),
            h('label', { style: styles.hint }, h('input', { type: 'checkbox', checked: insecure, onChange: function (e) { setInsecure(e.target.checked); } }), ' 忽略证书错误'),
            h('button', { style: styles.button, disabled: busy, onClick: add }, '添加并探活')),
          h('div', { style: styles.hint }, '远程设备需安装同级插件并设置共享令牌，才可读取会话/重启。')),
        h('div', { style: styles.card },
          h('div', { style: { fontWeight: 600 } }, '已连接设备'),
          remotes.length === 0 ? h('div', { style: styles.hint }, '暂无远程设备') : null,
          remotes.map(function (r) {
            return h('div', { key: r.id, style: styles.row },
              h('span', { style: { width: 10, height: 10, borderRadius: '50%', background: r.online ? '#22c55e' : '#9ca3af', display: 'inline-block' } }),
              h('strong', null, r.name || r.origin),
              h('span', { style: styles.hint }, r.origin + (r.hasToken ? ' · 已配令牌' : ' · 未配令牌')),
              h('button', { style: styles.button, onClick: function () { setCurrent({ open: true, remote: r }); } }, '切换'),
              h('button', { style: styles.button, onClick: function () { toggleInsecure(r); } }, r.insecure ? '已忽略证书' : '校验证书'),
              h('button', { style: styles.button, onClick: function () { remove(r.id); } }, '移除'));
          })),
        h('div', { style: styles.card },
          h('div', { style: { fontWeight: 600 } }, '本机对外服务'),
          h('div', { style: styles.row },
            h('input', { style: styles.input, type: 'password', placeholder: '设置/修改共享令牌（留空关闭）', value: serveToken, onChange: function (e) { setServeToken(e.target.value); } }),
            h('button', { style: styles.button, onClick: saveToken }, '保存令牌')),
          h('div', { style: styles.row },
            h('label', { style: styles.hint }, h('input', { type: 'checkbox', checked: !!gateway.enabled, onChange: function (e) { setGateway({ ...gateway, enabled: e.target.checked }); } }), ' 启用只读网关'),
            h('input', { style: styles.input, value: gateway.host, placeholder: '绑定地址（默认 127.0.0.1）', onChange: function (e) { setGateway({ ...gateway, host: e.target.value }); } }),
            h('input', { style: styles.input, value: String(gateway.port || 33181), placeholder: '端口', onChange: function (e) { setGateway({ ...gateway, port: Number(e.target.value) || 33181 }); } }),
            h('button', { style: styles.button, onClick: saveGateway }, '保存网关')),
          h('div', { style: styles.hint }, '网关仅暴露只读会话接口并要求令牌；默认关闭，建议保持 127.0.0.1。'),
          h('label', { style: styles.hint }, h('input', { type: 'checkbox', checked: proxyPref, onChange: function (e) { setProxyPref(e.target.checked); try { window.localStorage.setItem('dsh-fleet-switch.proxyMode', e.target.checked ? '1' : '0'); } catch (err) {} } }), ' 通过本地同源代理打开远程界面（远程装插件并填令牌即可）')),
        h('div', { style: styles.card },
          h('div', { style: { fontWeight: 600 } }, '侧栏外观'),
          h('div', { style: styles.row },
            h('label', { style: styles.hint }, '背景颜色'),
            h('input', { type: 'color', value: ap.color || '#ffffff', onChange: function (e) { setAppearance({ color: e.target.value }); }, style: { width: 44, height: 28, padding: 0, border: '1px solid var(--dsw-alias-border-l2, #d0d7de)', borderRadius: 4, background: 'transparent' } }),
            h('button', { style: styles.button, onClick: function () { setAppearance({ color: '' }); } }, '跟随主题')),
          h('div', { style: styles.row },
            h('label', { style: styles.hint }, '展开宽度'),
            h('input', { type: 'range', min: 150, max: 280, value: Math.round(ap.width || 176), onChange: function (e) { setAppearance({ width: Number(e.target.value) }); }, style: { width: 140 } }),
            h('span', { style: styles.hint }, String(Math.round(ap.width || 176)) + 'px')),
          h('div', { style: styles.row },
            h('label', { style: styles.hint }, '透明度'),
            h('input', { type: 'range', min: 15, max: 100, value: Math.round(ap.opacity * 100), onChange: function (e) { setAppearance({ opacity: Number(e.target.value) / 100 }); }, style: { width: 160 } }),
            h('span', { style: styles.hint }, String(Math.round(ap.opacity * 100)) + '%')),
          h('div', { style: styles.hint }, ap.color ? '当前使用自定义颜色；点“跟随主题”恢复默认主题色。半透明时带背景模糊。' : '当前跟随 DSH 主题色（浅色主题为白色半透明）；可用左侧颜色选择器自定义并调节透明度。')),
        h('div', { style: styles.card },
          h('div', { style: { fontWeight: 600 } }, '插件更新'),
          h('div', { style: styles.row },
            h('span', { style: styles.hint }, '当前 v' + (updateInfo.current || '') + (updateInfo.checked ? (updateInfo.error ? ' · 检查失败：' + updateInfo.error : (updateInfo.latest ? ' · 最新 v' + updateInfo.latest + (updateInfo.hasUpdate ? '（可更新）' : '（已是最新）') : '')) : '')),
            h('button', { style: styles.button, disabled: updateInfo.checking || updateInfo.updating, onClick: checkUpdate }, updateInfo.checking ? '检查中…' : '检查更新'),
            h('button', { style: styles.button, disabled: !updateInfo.hasUpdate || updateInfo.updating, onClick: applyUpdate }, updateInfo.updating ? '更新中…' : '立即更新'),
            h('button', { style: styles.button, disabled: hostOld || updateInfo.updating, title: hostOld ? '当前宿主版本过旧，没有热重载接口' : '热重载插件', onClick: hotReload }, '热重载')),
          h('label', { style: styles.hint }, h('input', { type: 'checkbox', checked: !!updateInfo.autoUpdate, onChange: function (e) { toggleAutoUpdate(e.target.checked); } }), ' 自动更新（插件启动后自动检查并更新，自动热重载，无需重启 DSH）'),
          hostOld ? h('div', { style: { fontSize: 12, color: '#b45309' } }, '当前宿主 v' + updateInfo.current + ' 低于 v0.4.0：请重启一次 dsh web，或在 DSH 插件管理里把 Fleet Switch 关闭再开启一次，让宿主加载磁盘上的新版本；之后更新即可自动热重载。') : null,
          updateInfo.message ? h('div', { style: { fontSize: 12, color: '#16a34a' } }, updateInfo.message) : null,
          updateInfo.error ? h('div', { style: styles.err }, updateInfo.error) : null)
      );
    }

    function Dock() {
      const cur = useStore();
      const [opened, setOpened] = React.useState([]);
      const [ticks, setTicks] = React.useState({});
      const [view, setView] = React.useState(function () {
        try {
          const v = window.localStorage.getItem('dsh-fleet-switch.view');
          if (v === 'hidden' || v === 'collapsed' || v === 'expanded') return v;
          if (window.localStorage.getItem('dsh-fleet-switch.collapsed') === '1') return 'collapsed';
          return window.innerWidth < 720 ? 'collapsed' : 'expanded';
        } catch (e) { return 'expanded'; }
      });
      const [narrow, setNarrow] = React.useState(function () { try { return window.innerWidth < 720; } catch (e) { return false; } });
      React.useEffect(function () { function onResize() { try { setNarrow(window.innerWidth < 720); } catch (e) {} } window.addEventListener('resize', onResize); return function () { window.removeEventListener('resize', onResize); }; }, []);
      const proxyMode = (function () { try { return window.localStorage.getItem('dsh-fleet-switch.proxyMode') !== '0'; } catch (e) { return true; } })();
      const ap = useAppearance();
      const bg = dockBackground(ap);
      function setViewPersist(nextView) {
        setView(nextView);
        try {
          window.localStorage.setItem('dsh-fleet-switch.view', nextView);
          window.localStorage.setItem('dsh-fleet-switch.collapsed', nextView === 'expanded' ? '0' : '1');
        } catch (e) {}
      }
      const s = React.useState([]); const [remotes, setRemotes] = s;
      const st = React.useState({}); const [statuses, setStatuses] = st;
      const collapsed = view === 'collapsed';
      const hidden = view === 'hidden';
      const panelW = hidden ? 0 : (collapsed ? 36 : Math.min(280, Math.max(150, Number(ap.width) || 176)));
      function addOpened(r) {
        if (!r || !r.id) return;
        setOpened(function (list) { if (list.some(function (x) { return x.id === r.id; })) return list; return list.concat([{ id: r.id, origin: r.origin, name: r.name || r.origin }]); });
      }
      React.useEffect(function () { if (cur.open && cur.remote) addOpened(cur.remote); }, [cur.open, cur.remote && cur.remote.id]);
      function refreshCurrent() {
        if (!cur.open || !cur.remote) return;
        setTicks(function (t) { const n = Object.assign({}, t); n[cur.remote.id] = (n[cur.remote.id] || 0) + 1; return n; });
      }
      React.useEffect(function () {
        let alive = true;
        function load() { get('state').then(function (p) { if (!alive) return; const list = p.remotes || []; setRemotes(list); const probes = list.map(function (r) { return get('remote-live?id=' + encodeURIComponent(r.id)).then(function (x) { return { id: r.id, ok: true, payload: x }; }).catch(function () { return { id: r.id, ok: false }; }); }); Promise.all(probes).then(function (rs) { const next = {}; rs.forEach(function (x) { next[x.id] = x; }); if (alive) setStatuses(next); }); }).catch(function () {}); }
        load(); const t = setInterval(load, 10000); return function () { alive = false; clearInterval(t); };
      }, []);
      const smallBtn = { border: '1px solid var(--dsw-alias-border-l2, #d0d7de)', background: 'var(--dsw-alias-bg-layer-3, #f6f8fa)', color: 'var(--dsw-alias-label-primary, #111)', borderRadius: 6, padding: '2px 5px', fontSize: 12, cursor: 'pointer', lineHeight: '18px', flexShrink: 0 };
      const frames = [];
      opened.forEach(function (item) {
        const active = !!(cur.open && cur.remote && cur.remote.id === item.id);
        const src = proxyMode ? (API.replace('/api', '') + '/proxy/' + encodeURIComponent(item.id) + '/') : item.origin;
        frames.push(h('iframe', { key: item.id + ':' + (ticks[item.id] || 0), src: src, title: item.name || item.origin, allow: 'clipboard-read; clipboard-write; fullscreen', style: { position: 'fixed', top: 28, left: 0, width: 'calc(100vw - ' + panelW + 'px)', height: 'calc(100vh - 28px)', border: 0, zIndex: 1, background: '#fff', display: active ? 'block' : 'none' } }));
      });
      if (cur.open && cur.remote) {
        frames.push(h('div', { key: 'device-banner', style: { position: 'fixed', top: 0, left: 0, width: 'calc(100vw - ' + panelW + 'px)', height: 28, zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 10px', boxSizing: 'border-box', fontSize: 12, color: '#fff', background: 'linear-gradient(90deg, #1d4ed8, #2563eb)', boxShadow: '0 1px 4px rgba(0,0,0,.25)' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
            h('span', { style: { width: 8, height: 8, borderRadius: '50%', background: '#4ade80', flex: '0 0 auto' } }),
            h('strong', { style: { whiteSpace: 'nowrap' } }, '当前设备：' + (cur.remote.name || cur.remote.origin)),
            h('span', { style: { opacity: 0.8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, cur.remote.origin)),
          h('button', { onClick: function () { setCurrent({ open: false, remote: null }); }, style: { border: '1px solid rgba(255,255,255,.55)', background: 'rgba(255,255,255,.16)', color: '#fff', borderRadius: 6, padding: '2px 8px', fontSize: 12, lineHeight: '18px', cursor: 'pointer', whiteSpace: 'nowrap', flex: '0 0 auto' } }, '返回本机')));
      }
      const dockStyle = { position: 'fixed', top: 0, right: 0, width: panelW, height: '100vh', zIndex: 10, background: bg, backdropFilter: 'blur(14px) saturate(1.15)', WebkitBackdropFilter: 'blur(14px) saturate(1.15)', color: 'var(--dsw-alias-label-primary, #0f1115)', borderLeft: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))', boxShadow: '-8px 0 24px rgba(0,0,0,0.08)', display: 'flex', flexDirection: 'column', padding: collapsed ? 3 : 8, gap: 8, boxSizing: 'border-box', transition: 'width .15s' };
      if (narrow) {
        Object.assign(dockStyle, { top: 56, height: 'auto', maxHeight: collapsed ? '40vh' : '35vh', borderTop: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))', borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))', borderRight: 0, borderRadius: '10px 0 0 10px', boxShadow: '-4px 0 14px rgba(0,0,0,0.12)', overflowY: 'auto', overscrollBehavior: 'contain' });
      }
      if (!hidden) {
        frames.push(h('div', { key: 'dock', style: dockStyle },
          collapsed
            ? h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, flex: narrow ? '0 0 auto' : '1 1 auto', minHeight: 0, overflowY: narrow ? 'visible' : 'auto' } },
                h('button', { style: smallBtn, title: '展开', onClick: function () { setViewPersist('expanded'); } }, '«'),
                cur.open ? h('button', { style: smallBtn, title: '刷新远程', onClick: refreshCurrent }, '⟳') : null,
                h('button', { title: '本机' + (!cur.open ? ' · 当前' : ''), style: { ...smallBtn, width: '100%', padding: '3px 0', fontSize: 11, fontWeight: !cur.open ? 700 : 400, background: !cur.open ? '#2563eb' : undefined, color: !cur.open ? '#fff' : undefined }, onClick: function () { setCurrent({ open: false, remote: null }); } }, '本机'),
                remotes.map(function (r) {
                  const isCur = !!(cur.open && cur.remote && cur.remote.id === r.id);
                  const label = Array.from(String(r.name || r.origin)).slice(0, 2).join('');
                  const stt = statuses[r.id];
                  const online = r.online !== false;
                  const busy = stt && stt.ok && stt.payload && stt.payload.busy;
                  return h('button', { key: r.id, title: (r.name || r.origin) + (isCur ? ' · 当前' : '') + (busy ? ' · 运行中' : (online ? ' · 空闲' : ' · 离线')), style: { ...smallBtn, width: '100%', padding: '3px 0', fontSize: 11, fontWeight: isCur ? 700 : 400, background: isCur ? '#2563eb' : undefined, color: isCur ? '#fff' : undefined, borderColor: !online ? '#9ca3af' : undefined }, onClick: function () { addOpened(r); setCurrent({ open: true, remote: r }); }, onMouseEnter: function () { addOpened(r); } }, label);
                }))
            : h('div', null,
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, gap: 4, minWidth: 0 } },
                  h('span', { style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, fontSize: 12 } }, 'Fleet Switch'),
                  h('div', { style: { display: 'flex', gap: 3, flex: '0 0 auto' } },
                    cur.open ? h('button', { style: smallBtn, title: '刷新远程', onClick: refreshCurrent }, '⟳') : null,
                    h('button', { style: smallBtn, title: '折叠', onClick: function () { setViewPersist('collapsed'); } }, '»'),
                    h('button', { style: smallBtn, title: '隐藏侧栏', onClick: function () { setViewPersist('hidden'); } }, '隐藏'))),
                cur.open && cur.remote ? h('div', { style: { fontSize: 11, fontWeight: 600, color: '#2563eb', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, '当前：' + (cur.remote.name || cur.remote.origin)) : null,
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto' } },
                  h('button', { style: { ...styles.button, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, onClick: function () { setCurrent({ open: false, remote: null }); if (narrow) setViewPersist('collapsed'); } }, '本机'),
                  remotes.map(function (r) {
                    const stt = statuses[r.id];
                    const online = r.online !== false;
                    const busy = stt && stt.ok && stt.payload && stt.payload.busy;
                    const isCur = !!(cur.open && cur.remote && cur.remote.id === r.id);
                    return h('button', { key: r.id, style: { ...styles.button, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', borderColor: isCur ? '#1d4ed8' : undefined, background: isCur ? '#2563eb' : undefined, color: isCur ? '#fff' : undefined, fontWeight: isCur ? 600 : undefined }, onClick: function () { addOpened(r); setCurrent({ open: true, remote: r }); if (narrow) setViewPersist('collapsed'); }, onMouseEnter: function () { addOpened(r); } },
                      h('span', { style: { display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: !online ? '#9ca3af' : busy ? '#eab308' : '#22c55e', marginRight: 6 } }),
                      (r.name || r.origin) + (isCur ? ' · 当前' : ''), busy ? ' · 运行中' : (online ? ' · 空闲' : ' · 离线'));
                  })))
        ));
      } else {
        frames.push(h('button', { key: 'show', title: '显示 Fleet Switch 侧栏', onClick: function () { setViewPersist(narrow ? 'collapsed' : 'expanded'); }, style: { position: 'fixed', right: 0, top: '40%', zIndex: 20, writingMode: 'vertical-rl', background: bg, backdropFilter: 'blur(14px) saturate(1.15)', WebkitBackdropFilter: 'blur(14px) saturate(1.15)', color: 'var(--dsw-alias-label-primary, #0f1115)', border: '1px solid var(--dsw-alias-border-l2, #d0d7de)', borderRight: 0, borderRadius: '8px 0 0 8px', padding: '10px 4px', fontSize: 11, letterSpacing: 1, cursor: 'pointer' } }, 'Fleet Switch'));
      }
      return h('div', null, frames);
    }

    function apply(ctx) {
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({ name: 'settings.section', id: SECTION_ID, order: 31, label: function () { return SECTION_LABEL; } }, function () { return h(FleetSettings); });
      });
      let embedded = false;
      try { embedded = window.self !== window.top; } catch (e) { embedded = true; }
      if (!embedded) {
        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register({ name: 'shell.overlay', id: 'fleet-switch-dock', order: 6, label: function () { return SECTION_LABEL; } }, function () { return h(Dock); });
        });
      }
    }
    return { name: 'dsh-fleet-switch', inject: ['slots'], apply };
  },
});
