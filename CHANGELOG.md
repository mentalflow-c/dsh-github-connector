# Changelog

## 1.3.0 — 2027-01-01

- Add `github_update_repo` (change visibility public/private, description, homepage, topics, archived, has_issues, has_wiki, default_branch) and `github_delete_repo`.

## 1.2.0 — 2027-01-01

- Add `github_push_dir`: reads a local directory on the server side and commits all its files (text and binary) to a repository branch in one commit, without passing content through the model. Skips `.git` / `node_modules` / `.pnpm-store`; supports `prefix`, `exclude`, `max_file_bytes` (default 5MB).

## 1.1.0 — 2027-01-01

- Add upload/write tools: `github_create_repo`, `github_put_file`, `github_push_files`, `github_create_branch`, `github_create_release`, `github_upload_release_asset`, `github_delete_file`.
- The plugin can now upload files/projects to GitHub when the AI is asked to do so.

## 1.0.2 — 2027-01-01

- Move the settings UI out of the sidebar: it now registers into the Plugins page bundle config (`plugins.bundle.config`, keyed by the package name) so it appears inside the dsh-github-connector detail page.

## 1.0.0 — 2027-01-01

- First release.
- Sidebar GitHub card: connection status, connect dialog (PAT or import from Windows Git Credential Manager), disconnect.
- Server routes: `/plugins/github-connector/status`, `/token`, `/disconnect`, `/import-gcm`.
- 19 GitHub tools: status, repos, search, issues, comments, pull requests, reviews, merges, Actions workflow runs, branches, files, commits.
- Token stored locally at `~/.dsh/github-connector/token.json` (mode 600); `GITHUB_TOKEN` / `GH_TOKEN` / config `token` also supported.
