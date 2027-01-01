window.__ModuleLoader__.load({
  id: 'dsh-github-connector',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useState } = React;

    const API_BASE = '/plugins/github-connector';
    const HEADERS = { 'X-DSH-GitHub-Connector': '1' };
    const BUNDLE = 'dsh-github-connector';

    const COL = {
      ok: 'var(--dsw-alias-state-success-primary, #16a34a)',
      warn: 'var(--dsw-alias-state-warning-primary, #b45309)',
      err: 'var(--dsw-alias-label-error, #dc2626)',
      muted: 'var(--dsw-alias-label-tertiary, rgba(127,127,127,0.72))',
    };

    const BTN = {
      border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.28))',
      background: 'rgba(127,127,127,0.08)',
      color: 'var(--dsw-alias-label-primary, inherit)',
      borderRadius: 8,
      padding: '4px 12px',
      fontSize: 13,
      lineHeight: '20px',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      fontFamily: 'inherit',
    };

    const INPUT = {
      width: '100%',
      boxSizing: 'border-box',
      padding: '7px 10px',
      borderRadius: 8,
      fontSize: 13,
      border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.3))',
      background: 'rgba(127,127,127,0.08)',
      color: 'inherit',
      fontFamily: 'monospace',
    };

    /**
     * Bundle configuration page (Plugins → dsh-github-connector).
     * The Plugins page passes { view: 'summary' | 'page', form }.
     */
    function GitHubSettings(props) {
      const view = props && props.view;
      const [st, setSt] = useState(null);
      const [err, setErr] = useState('');
      const [token, setToken] = useState('');
      const [busy, setBusy] = useState('');
      const [msg, setMsg] = useState('');

      const load = useCallback(async () => {
        try {
          const r = await fetch(API_BASE + '/status', { cache: 'no-store', credentials: 'same-origin', headers: HEADERS });
          const j = await r.json();
          if (j && j.ok !== false) { setSt(j); setErr(''); }
          else setErr((j && j.error) || '读取失败');
        } catch (e) {
          setErr(String((e && e.message) || e));
        }
      }, []);

      useEffect(() => {
        if (view !== 'page') return undefined;
        load();
        const id = setInterval(() => { if (!document.hidden) load(); }, 30000);
        return () => clearInterval(id);
      }, [view, load]);

      if (view !== 'page') return null;

      const connected = !!(st && st.connected);

      const post = async (path, body) => {
        setBusy(path);
        setMsg('');
        try {
          const r = await fetch(API_BASE + path, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { ...HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify(body || {}),
          });
          const j = await r.json();
          if (j && j.connected !== undefined) setSt(j);
          if (j && j.ok === false) setMsg('⚠ ' + (j.error || '操作失败'));
          else if (path === '/token') { setMsg('✓ 已连接'); setToken(''); }
          else if (path === '/import-gcm') setMsg('✓ 已从本机 Git 凭据导入并连接');
          else if (path === '/disconnect') setMsg('已断开连接');
        } catch (e) {
          setMsg('⚠ ' + String((e && e.message) || e));
        } finally {
          setBusy('');
        }
      };

      const dot = connected ? COL.ok : (err ? COL.err : COL.muted);

      return h('section', {
        'data-github-connector-settings': true,
        style: {
          display: 'flex', flexDirection: 'column', gap: 10,
          padding: '12px 14px', borderRadius: 10,
          border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.2))',
          background: 'rgba(127,127,127,0.05)',
          color: 'var(--dsw-alias-label-primary, inherit)',
          fontSize: 13, lineHeight: 1.55,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14 } },
            h('span', { style: { width: 8, height: 8, borderRadius: '50%', background: dot, flex: 'none' } }),
            'GitHub 连接状态'
          ),
          h('button', { type: 'button', onClick: load, title: '刷新状态', style: { ...BTN, padding: '2px 10px' } }, '刷新')
        ),
        h('div', { style: { fontSize: 12.5 } },
          err && !st ? '读取失败：' + err
            : connected
              ? h('span', null,
                  '已连接 ',
                  h('strong', null, '@' + (st.login || '?')),
                  st.name ? '（' + st.name + '）' : '',
                  st.scopes ? ' · 权限：' + st.scopes : '',
                  st.rate ? ' · API 速率剩余 ' + st.rate.remaining + '/' + st.rate.limit : ''
                )
              : (st && st.error ? '未连接：' + st.error : '未连接')
        ),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          h('div', { style: { fontSize: 12, opacity: 0.75 } },
            '粘贴 GitHub 个人访问令牌（PAT）保存并连接。令牌只保存在本机 ~/.dsh/github-connector/token.json。'
          ),
          h('input', {
            type: 'password', value: token, placeholder: 'ghp_… 或 github_pat_…', spellCheck: false,
            onChange: (e) => setToken(e.target.value),
            style: INPUT,
          }),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            h('button', {
              type: 'button', disabled: !!busy || !token.trim(),
              onClick: () => post('/token', { token: token.trim() }),
              style: { ...BTN, fontWeight: 600, opacity: busy || !token.trim() ? 0.5 : 1 },
            }, busy === '/token' ? '连接中…' : '保存并连接'),
            h('button', {
              type: 'button', disabled: !!busy,
              onClick: () => post('/import-gcm', {}),
              title: '从 Windows 凭据管理器读取本机已登录的 GitHub 凭据',
              style: { ...BTN, opacity: busy ? 0.5 : 1 },
            }, busy === '/import-gcm' ? '导入中…' : '从本机 Git 凭据导入'),
            connected
              ? h('button', {
                  type: 'button', disabled: !!busy,
                  onClick: () => post('/disconnect', {}),
                  style: { ...BTN, color: COL.err, opacity: busy ? 0.5 : 1 },
                }, busy === '/disconnect' ? '断开中…' : '断开连接')
              : null
          ),
          msg ? h('div', { style: { fontSize: 12, wordBreak: 'break-word' } }, msg) : null
        ),
        h('div', { style: { fontSize: 12, opacity: 0.7 } },
          '连接后，AI 可以使用 github_status、github_list_repos、github_search、github_list_issues、github_create_pull_request 等 GitHub 工具。'
        )
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: BUNDLE,
          id: 'github-connector',
        }, GitHubSettings));
      },
    };
  },
});
