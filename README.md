<h1 align="center">
  <img src="resources/icon.png" alt="" width="64" valign="middle" /> Canopy
</h1>

Canopy 是面向内网开发的桌面工作区。一个项目可以包含多个 Git 仓库。你可以在多个窗口中并行切换 Worktree、浏览文件、查看差异和跟踪 Gitea Issue。

**Finch** 是 Canopy 的内置编程 Agent。当前主分支提供会话预览和上下文观测示例，模型接入在独立的 Harness 分支开发。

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
