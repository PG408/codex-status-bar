# 彩色菜单栏图标验证

实现前记录的失败方式：Default 仍加载模板/星形；菜单栏和列表来源不一致；彩色图标被 tint 或整体透明度修改；状态圆点映射重复或已读完成仍显示绿点；动画缓存导致不呼吸、警告不闪烁或顺带重置计时；没有可见会话时带点或丢失最近来源；Pet 行为改变；完成短暂提示被动画覆盖；高分屏尺寸、浅深色背景圈或图标缺失回退不可辨认。

## 实现

- Default 复用现有 `ApplicationIconStore`，使用与列表行相同的来源 bundle id、缓存图像及 16pt 大小。菜单栏采用 18pt 图标槽，输出非模板彩色图像。
- 菜单栏与列表行复用 `SessionMenuRules.status`、`SessionStatusDrawing` 的颜色和圆点绘制。权限红、输入橙、运行蓝、未读完成绿，其余无点。
- 运行圆点以 3.2 秒周期在 0.6–1 透明度间呼吸；工具超过 180 秒时，圆点每 0.2 秒在 1 / 0.12 透明度间切换。来源图像保持原颜色、大小和透明度。
- 动画定时器只为 Default 的蓝色运行点启动。轮询保持 0.4 秒，普通评估不重置动画相位；帧号进入位图缓存键。
- 无可见会话时，最近活动的保留会话提供来源图标，不显示点；完全无会话时回退 Codex。图标未安装时回退与列表相同的 Cx/Cl 缩写。
- Pet 仍调用原来的绘制与帧规则，Default 的圆点动画不进入 Pet 路径。计时起点和标签保持原值；短暂完成提示使用其完成会话的同一缓存彩色图标。
- 移除未使用的模板加载、着色、旋转/缩放绘制代码。构建不再复制旧模板图片；仓库中的历史资源未删除。

## 文件变更

| 文件 | 摘要 |
|---|---|
| `Sources/StatusBarIconRules.swift` (新增) | 来源回退、复用列表状态映射、动画启停与透明度计算的纯规则。 |
| `Sources/ApplicationStatusIconRenderer.swift` (新增) | 彩色图标合成、缩写回退，以及菜单栏/列表共享的圆点颜色与背景圈绘制。 |
| `Sources/main.swift` | 主会话图标来源、无可见会话回退、独立动画定时器、帧缓存键和完成提示接入；清理旧模板代码。 |
| `Sources/MenuViews.swift` | 列表圆点改用共享绘制与颜色函数；后续视觉修复改为选中时保留状态色、使用白色描边。 |
| `Sources/SessionMenuRules.swift` | Default 图标选择统一为来源应用图标，Pet 分支保留。 |
| `build.sh` | 停止打包旧 Codex 模板图片，版本仍为 0.1.11。 |
| `scripts/verify-color-status-icons-e2e.js` (新增) | 临时 HOME 中运行真实 writer，调用生产图标/渲染/定时器方法；输出 JSON 报告和深浅色图标截图。 |
| `scripts/verify-completion-notices-e2e.js` | 更新共享绘制依赖，继续回放完成提示。 |
| `scripts/verify-rename-migration-e2e.js` | 更新 Default 选择及共享绘制依赖。 |
| `scripts/verify-menu-model.js` | 验证彩色来源、共享规则、动画缓存及停止打包模板。 |
| `docs/visual-status.md` | 新的彩色图标、圆点、动画、回退和 Pet 契约。 |
| `README.md` | 同步 Default 图标说明。 |
| `docs/color-status-icons-validation.md` (新增) | 失败方式、文件摘要、验证证据与边界。 |

执行期间另一次操作已将之前的工作提交为 `3f31de9`，并移除旧验证文档。本轮保留这一基线，没有恢复被移除文档；未执行 commit、push 或版本变更。

## 验证结果

最终全量报告：[report.json](../.tmp/color-status-icons-validation/20261128-171628/report.json)。保存每条命令的完整 stdout/stderr、退出码、耗时和真实配置前后哈希。21 个 verify、23 组事件回放和构建全部通过，没有失败脚本；`git diff --check` 通过。

| 命令 | 结果 |
|---|---|
| `node scripts/verify-claude-support-e2e.js` | 通过，包含上一项 host 匹配、删除及缺失回归 |
| `node scripts/verify-color-status-icons-e2e.js` | 通过，278 项检查 |
| `node scripts/verify-completion-notices-e2e.js` | 通过 |
| `node scripts/verify-completion-sound-e2e.js` | 通过 |
| `node scripts/verify-fixed-hooks-e2e.js` | 通过 |
| `node scripts/verify-hook-manager.js` | 通过 |
| `node scripts/verify-menu-model.js` | 通过 |
| `node scripts/verify-phase4-lifecycle.js` | 通过 |
| `node scripts/verify-polling-rules.js` | 通过 |
| `node scripts/verify-preference-migration.js` | 通过 |
| `node scripts/verify-rename-migration-e2e.js` | 通过 |
| `node scripts/verify-session-index.js` | 通过 |
| `node scripts/verify-session-kind.js` | 通过 |
| `node scripts/verify-session-opening-e2e.js` | 通过 |
| `node scripts/verify-session-surface.js` | 通过 |
| `node scripts/verify-session-visibility.js` | 通过 |
| `node scripts/verify-status-item-bitmap-renderer.js` | 通过 |
| `node scripts/verify-swift-state-rules.js` | 通过 |
| `node scripts/verify-task-timing-e2e.js` | 通过 |
| `node scripts/verify-thread-metadata-store.js` | 通过 |
| `node scripts/verify-transcript-turn-store.js` | 通过 |
| `node scripts/replay-hook-fixtures.js --report …/fixtures.json` | 23 组全部通过 |
| `./build.sh` | 通过，产出 `build/AgentStatusBar.app` |

所有安装及状态写入均使用临时 HOME/目录，应用启动由假 open 或测试外壳替代。测试没有启动新版菜单栏应用；真实钩子配置与偏好文件哈希在复验前后一致。

专项检查覆盖：两个提供方及各状态、真实 writer 来源、1x/2x 彩色像素与背景圈、来源缓存、动画缓存更新、呼吸范围、3 分钟警告阈值、圆点闪烁时来源图像像素不变、无可见/无会话回退、缺失应用、Pet 位图与原绘制一致、动画不覆盖完成提示、完成提示消失后恢复计时显示。

专项证据：[278 项检查报告](../.tmp/color-status-icons-e2e/run-mWeTQq/report.json)、[浅色截图](../.tmp/color-status-icons-e2e/run-mWeTQq/icons-light.png)、[深色截图](../.tmp/color-status-icons-e2e/run-mWeTQq/icons-dark.png)。上一项 Claude 删除修复也在本轮 [Claude 原生回放](../.tmp/claude-support-e2e/run-wMrkZ1/report.json) 中通过回归。

## 真机确认边界

截图使用合成彩色图标验证缓存和像素，未将 Codex/Claude logo 打包。实际 NSWorkspace 图标查询、不同菜单栏透明度/高度、壁纸背景和动画观感仍需运行新构建确认。

## 后续两项视觉修复

选中行现在保留蓝/红/橙/绿圆心，使用 1.5pt 白色描边。普通行仍使用背景色描边，普通菜单栏圆点绘制不变。状态映射继续复用纯规则；选择状态只改变描边。

完成提示标题去掉对号前缀，截断和 +N 不变。提示图标使用纯规则给出的静止绿色完成点，不随底层运行动画闪烁，也不改写已读/未读记录；权限和输入请求仍优先。

本次更新 `ApplicationStatusIconRenderer.swift`、`MenuViews.swift`、`CompletionNoticeRules.swift`、`main.swift`，以及 completion/color/rename/menu-model 验证脚本。契约已同步至 `docs/sessions-menu.md` 和 `docs/visual-status.md`。

最新全量证据：[报告](../.tmp/menu-visual-fixes-validation/20261128-172806/report.json)。21 个 verify、23 组回放、`./build.sh` 和 `git diff --check` 全部通过，无失败输出；临时 HOME 复验前后真实配置哈希一致，未提交，版本不变。

- [完成提示及行样式专项：100 项检查](../.tmp/completion-notices-e2e/run-zkL7wH/report.json)
- [普通/选中行浅色截图](../.tmp/completion-notices-e2e/run-zkL7wH/menu-light.png)、[深色截图](../.tmp/completion-notices-e2e/run-zkL7wH/menu-dark.png)
- [菜单栏及完成图标专项：284 项检查](../.tmp/color-status-icons-e2e/run-NOAOcH/report.json)
- [完成提示浅色截图](../.tmp/color-status-icons-e2e/run-NOAOcH/banner-light.png)、[深色截图](../.tmp/color-status-icons-e2e/run-NOAOcH/banner-dark.png)
