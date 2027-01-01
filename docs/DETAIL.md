# GitHub 连接器

这个插件把 DeepSeek Harness（DSH）连接到你的 GitHub 账号。

## 它做什么

- **设置入口**：DSH 左侧「插件」页 → 点开 **dsh-github-connector** 详情页 →「GitHub 连接状态」。
- **连接状态**：显示 GitHub 是否已连接、登录用户与令牌权限。
- **一键连接**：粘贴 GitHub 个人访问令牌（PAT），或从本机 Git 凭据管理器导入；令牌只保存在本机。
- **给 AI 的 GitHub 工具**：仓库列表/详情/设置（改公开或私有、描述、topics 等）、Issue、PR（创建、评审、合并）、Actions 工作流（查看、重跑）、分支、文件内容、提交记录、全局搜索；以及上传类工具（创建仓库、提交/批量推送文件、从本机目录直接推送、创建 Release、上传附件、删除文件）。

## 工作方式

- 插件服务端用令牌调用 GitHub REST API（`https://api.github.com`）。
- 插件详情页的设置面板通过本机路由把令牌交给服务端校验并保存到 `~/.dsh/github-connector/token.json`（权限 600）。
- AI 通过工具调用使用这些能力，例如：「列出我的仓库」「看看 mentalflow-c/dsh-workbuddy-hub-cost 的 PR」「帮我评审 PR #3」「重跑失败的 Actions」。

## 限制

- 需要能访问 `api.github.com` 的网络。
- 写操作会真实修改 GitHub 仓库，请确认后再让 AI 执行。
- 「从本机 Git 凭据导入」仅支持 Windows（读取 Git Credential Manager 的凭据）。
