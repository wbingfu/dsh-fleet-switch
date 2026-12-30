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

    function get(path) {
      return fetch(API + '/' + path).then(function (r) { return r.json().catch(function () { return null; }); }).then(function (p) {
        if (!p || p.ok !== true) throw new Error((p && p.error) ? p.error : 'HTTP error');
        return p;
      });
    }
    function post(action, body) {
      return fetch(API + '/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(function (r) { return r.json().catch(function () { return null; }); }).then(function (p) {
        if (!p || p.ok !== true) throw new Error((p && p.error) ? p.error : 'HTTP error');
        return p;
      });
    }

    const styles = {
      panel: { display: 'flex', flexDirection: 'column', gap: 12, padding: 4 },
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      input: { border: '1px solid var(--dsw-alias-border-primary, #d0d7de)', background: 'var(--dsw-alias-bg-primary, #fff)', color: 'var(--dsw-alias-label-primary, #111)', borderRadius: 6, padding: '6px 8px', fontSize: 13, minWidth: 180 },
      button: { border: '1px solid var(--dsw-alias-border-primary, #d0d7de)', background: 'var(--dsw-alias-bg-secondary, #f6f8fa)', color: 'var(--dsw-alias-label-primary, #111)', borderRadius: 6, padding: '6px 10px', fontSize: 13, cursor: 'pointer' },
      card: { border: '1px solid var(--dsw-alias-border-primary, #d0d7de)', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 },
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
      function load() {
        get('state').then(function (p) { setRemotes(p.remotes || []); if (p.gateway) setGateway(p.gateway); }).catch(function (e) { setError(String(e.message || e)); });
      }
      React.useEffect(function () { load(); const t = setInterval(load, 10000); return function () { clearInterval(t); }; }, []);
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
          h('label', { style: styles.hint }, h('input', { type: 'checkbox', checked: proxyPref, onChange: function (e) { setProxyPref(e.target.checked); try { window.localStorage.setItem('dsh-fleet-switch.proxyMode', e.target.checked ? '1' : '0'); } catch (err) {} } }), ' 通过本地同源代理打开远程界面（远程装插件并填令牌即可）')));
    }

    function Dock() {
      const cur = useStore();
      const [refreshTick, setRefreshTick] = React.useState(0);
      const [view, setView] = React.useState(function () {
        try {
          const v = window.localStorage.getItem('dsh-fleet-switch.view');
          if (v === 'hidden' || v === 'collapsed' || v === 'expanded') return v;
          return window.localStorage.getItem('dsh-fleet-switch.collapsed') === '1' ? 'collapsed' : 'expanded';
        } catch (e) { return 'expanded'; }
      });
      const proxyMode = (function () { try { return window.localStorage.getItem('dsh-fleet-switch.proxyMode') !== '0'; } catch (e) { return true; } })();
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
      const panelW = hidden ? 0 : (collapsed ? 36 : 220);
      React.useEffect(function () {
        let alive = true;
        function load() { get('state').then(function (p) { if (!alive) return; const list = p.remotes || []; setRemotes(list); const probes = list.map(function (r) { return get('remote-live?id=' + encodeURIComponent(r.id)).then(function (x) { return { id: r.id, ok: true, payload: x }; }).catch(function () { return { id: r.id, ok: false }; }); }); Promise.all(probes).then(function (rs) { const next = {}; rs.forEach(function (x) { next[x.id] = x; }); if (alive) setStatuses(next); }); }).catch(function () {}); }
        load(); const t = setInterval(load, 5000); return function () { alive = false; clearInterval(t); };
      }, []);
      const smallBtn = { border: '1px solid var(--dsw-alias-border-primary, #d0d7de)', background: 'var(--dsw-alias-bg-secondary, #f6f8fa)', color: 'var(--dsw-alias-label-primary, #111)', borderRadius: 6, padding: '2px 6px', fontSize: 12, cursor: 'pointer', lineHeight: '18px' };
      const frames = [];
      if (cur.open && cur.remote) {
        const src = proxyMode ? (API.replace('/api', '') + '/proxy/' + encodeURIComponent(cur.remote.id) + '/') : cur.remote.origin;
        frames.push(h('iframe', { key: cur.remote.origin + ':' + refreshTick, src: src, title: cur.remote.name || cur.remote.origin, allow: 'clipboard-read; clipboard-write; fullscreen', style: { position: 'fixed', top: 0, left: 0, width: 'calc(100vw - ' + panelW + 'px)', height: '100vh', border: 0, zIndex: 1, background: '#fff' } }));
      }
      if (!hidden) {
        frames.push(h('div', { key: 'dock', style: { position: 'fixed', top: 0, right: 0, width: panelW, height: '100vh', zIndex: 10, background: 'var(--dsw-alias-bg-primary, #101318)', borderLeft: '1px solid rgba(0,0,0,.15)', display: 'flex', flexDirection: 'column', padding: collapsed ? 3 : 8, gap: 8, boxSizing: 'border-box', transition: 'width .15s' } },
          collapsed
            ? h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 } },
                h('button', { style: smallBtn, title: '展开', onClick: function () { setViewPersist('expanded'); } }, '«'),
                cur.open ? h('button', { style: smallBtn, title: '刷新远程', onClick: function () { setRefreshTick(function (n) { return n + 1; }); } }, '⟳') : null)
            : h('div', null,
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, gap: 4 } },
                  h('span', { style: { whiteSpace: 'nowrap' } }, 'Fleet Switch'),
                  h('div', { style: { display: 'flex', gap: 4 } },
                    cur.open ? h('button', { style: smallBtn, title: '刷新远程', onClick: function () { setRefreshTick(function (n) { return n + 1; }); } }, '⟳') : null,
                    h('button', { style: smallBtn, title: '折叠', onClick: function () { setViewPersist('collapsed'); } }, '»'),
                    h('button', { style: smallBtn, title: '隐藏侧栏', onClick: function () { setViewPersist('hidden'); } }, '隐藏'))),
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto' } },
                  h('button', { style: { ...styles.button, textAlign: 'left' }, onClick: function () { setCurrent({ open: false, remote: null }); } }, '本机'),
                  remotes.map(function (r) {
                    const stt = statuses[r.id];
                    const online = r.online !== false;
                    const busy = stt && stt.ok && stt.payload && stt.payload.busy;
                    return h('button', { key: r.id, style: { ...styles.button, textAlign: 'left', borderColor: cur.remote && cur.remote.id === r.id ? '#2563eb' : undefined }, onClick: function () { setCurrent({ open: true, remote: r }); } },
                      h('span', { style: { display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: !online ? '#9ca3af' : busy ? '#eab308' : '#22c55e', marginRight: 6 } }),
                      r.name || r.origin, busy ? ' · 运行中' : (online ? ' · 空闲' : ' · 离线'));
                  })))
        ));
      } else {
        frames.push(h('button', { key: 'show', title: '显示 Fleet Switch 侧栏', onClick: function () { setViewPersist('expanded'); }, style: { position: 'fixed', right: 0, top: '40%', zIndex: 20, writingMode: 'vertical-rl', background: 'var(--dsw-alias-bg-primary, #101318)', color: 'var(--dsw-alias-label-primary, #111)', border: '1px solid var(--dsw-alias-border-primary, #d0d7de)', borderRight: 0, borderRadius: '8px 0 0 8px', padding: '10px 4px', fontSize: 11, letterSpacing: 1, cursor: 'pointer' } }, 'Fleet Switch'));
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
