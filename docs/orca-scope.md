# Canopy 桌面端首版范围

以 Orca 1.4.322 为参考。先让日常工作能在精简后的界面完成。裁剪以用户能看到和触发的入口为准，底层代码按后续维护需要清理。

## 左侧导航

| 区域          | 首版行为                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------- |
| 项目 / 工作区 | 作为默认入口。保留多仓库项目、Worktree 列表、搜索、切换和多窗口操作。                             |
| Bot           | 保留现有入口和工作面板。先用实际任务验证派发、进度整理和结果汇总。                                |
| 活动          | 移除独立视图、铃铛和切换入口。工作进度仍能从 Worktree 卡片和 Bot 面板查看。                       |
| 任务          | 直接进入内网 Gitea Issue 检索。结果显示所属仓库、编号、标题和状态，支持查看详情、追溯关联工作区。 |
| 自动化        | 保留能力。暂定收进「更多」，Bot 面板仍可管理自己的自动化。                                        |
| 移动端        | 移除桌面上的移动端入口、配对引导和相关设置。                                                      |

同一规则覆盖普通侧边栏、图标导航栏、菜单、命令搜索和快捷键。恢复上次窗口时，已移除的视图回到项目列表。

## 工作区与会话

- **Worktree** 沿用 Orca 的基本组织方式。目录位置、多仓库布局、随工作区传给 Harness 的上下文留到工作流设计时确定。
- **中间区** 新建 Agent 会话直接进入自建 Agent Finch，移除外部 Agent 选择器。Finch 可在不同 Worktree 和窗口中各自运行，模型专属配置由 Harness 管理。终端、编辑器和 Diff 暂按独立开发工具保留。
- **右侧栏** 整体保留，按实际使用再逐项调整。

## 首次验证建议

1. **日常切换** 在两个窗口分别打开不同 Worktree，搜索、切换再重启。检查窗口能回到对应目录，工作区状态可见，活动和移动端入口不会重新出现。
2. **Gitea 追溯** 用本地模拟数据准备两个仓库的同号 Issue。从任务页选中其中一个，关联工作区后重新打开，确认能回到正确仓库的原 Issue。复用 Orca 的 PR 创建流程。
3. **Bot 试用** 手动拆出「修改 → 测试 → 汇总」三步。让测试故意失败一次，观察 Bot 能否标明失败步骤和对应 Worktree，修复后继续并汇总。以此决定是否需要定制编排。自建 Harness 的派发兼容性和内网模型表现分别验证。

## 上游依据

Orca 将任务来源和 PR 操作分开实现。现有 Gitea 代码可处理 PR，任务页与新建工作区都需要补入 Gitea Issue 来源。[任务来源](https://github.com/stablyai/orca/blob/f2b060866097cdd9498cb343c7cac2470aeb665e/src/shared/work-items/task-providers.ts) · [工作区来源](https://github.com/stablyai/orca/blob/f2b060866097cdd9498cb343c7cac2470aeb665e/src/shared/new-workspace/workspace-source.ts) · [Gitea PR](https://github.com/stablyai/orca/blob/f2b060866097cdd9498cb343c7cac2470aeb665e/src/main/gitea/pull-request-creation.ts)

Bot 能从本地聊天接收任务并派给独立工作区中的执行会话。编排层记录依赖、执行状态和回报，由协调者推进后续任务。[Bot 工作流](https://github.com/stablyai/orca/blob/f2b060866097cdd9498cb343c7cac2470aeb665e/docs/site/content/docs/bots/index.mdx) · [任务编排](https://github.com/stablyai/orca/blob/f2b060866097cdd9498cb343c7cac2470aeb665e/docs/site/content/docs/cli/orchestration.mdx)
