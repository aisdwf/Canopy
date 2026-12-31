<h1 align="center">
  <img src="resources/icon.png" alt="" width="64" valign="middle" /> Canopy
</h1>

Canopy 是面向内网开发的桌面工作区。一个项目可以包含多个 Git 仓库。你可以在多个窗口中并行切换 Worktree、浏览文件、查看差异和跟踪 Gitea Issue。

**Finch** 是 Canopy 的内置编程 Agent。命令行与桌面端共用会话循环、编程工具和权限判断。Canopy 提供本地与远程工作区接入、审批界面、跨仓库派发、任务阶段、Gitea 和 SVN 等扩展。

桌面派发和向已有子会话发送消息时，Finch 取父会话与子会话有效权限中较低的一档。新子会话从默认设置起算，团队限制对双方都生效。`ask` 和 `auto` 每次派发都需要同意，批准只允许发送这条消息。`auto` 允许自动编辑文件，`full-access` 可自动派发，SVN 专用写操作始终单独审批。

## 无界面运行 Finch

安装开发依赖后，在环境中设置 `FINCH_BASE_URL` 和 `FINCH_MODEL`，需要鉴权时设置 `FINCH_API_KEY`。版本路径（如 `/v1`）默认使用 Chat Completions，显式填写 `/v1/responses` 使用 Responses。可用 `FINCH_REASONING_EFFORT` 指定网关支持的推理强度（如 `xhigh`）。从源码目录运行以下命令，使用和桌面端相同的核心循环。

```sh
pnpm finch "解释什么是工作树"
pnpm finch --workspace ./src --read "列出当前目录并简述结构"
pnpm finch --workspace ./my-project --agent "复现失败，修复并运行相关测试"
pnpm finch --workspace ./my-project --agent --resume "会话UUID" "继续验证"
```

默认只聊天。可重复传入 `--image 相对路径` 附加工作区图片，也可单独发送图片。`--read` 允许列目录、按文件名或内容搜索、读取文本及设置会话标题。`--agent` 还允许新建文件、精确替换和运行命令。两种工具模式都会读取根目录项目说明，文件内容和工具输出可发送至模型服务。

`--agent` 默认使用 `--permission ask`，每次写文件和运行命令前在终端确认。`auto` 自动批准文件更改，`full-access` 还自动批准普通 Shell 命令。需要确认时，非交互运行会拒绝该操作。Shell 以当前用户权限运行，可访问工作区之外的资源，仅在可信环境中授权。

会话 ID 输出到标准错误，历史保存在 `~/.canopy/finch-cli/`。在原工作区使用该 ID 续聊，每次调用单独选择工具和权限。Ctrl+C 取消当前请求。

## SVN 工作副本

在工作区所在主机安装 Subversion 命令行工具，将 `svn` 加入 PATH。通过“添加项目”选择已检出的目录，按文件夹打开。文件浏览器识别到 `.svn` 后会显示 **SVN** 按钮，也可以从“更多操作 → SVN 工作副本”打开看板。点文件预览差异，勾选文件后填写说明并确认提交。更新保留冲突供手动处理。

在已打开的工作区中运行以下命令。路径相对工作区根目录，可重复传入 `--file`。连接配对主机时同时指定 `--environment` 和 `--worktree`。

```sh
canopy svn status --json
canopy svn diff --file "src/示例.ts" --json
canopy svn add --file "src/新文件.ts" --yes --json
canopy svn commit --file "src/示例.ts" --file "src/新文件.ts" --message "更新示例" --yes --json
canopy svn update --yes --json
```

Finch 在已启用读取权限的工作副本根目录中提供 `svn` 工具。添加、更新和提交还需要写入权限，每次执行前都会请求审批。

## 本地开发

准备 Node.js 24.16 或更高的 24.x 版本、pnpm 12.18.0 和 [项目指定版本的 Bun](config/.bun-version)。编译原生依赖还需要 Python 3 与对应平台的 C++ 工具链。Windows 使用 Visual Studio Build Tools，macOS 使用 Xcode Command Line Tools。

```sh
pnpm install
pnpm dev
```

开发模式为不同的 Git Worktree 分配独立的配置和端口。运行 `pnpm build:icons` 可重新生成桌面图标，macOS 上还会生成 ICNS。[应用与 Agent 名称](src/shared/app-lifecycle/identity/app-identity.ts) · [图标源文件](resources/icon-source/canopy.png)

## 项目来源

Canopy 基于 Orca 修改，沿用 MIT 许可证。`orca` 命令和 `ORCA_*` 环境变量用于兼容现有工具及内网配置。[上游项目](https://github.com/stablyai/orca) · [许可证](LICENSE)
