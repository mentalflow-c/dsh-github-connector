/**
 * dsh-github-connector — server half.
 *
 * Connects DeepSeek Harness to GitHub with a personal access token (or an
 * existing GITHUB_TOKEN / GH_TOKEN / Git Credential Manager credential) and
 * registers GitHub tools for the agent: repositories, issues, pull requests,
 * Actions runs, branches, files and commits.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const name = 'github-connector';
export const inject = ['webServer', 'tools'];

const ROUTE_BASE = '/plugins/github-connector';
const API = 'https://api.github.com';
const UA = 'dsh-github-connector/1.0.0';
const HEADER = 'x-dsh-github-connector';

// ---------------------------------------------------------------------------
// token storage / resolution
// ---------------------------------------------------------------------------

function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

function tokenFile() {
  return path.join(dshHome(), 'github-connector', 'token.json');
}

async function readSavedToken() {
  try {
    const raw = await fs.readFile(tokenFile(), 'utf8');
    const j = JSON.parse(raw);
    return typeof j.token === 'string' ? j.token.trim() : '';
  } catch {
    return '';
  }
}

async function saveToken(token) {
  const file = tokenFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ token, savedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
}

async function clearToken() {
  try {
    await fs.unlink(tokenFile());
  } catch (e) {
    if (e && e.code !== 'ENOENT') throw e;
  }
}

async function resolveToken(config) {
  if (config && typeof config.token === 'string' && config.token.trim()) return { token: config.token.trim(), source: 'config' };
  if (process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim()) return { token: process.env.GITHUB_TOKEN.trim(), source: 'env' };
  if (process.env.GH_TOKEN && process.env.GH_TOKEN.trim()) return { token: process.env.GH_TOKEN.trim(), source: 'env' };
  const saved = await readSavedToken();
  if (saved) return { token: saved, source: 'saved' };
  return { token: '', source: 'none' };
}

async function needToken(config) {
  const { token } = await resolveToken(config);
  if (!token) {
    throw new Error('GitHub 未连接：请先在 DSH 侧栏的 GitHub 卡片里连接（或设置环境变量 GITHUB_TOKEN / GH_TOKEN）。');
  }
  return token;
}

// ---------------------------------------------------------------------------
// GitHub REST client
// ---------------------------------------------------------------------------

async function ghFetch(token, method, pathname, opts = {}) {
  const url = new URL(API + pathname);
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  const headers = {
    'User-Agent': UA,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  let res;
  try {
    res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(opts.timeoutMs || 30000) });
  } catch (e) {
    throw new Error('GitHub 请求失败：' + (e && e.message ? e.message : String(e)));
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const msg = data && data.message ? data.message : (text || '').slice(0, 300);
    const err = new Error(`GitHub API ${res.status}: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return { data, headers: res.headers, status: res.status };
}

async function gh(token, method, pathname, opts = {}) {
  const r = await ghFetch(token, method, pathname, opts);
  return r.data;
}

function slug(owner, repo) {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function encodePath(p) {
  return String(p || '').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
}

const WALK_SKIP = new Set(['.git', 'node_modules', '.pnpm-store', '.DS_Store', 'Thumbs.db']);

async function collectDirFiles(root) {
  const out = [];
  async function walk(dir, rel) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (WALK_SKIP.has(ent.name)) continue;
      const abs = path.join(dir, ent.name);
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) await walk(abs, r);
      else if (ent.isFile()) out.push({ abs, rel: r });
    }
  }
  await walk(root, '');
  return out;
}

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------

async function getStatus(config) {
  const { token, source } = await resolveToken(config);
  if (!token) return { ok: true, connected: false, source: 'none' };
  try {
    const r = await ghFetch(token, 'GET', '/user');
    const user = r.data || {};
    const scopes = String(r.headers.get('x-oauth-scopes') || '');
    let rate = null;
    try {
      const rl = await gh(token, 'GET', '/rate_limit');
      const core = rl && rl.resources ? rl.resources.core : rl && rl.rate;
      if (core) rate = { limit: core.limit, remaining: core.remaining, reset: core.reset };
    } catch { /* ignore rate errors */ }
    return {
      ok: true,
      connected: true,
      source,
      login: user.login || '',
      name: user.name || '',
      avatar: user.avatar_url || '',
      htmlUrl: user.html_url || '',
      scopes,
      rate,
    };
  } catch (e) {
    return { ok: true, connected: false, source, error: String(e && e.message ? e.message : e) };
  }
}

// ---------------------------------------------------------------------------
// Windows Git Credential Manager import (optional convenience)
// ---------------------------------------------------------------------------

const GCM_PS = `
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DshGhCred {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct CREDENTIAL {
        public int Flags; public int Type; public string TargetName; public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
        public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
    }
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CredReadW(string target, int type, int flags, out IntPtr ptr);
    [DllImport("advapi32.dll")] static extern void CredFree(IntPtr cred);
    public static string Read(string target) {
        IntPtr ptr;
        if (!CredReadW(target, 1, 0, out ptr)) return null;
        try {
            CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
            byte[] buf = new byte[c.CredentialBlobSize];
            Marshal.Copy(c.CredentialBlob, buf, 0, c.CredentialBlobSize);
            return Encoding.UTF8.GetString(buf).Trim();
        } finally { CredFree(ptr); }
    }
}
"@
$list = (cmdkey /list) -join "\`n"
$matches = [regex]::Matches($list, 'Target: LegacyGeneric:target=(GitHub - https://api\\.github\\.com/[^\\r\\n]+)')
Write-Error "DBG matches=$($matches.Count) listLen=$($list.Length)"
foreach ($m in $matches) {
    $target = $m.Groups[1].Value.Trim()
    $blob = [DshGhCred]::Read($target)
    Write-Error "DBG target=$target blobLen=$($blob.Length)"
    if ($blob) { Write-Output $blob; break }
}
`;

async function importFromGcm() {
  if (process.platform !== 'win32') throw new Error('仅 Windows 支持从 Git 凭据管理器导入');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-gh-'));
  const file = path.join(dir, 'read-cred.ps1');
  try {
    await fs.writeFile(file, GCM_PS, 'utf8');
    let stdout = '';
    let stderr = '';
    try {
      const r = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { timeout: 20000, windowsHide: true });
      stdout = r.stdout || '';
      stderr = r.stderr || '';
    } catch (e) {
      stdout = (e && e.stdout) || '';
      stderr = (e && e.stderr) || (e && e.message) || String(e);
    }
    const token = String(stdout || '').trim().split(/\r?\n/)[0].trim();
    if (!token) {
      const detail = String(stderr || '').replace(/\s+/g, ' ').slice(0, 300);
      throw new Error('未在 Git 凭据管理器中找到 GitHub 凭据' + (detail ? '（' + detail + '）' : ''));
    }
    return token;
  } finally {
    try { await fs.rm(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// formatting helpers
// ---------------------------------------------------------------------------

function fmtIssue(i) {
  const kind = i.pull_request ? 'PR' : 'Issue';
  return `#${i.number} [${i.state}] ${i.title} (${kind}) — @${i.user && i.user.login ? i.user.login : '?'} · ${i.comments ?? 0} 评论 · ${i.updated_at || i.created_at || ''}`;
}

function fmtPR(p) {
  return `#${p.number} [${p.state}${p.draft ? ', draft' : ''}${p.merged_at ? ', merged' : ''}] ${p.title} — @${p.user && p.user.login ? p.user.login : '?'} · ${p.head && p.head.ref ? p.head.ref : '?'} → ${p.base && p.base.ref ? p.base.ref : '?'} · ${p.updated_at || ''}`;
}

function fmtRepo(r) {
  return `${r.full_name}${r.private ? ' (private)' : ''} — ${r.description || '(no description)'} · ★${r.stargazers_count ?? 0} · ${r.language || '-'} · ${r.updated_at || ''}`;
}

function fmtRun(r) {
  return `run ${r.id} [${r.status}/${r.conclusion || '-'}] ${r.name || r.display_title || ''} · branch ${r.head_branch || '-'} · ${r.event || ''} · ${r.html_url || ''}`;
}

function fmtCommit(c) {
  const msg = String(c.commit && c.commit.message ? c.commit.message : '').split('\n')[0];
  return `${String(c.sha || '').slice(0, 7)} ${msg} — @${c.author && c.author.login ? c.author.login : (c.commit && c.commit.author && c.commit.author.name ? c.commit.author.name : '?')} · ${c.commit && c.commit.author ? c.commit.author.date : ''}`;
}

// ---------------------------------------------------------------------------
// tool factory
// ---------------------------------------------------------------------------

function textTool(toolName, description, parameters, execute) {
  return {
    name: toolName,
    description,
    parameters,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value && value.text != null ? value.text : '') }],
    },
    async execute(args) {
      const text = await execute(args || {});
      return { text };
    },
  };
}

const S = {
  owner: { type: 'string', description: '仓库所有者（用户名或组织）' },
  repo: { type: 'string', description: '仓库名' },
  perPage: { type: 'integer', description: '每页数量 1-100，默认 30' },
};

function createTools(config) {
  const tools = [];

  tools.push(textTool('github_status', '查看 GitHub 连接状态：当前登录用户、令牌 scopes、API 速率限制。', {
    type: 'object', additionalProperties: false, properties: {},
  }, async () => {
    const st = await getStatus(config);
    if (!st.connected) {
      return st.error ? `GitHub 未连接：${st.error}` : 'GitHub 未连接（没有可用的令牌）。';
    }
    const lines = [
      `GitHub 已连接：@${st.login}${st.name ? ' (' + st.name + ')' : ''}`,
      st.scopes ? `令牌权限：${st.scopes}` : '令牌权限：（未提供 scopes 头）',
      st.rate ? `API 速率：剩余 ${st.rate.remaining}/${st.rate.limit}，重置时间 ${new Date(st.rate.reset * 1000).toISOString()}` : 'API 速率：未知',
    ];
    return lines.join('\n');
  }));

  tools.push(textTool('github_list_repos', '列出仓库：不传 owner 时列出当前登录用户的仓库；传 owner 时列出该用户/组织的仓库。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, per_page: S.perPage, sort: { type: 'string', description: 'updated | created | pushed | full_name' } },
  }, async (a) => {
    const token = await needToken(config);
    const perPage = Math.min(Math.max(Number(a.per_page) || 30, 1), 100);
    let repos;
    if (a.owner) {
      try {
        repos = await gh(token, 'GET', `/users/${encodeURIComponent(a.owner)}/repos`, { query: { per_page: perPage, sort: a.sort || 'updated' } });
      } catch (e) {
        if (e.status !== 404) throw e;
        repos = await gh(token, 'GET', `/orgs/${encodeURIComponent(a.owner)}/repos`, { query: { per_page: perPage, sort: a.sort || 'updated' } });
      }
    } else {
      repos = await gh(token, 'GET', '/user/repos', { query: { per_page: perPage, sort: a.sort || 'updated', affiliation: 'owner,collaborator,organization_member' } });
    }
    if (!Array.isArray(repos) || repos.length === 0) return '没有找到仓库。';
    return repos.map(fmtRepo).join('\n');
  }));

  tools.push(textTool('github_get_repo', '获取单个仓库的详情。', {
    type: 'object', additionalProperties: false, properties: { owner: S.owner, repo: S.repo }, required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    const r = await gh(token, 'GET', slug(a.owner, a.repo));
    return [
      `${r.full_name}${r.private ? ' (private)' : ''}`,
      r.description ? `描述：${r.description}` : '',
      `默认分支：${r.default_branch} · ★${r.stargazers_count ?? 0} · forks ${r.forks_count ?? 0} · 语言 ${r.language || '-'}`,
      `Issues：${r.open_issues_count ?? 0} 个打开`,
      `地址：${r.html_url}`,
    ].filter(Boolean).join('\n');
  }));

  tools.push(textTool('github_search', '在 GitHub 上搜索（repos / issues / code / users / commits）。', {
    type: 'object', additionalProperties: false,
    properties: {
      q: { type: 'string', description: '搜索关键词（支持 GitHub 搜索语法，如 repo:owner/name is:pr）' },
      type: { type: 'string', description: 'repos | issues | code | users | commits，默认 repos' },
      per_page: S.perPage,
    }, required: ['q'],
  }, async (a) => {
    const token = await needToken(config);
    const type = ['repos', 'issues', 'code', 'users', 'commits'].includes(a.type) ? a.type : 'repos';
    const perPage = Math.min(Math.max(Number(a.per_page) || 20, 1), 100);
    const r = await gh(token, 'GET', `/search/${type}`, { query: { q: a.q, per_page: perPage } });
    const items = Array.isArray(r && r.items) ? r.items : [];
    if (!items.length) return `没有找到结果（${type}）。`;
    const head = `共 ${r.total_count ?? items.length} 条，显示前 ${items.length} 条：`;
    const lines = items.map((it) => {
      if (type === 'repos') return fmtRepo(it);
      if (type === 'issues') return fmtIssue(it);
      if (type === 'code') return `${it.path} @ ${it.repository && it.repository.full_name ? it.repository.full_name : ''} — ${it.html_url || ''}`;
      if (type === 'users') return `${it.login} — ${it.html_url || ''}`;
      return fmtCommit(it);
    });
    return head + '\n' + lines.join('\n');
  }));

  tools.push(textTool('github_list_issues', '列出仓库的 Issues（包含 PR，可用 is:pr 过滤）。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      state: { type: 'string', description: 'open | closed | all，默认 open' },
      labels: { type: 'string', description: '逗号分隔的标签' },
      per_page: S.perPage,
    }, required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    const issues = await gh(token, 'GET', slug(a.owner, a.repo) + '/issues', { query: { state: a.state || 'open', labels: a.labels || '', per_page: Math.min(Math.max(Number(a.per_page) || 30, 1), 100) } });
    if (!Array.isArray(issues) || !issues.length) return '没有找到 Issue。';
    return issues.map(fmtIssue).join('\n');
  }));

  tools.push(textTool('github_get_issue', '获取 Issue 详情与评论。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, number: { type: 'integer', description: 'Issue 编号' } }, required: ['owner', 'repo', 'number'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const issue = await gh(token, 'GET', `${base}/issues/${a.number}`);
    let comments = [];
    try { comments = await gh(token, 'GET', `${base}/issues/${a.number}/comments`, { query: { per_page: 30 } }); } catch { /* ignore */ }
    const parts = [
      `#${issue.number} [${issue.state}] ${issue.title}`,
      `作者 @${issue.user && issue.user.login ? issue.user.login : '?'} · 评论 ${issue.comments ?? 0} · ${issue.html_url || ''}`,
      issue.labels && issue.labels.length ? '标签：' + issue.labels.map((l) => l.name).join(', ') : '',
      '',
      String(issue.body || '(无正文)').slice(0, 4000),
    ];
    if (Array.isArray(comments) && comments.length) {
      parts.push('', `--- 评论（${comments.length} 条）---`);
      for (const c of comments.slice(0, 20)) {
        parts.push(`@${c.user && c.user.login ? c.user.login : '?'} (${c.created_at || ''}): ${String(c.body || '').slice(0, 800)}`);
      }
    }
    return parts.filter((x) => x !== undefined && x !== null).join('\n');
  }));

  tools.push(textTool('github_create_issue', '在仓库中创建新 Issue。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      title: { type: 'string', description: '标题' },
      body: { type: 'string', description: '正文（Markdown）' },
      labels: { type: 'array', items: { type: 'string' }, description: '标签名列表' },
    }, required: ['owner', 'repo', 'title'],
  }, async (a) => {
    const token = await needToken(config);
    const issue = await gh(token, 'POST', slug(a.owner, a.repo) + '/issues', { body: { title: a.title, body: a.body || '', labels: a.labels || [] } });
    return `已创建 Issue #${issue.number}: ${issue.title}\n${issue.html_url}`;
  }));

  tools.push(textTool('github_add_comment', '在 Issue 或 PR 下添加评论。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, number: { type: 'integer', description: 'Issue/PR 编号' }, body: { type: 'string', description: '评论内容（Markdown）' } }, required: ['owner', 'repo', 'number', 'body'],
  }, async (a) => {
    const token = await needToken(config);
    const c = await gh(token, 'POST', `${slug(a.owner, a.repo)}/issues/${a.number}/comments`, { body: { body: a.body } });
    return `评论已发布：${c.html_url || ''}`;
  }));

  tools.push(textTool('github_list_pull_requests', '列出仓库的 Pull Requests。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, state: { type: 'string', description: 'open | closed | all，默认 open' }, per_page: S.perPage }, required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    const prs = await gh(token, 'GET', slug(a.owner, a.repo) + '/pulls', { query: { state: a.state || 'open', per_page: Math.min(Math.max(Number(a.per_page) || 30, 1), 100) } });
    if (!Array.isArray(prs) || !prs.length) return '没有找到 PR。';
    return prs.map(fmtPR).join('\n');
  }));

  tools.push(textTool('github_get_pull_request', '获取 PR 详情与改动文件列表。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, number: { type: 'integer', description: 'PR 编号' } }, required: ['owner', 'repo', 'number'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const pr = await gh(token, 'GET', `${base}/pulls/${a.number}`);
    let files = [];
    try { files = await gh(token, 'GET', `${base}/pulls/${a.number}/files`, { query: { per_page: 50 } }); } catch { /* ignore */ }
    const parts = [
      `#${pr.number} [${pr.state}${pr.draft ? ', draft' : ''}${pr.merged_at ? ', merged' : ''}] ${pr.title}`,
      `${pr.head && pr.head.ref ? pr.head.ref : '?'} → ${pr.base && pr.base.ref ? pr.base.ref : '?'} · @${pr.user && pr.user.login ? pr.user.login : '?'} · ${pr.html_url || ''}`,
      `提交 ${pr.commits ?? '?'} · 文件 ${pr.changed_files ?? '?'} · +${pr.additions ?? 0} / -${pr.deletions ?? 0}`,
      '',
      String(pr.body || '(无正文)').slice(0, 3000),
    ];
    if (Array.isArray(files) && files.length) {
      parts.push('', '--- 改动文件 ---');
      for (const f of files.slice(0, 40)) parts.push(`${f.filename} [${f.status}] +${f.additions} / -${f.deletions}`);
    }
    return parts.join('\n');
  }));

  tools.push(textTool('github_create_pull_request', '创建 Pull Request。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      title: { type: 'string', description: '标题' },
      head: { type: 'string', description: '源分支（如 feature-x 或 user:feature-x）' },
      base: { type: 'string', description: '目标分支（如 main）' },
      body: { type: 'string', description: '正文' },
      draft: { type: 'boolean', description: '是否草稿' },
    }, required: ['owner', 'repo', 'title', 'head', 'base'],
  }, async (a) => {
    const token = await needToken(config);
    const pr = await gh(token, 'POST', slug(a.owner, a.repo) + '/pulls', { body: { title: a.title, head: a.head, base: a.base, body: a.body || '', draft: !!a.draft } });
    return `已创建 PR #${pr.number}: ${pr.title}\n${pr.html_url}`;
  }));

  tools.push(textTool('github_review_pull_request', '提交 PR 评审：APPROVE / REQUEST_CHANGES / COMMENT。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo, number: { type: 'integer', description: 'PR 编号' },
      event: { type: 'string', description: 'APPROVE | REQUEST_CHANGES | COMMENT' },
      body: { type: 'string', description: '评审说明' },
    }, required: ['owner', 'repo', 'number', 'event'],
  }, async (a) => {
    const token = await needToken(config);
    const ev = ['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(a.event) ? a.event : 'COMMENT';
    const r = await gh(token, 'POST', `${slug(a.owner, a.repo)}/pulls/${a.number}/reviews`, { body: { event: ev, body: a.body || '' } });
    return `评审已提交（${ev}）：${r.html_url || ''}`;
  }));

  tools.push(textTool('github_merge_pull_request', '合并 PR（merge / squash / rebase）。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo, number: { type: 'integer', description: 'PR 编号' },
      merge_method: { type: 'string', description: 'merge | squash | rebase，默认 merge' },
      commit_title: { type: 'string', description: '合并提交标题（可选）' },
    }, required: ['owner', 'repo', 'number'],
  }, async (a) => {
    const token = await needToken(config);
    const body = { merge_method: ['merge', 'squash', 'rebase'].includes(a.merge_method) ? a.merge_method : 'merge' };
    if (a.commit_title) body.commit_title = a.commit_title;
    const r = await gh(token, 'PUT', `${slug(a.owner, a.repo)}/pulls/${a.number}/merge`, { body });
    return r && r.merged ? `已合并 PR #${a.number}（${r.sha ? String(r.sha).slice(0, 7) : ''}）` : `未合并：${r && r.message ? r.message : JSON.stringify(r)}`;
  }));

  tools.push(textTool('github_list_workflow_runs', '列出仓库的 GitHub Actions 运行记录。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      status: { type: 'string', description: 'queued | in_progress | completed | success | failure | cancelled ...' },
      branch: { type: 'string', description: '分支' },
      per_page: S.perPage,
    }, required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    const r = await gh(token, 'GET', slug(a.owner, a.repo) + '/actions/runs', { query: { status: a.status || '', branch: a.branch || '', per_page: Math.min(Math.max(Number(a.per_page) || 20, 1), 100) } });
    const runs = r && Array.isArray(r.workflow_runs) ? r.workflow_runs : [];
    if (!runs.length) return '没有找到 Actions 运行记录。';
    return runs.map(fmtRun).join('\n');
  }));

  tools.push(textTool('github_get_workflow_run', '获取一次 Actions 运行的详情与各 job 状态。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, run_id: { type: 'integer', description: '运行 ID' } }, required: ['owner', 'repo', 'run_id'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const run = await gh(token, 'GET', `${base}/actions/runs/${a.run_id}`);
    let jobs = [];
    try { const j = await gh(token, 'GET', `${base}/actions/runs/${a.run_id}/jobs`, { query: { per_page: 50 } }); jobs = j && Array.isArray(j.jobs) ? j.jobs : []; } catch { /* ignore */ }
    const parts = [
      `run ${run.id} [${run.status}/${run.conclusion || '-'}] ${run.name || run.display_title || ''}`,
      `分支 ${run.head_branch || '-'} · 事件 ${run.event || '-'} · 提交 ${run.head_sha ? String(run.head_sha).slice(0, 7) : '-'}`,
      `地址 ${run.html_url || ''}`,
    ];
    if (jobs.length) {
      parts.push('', '--- Jobs ---');
      for (const j of jobs) {
        parts.push(`- ${j.name} [${j.status}/${j.conclusion || '-'}]`);
        const steps = Array.isArray(j.steps) ? j.steps : [];
        for (const s of steps) {
          if (s.conclusion === 'failure' || s.conclusion === 'cancelled') parts.push(`    ✗ ${s.name} (${s.conclusion})`);
        }
      }
    }
    return parts.join('\n');
  }));

  tools.push(textTool('github_rerun_workflow', '重新运行一次 Actions 工作流（可只重跑失败的 job）。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo, run_id: { type: 'integer', description: '运行 ID' },
      failed_only: { type: 'boolean', description: '仅重跑失败的 job' },
    }, required: ['owner', 'repo', 'run_id'],
  }, async (a) => {
    const token = await needToken(config);
    const path = a.failed_only
      ? `${slug(a.owner, a.repo)}/actions/runs/${a.run_id}/rerun-failed-jobs`
      : `${slug(a.owner, a.repo)}/actions/runs/${a.run_id}/rerun`;
    await gh(token, 'POST', path, { body: {} });
    return `已请求重新运行 run ${a.run_id}${a.failed_only ? '（仅失败 job）' : ''}。`;
  }));

  tools.push(textTool('github_list_branches', '列出仓库的分支。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, per_page: S.perPage }, required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    const branches = await gh(token, 'GET', slug(a.owner, a.repo) + '/branches', { query: { per_page: Math.min(Math.max(Number(a.per_page) || 30, 1), 100) } });
    if (!Array.isArray(branches) || !branches.length) return '没有分支。';
    return branches.map((b) => `${b.name} — ${b.commit ? String(b.commit.sha).slice(0, 7) : ''}`).join('\n');
  }));

  tools.push(textTool('github_get_file', '读取仓库中的文件内容（文本）。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, path: { type: 'string', description: '文件路径，如 src/index.js' }, ref: { type: 'string', description: '分支/标签/提交（可选）' } }, required: ['owner', 'repo', 'path'],
  }, async (a) => {
    const token = await needToken(config);
    const f = await gh(token, 'GET', `${slug(a.owner, a.repo)}/contents/${String(a.path).split('/').map(encodeURIComponent).join('/')}`, { query: { ref: a.ref || '' } });
    if (Array.isArray(f)) return '该路径是目录：\n' + f.map((x) => `${x.type} ${x.path}`).join('\n');
    let content = '';
    if (f && f.content && f.encoding === 'base64') content = Buffer.from(String(f.content).replace(/\n/g, ''), 'base64').toString('utf8');
    return `${f.path || a.path} (${f.size ?? content.length} 字节, sha ${String(f.sha || '').slice(0, 7)})\n\n${content.slice(0, 6000)}`;
  }));

  tools.push(textTool('github_list_commits', '列出仓库最近的提交。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo, sha: { type: 'string', description: '分支/提交（可选）' }, per_page: S.perPage }, required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    const commits = await gh(token, 'GET', slug(a.owner, a.repo) + '/commits', { query: { sha: a.sha || '', per_page: Math.min(Math.max(Number(a.per_page) || 20, 1), 100) } });
    if (!Array.isArray(commits) || !commits.length) return '没有提交记录。';
    return commits.map(fmtCommit).join('\n');
  }));

  // -------------------------------------------------------------------------
  // upload / write tools
  // -------------------------------------------------------------------------

  tools.push(textTool('github_create_repo', '在当前登录用户名下创建一个新仓库（默认私有）。', {
    type: 'object', additionalProperties: false,
    properties: {
      name: { type: 'string', description: '仓库名' },
      description: { type: 'string', description: '仓库描述' },
      private: { type: 'boolean', description: '是否私有，默认 true' },
      auto_init: { type: 'boolean', description: '是否初始化 README，默认 false' },
    }, required: ['name'],
  }, async (a) => {
    const token = await needToken(config);
    const r = await gh(token, 'POST', '/user/repos', {
      body: { name: a.name, description: a.description || '', private: a.private !== false, auto_init: !!a.auto_init },
    });
    return `已创建仓库 ${r.full_name}（${r.private ? '私有' : '公开'}）\n${r.html_url}`;
  }));

  tools.push(textTool('github_update_repo', '修改仓库设置：公开/私有（private 或 visibility）、描述、主页、topics、归档、默认分支、Issues/Wiki 开关等。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      description: { type: 'string', description: '仓库描述' },
      homepage: { type: 'string', description: '主页 URL' },
      private: { type: 'boolean', description: 'true=私有，false=公开' },
      visibility: { type: 'string', description: 'public | private | internal' },
      topics: { type: 'array', items: { type: 'string' }, description: 'topics 列表（最多 20 个）' },
      archived: { type: 'boolean', description: '是否归档' },
      has_issues: { type: 'boolean', description: '是否启用 Issues' },
      has_wiki: { type: 'boolean', description: '是否启用 Wiki' },
      default_branch: { type: 'string', description: '默认分支名' },
    }, required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const body = {};
    for (const k of ['description', 'homepage', 'private', 'visibility', 'archived', 'has_issues', 'has_wiki', 'default_branch']) {
      if (a[k] !== undefined) body[k] = a[k];
    }
    if (a.topics !== undefined) {
      const topics = Array.isArray(a.topics) ? a.topics.map(String).filter(Boolean) : [];
      await gh(token, 'PUT', `${base}/topics`, { body: { names: topics } });
    }
    let r = null;
    if (Object.keys(body).length) r = await gh(token, 'PATCH', base, { body });
    if (!r) r = await gh(token, 'GET', base);
    return `已更新仓库 ${r.full_name}：${r.private ? '私有' : '公开'}${r.visibility ? '（' + r.visibility + '）' : ''}\n描述：${r.description || '(空)'}\n${r.html_url}`;
  }));

  tools.push(textTool('github_delete_repo', '删除一个仓库（不可恢复；需要令牌有 delete_repo 权限）。', {
    type: 'object', additionalProperties: false,
    properties: { owner: S.owner, repo: S.repo },
    required: ['owner', 'repo'],
  }, async (a) => {
    const token = await needToken(config);
    await gh(token, 'DELETE', slug(a.owner, a.repo));
    return `已删除仓库 ${a.owner}/${a.repo}`;
  }));

  tools.push(textTool('github_put_file', '创建或更新仓库中的一个文件（单文件提交，上传用）。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      path: { type: 'string', description: '文件路径，如 src/index.js' },
      content: { type: 'string', description: '文件内容（文本）' },
      message: { type: 'string', description: '提交说明' },
      branch: { type: 'string', description: '目标分支（默认仓库默认分支）' },
    }, required: ['owner', 'repo', 'path', 'content'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    let sha;
    try {
      const cur = await gh(token, 'GET', `${base}/contents/${encodePath(a.path)}`, { query: { ref: a.branch || '' } });
      if (cur && cur.sha) sha = cur.sha;
    } catch (e) { if (e.status !== 404) throw e; }
    const body = {
      message: a.message || ('Update ' + a.path),
      content: Buffer.from(String(a.content), 'utf8').toString('base64'),
    };
    if (a.branch) body.branch = a.branch;
    if (sha) body.sha = sha;
    const r = await gh(token, 'PUT', `${base}/contents/${encodePath(a.path)}`, { body });
    return `已提交 ${a.path}（commit ${r.commit ? String(r.commit.sha).slice(0, 7) : '?'}）${r.content && r.content.html_url ? '\n' + r.content.html_url : ''}`;
  }));

  tools.push(textTool('github_push_files', '一次提交多个文件到仓库分支（上传项目 / 批量更新）。分支不存在时可自动从 base 创建。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      branch: { type: 'string', description: '目标分支，默认 main' },
      message: { type: 'string', description: '提交说明' },
      files: {
        type: 'array', description: '要提交的文件列表',
        items: {
          type: 'object', additionalProperties: false,
          properties: { path: { type: 'string' }, content: { type: 'string' } },
          required: ['path', 'content'],
        },
      },
      create_branch: { type: 'boolean', description: '分支不存在时自动创建，默认 true' },
      base: { type: 'string', description: '创建分支时的来源分支，默认 main' },
    }, required: ['owner', 'repo', 'files'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const branch = a.branch || 'main';
    const files = Array.isArray(a.files) ? a.files.filter((f) => f && typeof f.path === 'string') : [];
    if (!files.length) throw new Error('files 不能为空');
    let parentSha;
    try {
      const ref = await gh(token, 'GET', `${base}/git/ref/heads/${encodeURIComponent(branch)}`);
      parentSha = ref.object.sha;
    } catch (e) {
      if (e.status !== 404) throw e;
      if (a.create_branch === false) throw new Error(`分支 ${branch} 不存在`);
      const src = await gh(token, 'GET', `${base}/git/ref/heads/${encodeURIComponent(a.base || 'main')}`);
      const created = await gh(token, 'POST', `${base}/git/refs`, { body: { ref: `refs/heads/${branch}`, sha: src.object.sha } });
      parentSha = created.object.sha;
    }
    const parentCommit = await gh(token, 'GET', `${base}/git/commits/${parentSha}`);
    const entries = [];
    for (const f of files) {
      const blob = await gh(token, 'POST', `${base}/git/blobs`, {
        body: { content: Buffer.from(String(f.content), 'utf8').toString('base64'), encoding: 'base64' },
      });
      entries.push({ path: String(f.path).replace(/^\/+/, ''), mode: '100644', type: 'blob', sha: blob.sha });
    }
    const tree = await gh(token, 'POST', `${base}/git/trees`, { body: { base_tree: parentCommit.tree.sha, tree: entries } });
    const commit = await gh(token, 'POST', `${base}/git/commits`, { body: { message: a.message || 'Upload files', tree: tree.sha, parents: [parentSha] } });
    await gh(token, 'PATCH', `${base}/git/refs/heads/${encodeURIComponent(branch)}`, { body: { sha: commit.sha, force: false } });
    return `已提交 ${files.length} 个文件到 ${branch}，commit ${String(commit.sha).slice(0, 7)}`;
  }));

  tools.push(textTool('github_push_dir', '从本机目录读取文件并一次性提交到仓库分支（上传整个目录/项目，支持二进制；服务端直接读文件，不经过模型转写）。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      dir_path: { type: 'string', description: '本机目录的绝对路径' },
      branch: { type: 'string', description: '目标分支，默认 main' },
      message: { type: 'string', description: '提交说明' },
      prefix: { type: 'string', description: '提交到仓库中的子目录前缀（可选）' },
      exclude: { type: 'array', items: { type: 'string' }, description: '要排除的相对路径或文件名（可选）' },
      create_branch: { type: 'boolean', description: '分支不存在时自动创建，默认 true' },
      base: { type: 'string', description: '创建分支时的来源分支，默认 main' },
      max_file_bytes: { type: 'integer', description: '单个文件大小上限（字节），默认 5MB' },
    }, required: ['owner', 'repo', 'dir_path'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const branch = a.branch || 'main';
    const root = path.resolve(String(a.dir_path));
    const st = await fs.stat(root);
    if (!st.isDirectory()) throw new Error('dir_path 不是目录：' + root);
    const exclude = new Set((Array.isArray(a.exclude) ? a.exclude : []).map(String));
    const maxBytes = Math.max(1024, Number(a.max_file_bytes) || 5 * 1024 * 1024);
    const all = await collectDirFiles(root);
    const files = all.filter((f) => !exclude.has(f.rel) && !exclude.has(path.posix.basename(f.rel)));
    if (!files.length) throw new Error('目录中没有可提交的文件');
    let parentSha;
    try {
      const ref = await gh(token, 'GET', `${base}/git/ref/heads/${encodeURIComponent(branch)}`);
      parentSha = ref.object.sha;
    } catch (e) {
      if (e.status !== 404) throw e;
      if (a.create_branch === false) throw new Error(`分支 ${branch} 不存在`);
      const src = await gh(token, 'GET', `${base}/git/ref/heads/${encodeURIComponent(a.base || 'main')}`);
      const created = await gh(token, 'POST', `${base}/git/refs`, { body: { ref: `refs/heads/${branch}`, sha: src.object.sha } });
      parentSha = created.object.sha;
    }
    const parentCommit = await gh(token, 'GET', `${base}/git/commits/${parentSha}`);
    const prefix = a.prefix ? String(a.prefix).replace(/^\/+|\/+$/g, '') + '/' : '';
    const entries = [];
    let total = 0;
    for (const f of files) {
      const buf = await fs.readFile(f.abs);
      if (buf.length > maxBytes) throw new Error(`文件过大（${buf.length} 字节 > ${maxBytes}）：${f.rel}`);
      const blob = await gh(token, 'POST', `${base}/git/blobs`, {
        body: { content: buf.toString('base64'), encoding: 'base64' },
      });
      entries.push({ path: prefix + f.rel, mode: '100644', type: 'blob', sha: blob.sha });
      total += buf.length;
    }
    const tree = await gh(token, 'POST', `${base}/git/trees`, { body: { base_tree: parentCommit.tree.sha, tree: entries } });
    const commit = await gh(token, 'POST', `${base}/git/commits`, { body: { message: a.message || 'Upload directory', tree: tree.sha, parents: [parentSha] } });
    await gh(token, 'PATCH', `${base}/git/refs/heads/${encodeURIComponent(branch)}`, { body: { sha: commit.sha, force: false } });
    return `已从本机目录提交 ${files.length} 个文件（${total} 字节）到 ${branch}，commit ${String(commit.sha).slice(0, 7)}`;
  }));

  tools.push(textTool('github_create_branch', '从已有分支创建新分支。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      branch: { type: 'string', description: '新分支名' },
      from: { type: 'string', description: '来源分支，默认 main' },
    }, required: ['owner', 'repo', 'branch'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const src = await gh(token, 'GET', `${base}/git/ref/heads/${encodeURIComponent(a.from || 'main')}`);
    await gh(token, 'POST', `${base}/git/refs`, { body: { ref: `refs/heads/${a.branch}`, sha: src.object.sha } });
    return `已从 ${a.from || 'main'} 创建分支 ${a.branch}`;
  }));

  tools.push(textTool('github_create_release', '创建 GitHub Release（tag 不存在时会自动创建）。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      tag_name: { type: 'string', description: 'tag 名，如 v1.0.0' },
      name: { type: 'string', description: 'Release 标题' },
      body: { type: 'string', description: 'Release 说明（Markdown）' },
      draft: { type: 'boolean', description: '是否草稿' },
      prerelease: { type: 'boolean', description: '是否预发布' },
    }, required: ['owner', 'repo', 'tag_name'],
  }, async (a) => {
    const token = await needToken(config);
    const r = await gh(token, 'POST', slug(a.owner, a.repo) + '/releases', {
      body: { tag_name: a.tag_name, name: a.name || a.tag_name, body: a.body || '', draft: !!a.draft, prerelease: !!a.prerelease },
    });
    return `已创建 Release ${r.tag_name}：${r.html_url}（id ${r.id}）`;
  }));

  tools.push(textTool('github_upload_release_asset', '把本机文件作为附件上传到指定 Release（二进制可用，需要本机文件路径）。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      release_id: { type: 'integer', description: 'Release id（与 tag_name 二选一）' },
      tag_name: { type: 'string', description: 'Release 的 tag 名（与 release_id 二选一）' },
      file_path: { type: 'string', description: '本机文件路径' },
      name: { type: 'string', description: '附件名（默认取文件名）' },
    }, required: ['owner', 'repo', 'file_path'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    let releaseId = a.release_id;
    if (!releaseId) {
      if (!a.tag_name) throw new Error('需要 release_id 或 tag_name');
      const rel = await gh(token, 'GET', `${base}/releases/tags/${encodeURIComponent(a.tag_name)}`);
      releaseId = rel.id;
    }
    const data = await fs.readFile(a.file_path);
    const assetName = a.name || path.basename(a.file_path);
    const url = `https://uploads.github.com/repos/${encodeURIComponent(a.owner)}/${encodeURIComponent(a.repo)}/releases/${releaseId}/assets?name=${encodeURIComponent(assetName)}`;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
        body: data,
        signal: AbortSignal.timeout(120000),
      });
    } catch (e) {
      throw new Error('上传请求失败：' + (e && e.message ? e.message : String(e)));
    }
    const text = await res.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch { j = null; }
    if (!res.ok) throw new Error(`GitHub 上传失败 ${res.status}: ${j && j.message ? j.message : String(text).slice(0, 200)}`);
    return `已上传附件 ${j.name}（${j.size} 字节）到 Release #${releaseId}：${j.browser_download_url || ''}`;
  }));

  tools.push(textTool('github_delete_file', '删除仓库中的一个文件。', {
    type: 'object', additionalProperties: false,
    properties: {
      owner: S.owner, repo: S.repo,
      path: { type: 'string', description: '文件路径' },
      message: { type: 'string', description: '提交说明' },
      branch: { type: 'string', description: '分支（可选）' },
    }, required: ['owner', 'repo', 'path'],
  }, async (a) => {
    const token = await needToken(config);
    const base = slug(a.owner, a.repo);
    const cur = await gh(token, 'GET', `${base}/contents/${encodePath(a.path)}`, { query: { ref: a.branch || '' } });
    if (!cur || !cur.sha) throw new Error('文件不存在');
    const body = { message: a.message || ('Delete ' + a.path), sha: cur.sha };
    if (a.branch) body.branch = a.branch;
    await gh(token, 'DELETE', `${base}/contents/${encodePath(a.path)}`, { body });
    return `已删除 ${a.path}`;
  }));

  return tools;
}

// ---------------------------------------------------------------------------
// HTTP routes for the client card
// ---------------------------------------------------------------------------

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function headerOk(req) {
  return String((req.headers && req.headers[HEADER]) || '') === '1';
}

function readJsonBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        try { req.destroy(); } catch { /* ignore */ }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!size) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', (e) => reject(e));
  });
}

export function apply(ctx, config = {}) {
  // Tools
  try {
    for (const tool of createTools(config)) {
      try { ctx.tools.register(tool); } catch (e) {
        console.warn('[dsh-github-connector] register tool failed:', tool.name, e && e.message ? e.message : e);
      }
    }
  } catch (e) {
    console.warn('[dsh-github-connector] tools setup failed:', e && e.message ? e.message : e);
  }

  // Routes
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${ROUTE_BASE}/status`,
    auth: 'anonymous',
    handler: async (req, res) => {
      if (!headerOk(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' });
      try { sendJson(res, 200, await getStatus(config)); } catch (e) { sendJson(res, 200, { ok: false, connected: false, error: String(e && e.message ? e.message : e) }); }
    },
  }), `github-connector: GET ${ROUTE_BASE}/status`);

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${ROUTE_BASE}/token`,
    auth: 'anonymous',
    handler: async (req, res) => {
      if (!headerOk(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' });
      let body;
      try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message ? e.message : e) }); }
      const token = String((body && body.token) || '').trim();
      if (!token) return sendJson(res, 400, { ok: false, error: '缺少 token' });
      try {
        const r = await ghFetch(token, 'GET', '/user');
        if (!r.data || !r.data.login) return sendJson(res, 400, { ok: false, error: '令牌无效：无法读取用户信息' });
        await saveToken(token);
        sendJson(res, 200, await getStatus(config));
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message ? e.message : e) });
      }
    },
  }), `github-connector: POST ${ROUTE_BASE}/token`);

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${ROUTE_BASE}/disconnect`,
    auth: 'anonymous',
    handler: async (req, res) => {
      if (!headerOk(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' });
      try { await clearToken(); sendJson(res, 200, await getStatus(config)); } catch (e) { sendJson(res, 200, { ok: false, error: String(e && e.message ? e.message : e) }); }
    },
  }), `github-connector: POST ${ROUTE_BASE}/disconnect`);

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${ROUTE_BASE}/import-gcm`,
    auth: 'anonymous',
    handler: async (req, res) => {
      if (!headerOk(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' });
      try {
        const token = await importFromGcm();
        const r = await ghFetch(token, 'GET', '/user');
        if (!r.data || !r.data.login) return sendJson(res, 200, { ok: false, error: '导入的凭据无效' });
        await saveToken(token);
        sendJson(res, 200, await getStatus(config));
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message ? e.message : e) });
      }
    },
  }), `github-connector: POST ${ROUTE_BASE}/import-gcm`);
}
