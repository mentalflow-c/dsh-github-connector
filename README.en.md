# dsh-github-connector

Connect DeepSeek Harness (DSH) to your GitHub account: settings in the Plugins page plus GitHub tools for repos, issues, PRs, Actions, branches, files, commits and uploads.

## Features

- Settings live in **DSH → Plugins → dsh-github-connector**: the bundle's detail page shows the "GitHub 连接状态" panel and form (no sidebar card).
- The form shows connection status, the signed-in user and token scopes (refreshes every 30 seconds); paste a GitHub personal access token (PAT) to connect; or "从本机 Git 凭据导入" (Windows, imports the credential stored by Git Credential Manager); disconnect.
- The token is stored only locally at `~/.dsh/github-connector/token.json` (mode 600) and only sent to `api.github.com`.

## Token scopes

- Classic PAT: `repo` (read/write private repos), `public_repo` for public-only, `read:org` for org info.
- Fine-grained PAT: select the repositories and grant Contents / Issues / Pull requests / Actions permissions (write permissions for write operations).

## Tools for the AI

`github_status`, `github_list_repos`, `github_get_repo`, `github_search`, `github_list_issues`, `github_get_issue`, `github_create_issue`, `github_add_comment`, `github_list_pull_requests`, `github_get_pull_request`, `github_create_pull_request`, `github_review_pull_request`, `github_merge_pull_request`, `github_list_workflow_runs`, `github_get_workflow_run`, `github_rerun_workflow`, `github_list_branches`, `github_get_file`, `github_list_commits`, `github_create_repo`, `github_update_repo`, `github_delete_repo`, `github_put_file`, `github_push_files`, `github_push_dir`, `github_create_branch`, `github_create_release`, `github_upload_release_asset`, `github_delete_file`.

`github_push_dir` reads a local directory on the server side and commits all its files (text and binary) in one commit — no content passes through the model. It skips `.git` / `node_modules` / `.pnpm-store` and accepts `prefix`, `exclude`, `max_file_bytes` (default 5MB).

## Local routes

All routes require the `X-DSH-GitHub-Connector: 1` header (sent automatically by the card):

| Route | Method | Purpose |
|-------|--------|---------|
| `/plugins/github-connector/status` | GET | Connection status |
| `/plugins/github-connector/token` | POST `{token}` | Validate and save the token |
| `/plugins/github-connector/disconnect` | POST | Remove the saved token |
| `/plugins/github-connector/import-gcm` | POST | Import from Windows Credential Manager |

## Configuration

No configuration needed by default. You may set `token` in the `github-connector` config in the profile's `cordis.patch.yml`, or use `GITHUB_TOKEN` / `GH_TOKEN` environment variables.

## Install

1. Upload this directory to GitHub.
2. DSH → Plugins → Add plugin → enter the repository URL.
3. Fully quit and restart DSH.
4. Open Plugins → dsh-github-connector → in the "GitHub 连接状态" panel paste a token and click "保存并连接", or click "从本机 Git 凭据导入".

## Notes

- Network access to `api.github.com` is required.
- Write operations (create issue / comment / review / merge / rerun workflow) really modify your GitHub — confirm before asking the AI to run them.
