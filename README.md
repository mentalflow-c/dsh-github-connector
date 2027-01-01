# GitHub 连接器（dsh-github-connector）

> 把 DeepSeek Harness（DSH）连接到你的 GitHub：在「插件」页里一键连接，并让 AI 直接读写仓库、Issue、PR、Actions —— 以及上传文件 / 项目。

适用版本：DSH `>= 0.4.0-rc.1` · 当前版本：`1.3.0` · 许可：MIT

## 目录

- [功能特性](#功能特性)
- [安装](#安装)
- [连接 GitHub](#连接-github)
- [给 AI 的 GitHub 工具](#给-ai-的-github-工具)
- [典型用法](#典型用法)
- [本地接口](#本地接口)
- [配置](#配置)
- [安全说明](#安全说明)
- [版本记录](#版本记录)
- [许可](#许可)

## 功能特性

- **插件页设置**：DSH 左侧「插件」页 → 点开 **dsh-github-connector** →「GitHub 连接状态」面板。
- **一键连接**：粘贴 GitHub 个人访问令牌（PAT）保存并连接；或「从本机 Git 凭据导入」（Windows，读取 Git Credential Manager 里已登录的 GitHub 凭据）；可断开连接。
- **状态实时显示**：是否已连接、登录用户、令牌 scopes、API 速率（每 30 秒自动刷新，也可手动刷新）。
- **29 个 GitHub 工具**：仓库、搜索、Issue、PR（创建 / 评审 / 合并）、Actions 工作流、分支、文件、提交，以及上传类工具与仓库设置。
- **上传不经过模型**：`github_push_dir` 由服务端直接读取本机目录并提交，支持二进制，token 消耗≈0、逐字节一致。
- **本地存储**：令牌只保存在本机 `~/.dsh/github-connector/token.json`（权限 600），请求只发往 `api.github.com`。

## 安装

### 方式一：DSH 插件页（推荐）

1. 打开 DSH 左侧「插件」→ 添加插件。
2. 输入仓库地址：`https://github.com/mentalflow-c/dsh-github-connector`
3. 安装后**完全退出并重启 DSH**。

### 方式二：命令行

```bash
dsh plugin --profile desktop add github:mentalflow-c/dsh-github-connector
```

然后完全退出并重启 DSH。

### 方式三：Release 附件 TGZ

下载 [v1.2.0 的 `dsh-github-connector-1.2.0.tgz`](https://github.com/mentalflow-c/dsh-github-connector/releases/download/v1.2.0/dsh-github-connector-1.2.0.tgz)，然后：

```bash
dsh plugin --profile desktop add dsh-github-connector-1.2.0.tgz
```

重启 DSH。

## 连接 GitHub

1. 打开 DSH 左侧「插件」页 → 点开 **dsh-github-connector** → 进入「GitHub 连接状态」。
2. 粘贴 GitHub 个人访问令牌（PAT），点「保存并连接」；或点「从本机 Git 凭据导入」。
3. 显示 `已连接 @你的用户名 · 权限：repo, user, workflow` 即成功。

### 令牌权限

- 经典 PAT：至少 `repo`（读写私有仓库）；只读公开仓库可用 `public_repo`；读组织信息加 `read:org`。
- Fine-grained PAT：选择目标仓库，授予 Contents / Issues / Pull requests / Actions 的读权限（写操作需要对应写权限）。

## 给 AI 的 GitHub 工具

共 **29 个**，按用途分组：

### 连接与查询

| 工具 | 说明 |
|------|------|
| `github_status` | 连接状态、登录用户、scopes、API 速率 |
| `github_list_repos` | 列出当前用户或指定用户/组织的仓库 |
| `github_get_repo` | 仓库详情 |
| `github_search` | 搜索 repos / issues / code / users / commits |

### Issue

| 工具 | 说明 |
|------|------|
| `github_list_issues` | 列出仓库 Issue（含 PR） |
| `github_get_issue` | Issue 详情与评论 |
| `github_create_issue` | 创建 Issue |
| `github_add_comment` | 在 Issue / PR 下评论 |

### Pull Request

| 工具 | 说明 |
|------|------|
| `github_list_pull_requests` | 列出 PR |
| `github_get_pull_request` | PR 详情与改动文件 |
| `github_create_pull_request` | 创建 PR |
| `github_review_pull_request` | 提交评审（APPROVE / REQUEST_CHANGES / COMMENT） |
| `github_merge_pull_request` | 合并 PR（merge / squash / rebase） |

### Actions

| 工具 | 说明 |
|------|------|
| `github_list_workflow_runs` | 列出 Actions 运行记录 |
| `github_get_workflow_run` | 运行详情与 job 状态（列出失败步骤） |
| `github_rerun_workflow` | 重新运行工作流（可仅重跑失败 job） |

### 分支、文件与提交

| 工具 | 说明 |
|------|------|
| `github_list_branches` | 列出分支 |
| `github_get_file` | 读取仓库文件内容 |
| `github_list_commits` | 列出最近提交 |
| `github_create_branch` | 从已有分支创建新分支 |
| `github_delete_file` | 删除仓库文件 |

### 上传与发布

| 工具 | 说明 |
|------|------|
| `github_create_repo` | 创建新仓库（默认私有） |
| `github_update_repo` | 修改仓库设置：公开/私有（`private` 或 `visibility`）、描述、主页、topics、归档、默认分支、Issues/Wiki 开关 |
| `github_delete_repo` | 删除仓库（不可恢复；需要 `delete_repo` 权限） |
| `github_put_file` | 创建/更新单个文件（自动处理 sha） |
| `github_push_files` | 一次提交多个文件到分支（内容由 AI 传入） |
| `github_push_dir` | **从本机目录直接读取并提交所有文件**（支持二进制，不经过模型转写；跳过 `.git`/`node_modules`/`.pnpm-store`） |
| `github_create_release` | 创建 Release（tag 不存在时自动创建） |
| `github_upload_release_asset` | 把本机文件作为附件上传到 Release（二进制可用） |

## 典型用法

直接对 AI 说：

- 「列出我的仓库」
- 「看看 mentalflow-c/dsh-workbuddy-hub-cost 有哪些打开的 PR」
- 「帮我评审 PR #3，给出意见」
- 「把这个文件夹上传到 mentalflow-c/my-repo」
- 「给 v1.2.0 发一个 Release 并上传 tgz」
- 「重跑失败的 Actions」

## 本地接口

插件服务端新增以下路由（均需请求头 `X-DSH-GitHub-Connector: 1`，由设置面板自动携带）：

| 路由 | 方法 | 说明 |
|------|------|------|
| `/plugins/github-connector/status` | GET | 连接状态（登录用户、scopes、速率） |
| `/plugins/github-connector/token` | POST `{token}` | 校验令牌并保存 |
| `/plugins/github-connector/disconnect` | POST | 删除已保存的令牌 |
| `/plugins/github-connector/import-gcm` | POST | 从 Windows 凭据管理器导入 GitHub 凭据 |

## 配置

默认不需要配置。也可在 profile 的 `cordis.patch.yml` 的 `github-connector` 配置里写 `token`：

```yaml
- id: github-connector
  name: dsh-github-connector
  config:
    token: "ghp_xxx"
```

或使用环境变量 `GITHUB_TOKEN` / `GH_TOKEN`。

## 安全说明

- 令牌只保存在本机 `~/.dsh/github-connector/token.json`（权限 600），不会下发到浏览器以外的任何地方。
- 所有请求只发往 `api.github.com` / `uploads.github.com`。
- 写操作（创建 Issue / 评论 / 评审 / 合并 / 重跑工作流 / 上传文件 / 创建仓库 / 删除文件 / 发布 Release）会真实修改你的 GitHub，请让 AI 操作前确认。

## 版本记录

| 版本 | 变更 |
|------|------|
| 1.3.0 | 新增 `github_update_repo`（改公开/私有、描述、topics 等仓库设置）与 `github_delete_repo` |
| 1.2.0 | 新增 `github_push_dir`：服务端读取本机目录并一次性提交（文本 + 二进制，不经过模型转写） |
| 1.1.0 | 新增上传/写入工具：`github_create_repo`、`github_put_file`、`github_push_files`、`github_create_branch`、`github_create_release`、`github_upload_release_asset`、`github_delete_file` |
| 1.0.2 | 设置从侧栏卡片移到「插件」页详情（`plugins.bundle.config`） |
| 1.0.0 | 首个版本：19 个 GitHub 工具 + 连接状态卡片 + 令牌管理 |

完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 许可

[MIT](LICENSE)
