# GitHub 连接器（dsh-github-connector）

把 DeepSeek Harness（DSH）连接到你的 GitHub：在「插件」页的设置里连接，并为 AI 注册一组 GitHub 工具（仓库、Issue、PR、Actions、分支、文件、提交、上传）。

## 功能

- 设置入口在 **DSH 左侧「插件」页 → 点开 dsh-github-connector**：详情页里有「GitHub 连接状态」与设置表单（不在侧栏显示卡片）。
- 设置表单：显示是否已连接、当前登录用户与令牌 scopes（每 30 秒自动刷新）；粘贴 GitHub 个人访问令牌（PAT）保存并连接；或「从本机 Git 凭据导入」（Windows，读取 Git Credential Manager 里已登录的 GitHub 凭据）；可断开连接。
- 令牌只保存在本机 `~/.dsh/github-connector/token.json`（权限 600），不会下发到浏览器以外的任何地方；请求只发往 `api.github.com`。

## 令牌权限

- 经典 PAT：至少 `repo`（读写私有仓库）；只读公开仓库可用 `public_repo`；读组织信息加 `read:org`。
- Fine-grained PAT：选择目标仓库，授予 Contents / Issues / Pull requests / Actions 的读权限（写操作需要对应写权限）。

## 给 AI 的 GitHub 工具

| 工具 | 说明 |
|------|------|
| `github_status` | 连接状态、登录用户、scopes、API 速率 |
| `github_list_repos` | 列出当前用户或指定用户/组织的仓库 |
| `github_get_repo` | 仓库详情 |
| `github_search` | 搜索 repos / issues / code / users / commits |
| `github_list_issues` | 列出仓库 Issue |
| `github_get_issue` | Issue 详情与评论 |
| `github_create_issue` | 创建 Issue |
| `github_add_comment` | 在 Issue / PR 下评论 |
| `github_list_pull_requests` | 列出 PR |
| `github_get_pull_request` | PR 详情与改动文件 |
| `github_create_pull_request` | 创建 PR |
| `github_review_pull_request` | 提交 PR 评审（APPROVE / REQUEST_CHANGES / COMMENT） |
| `github_merge_pull_request` | 合并 PR（merge / squash / rebase） |
| `github_list_workflow_runs` | 列出 Actions 运行记录 |
| `github_get_workflow_run` | 运行详情与 job 状态（列出失败步骤） |
| `github_rerun_workflow` | 重新运行工作流（可仅重跑失败 job） |
| `github_list_branches` | 列出分支 |
| `github_get_file` | 读取仓库文件内容 |
| `github_list_commits` | 列出最近提交 |
| `github_create_repo` | 创建新仓库（默认私有） |
| `github_put_file` | 创建/更新单个文件（上传） |
| `github_push_files` | 一次提交多个文件到分支（上传项目，可自动建分支） |
| `github_push_dir` | 从本机目录直接读取并提交所有文件（支持二进制，不经过模型转写；跳过 `.git`/`node_modules`） |
| `github_create_branch` | 从已有分支创建新分支 |
| `github_create_release` | 创建 Release（tag 不存在时自动创建） |
| `github_upload_release_asset` | 把本机文件作为附件上传到 Release（二进制可用） |
| `github_delete_file` | 删除仓库文件 |

## 本地接口

插件服务端新增以下路由（均需请求头 `X-DSH-GitHub-Connector: 1`，由侧栏卡片自动携带）：

| 路由 | 方法 | 说明 |
|------|------|------|
| `/plugins/github-connector/status` | GET | 连接状态（登录用户、scopes、速率） |
| `/plugins/github-connector/token` | POST `{token}` | 校验令牌并保存 |
| `/plugins/github-connector/disconnect` | POST | 删除已保存的令牌 |
| `/plugins/github-connector/import-gcm` | POST | 从 Windows 凭据管理器导入 GitHub 凭据 |

## 配置

默认不需要配置。也可在 profile 的 `cordis.patch.yml` 的 `github-connector` 配置里写 `token`，或使用环境变量 `GITHUB_TOKEN` / `GH_TOKEN`。

## 安装

1. 把本目录上传到 GitHub。
2. DSH 左侧「插件」→ 添加插件 → 输入仓库地址。
3. 安装后完全退出并重启 DSH。
4. 打开左侧「插件」页 → 点开 **dsh-github-connector** 详情页 → 在「GitHub 连接状态」里粘贴令牌并点「保存并连接」，或点「从本机 Git 凭据导入」。

## 注意

- 网络需能访问 `api.github.com`（如果本机直连被重置，可给 DSH 配置代理或使用可用网络）。
- 写操作（创建 Issue / 评论 / 评审 / 合并 / 重跑工作流）会真实修改你的 GitHub，请让 AI 操作前确认。
