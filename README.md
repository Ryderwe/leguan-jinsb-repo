# Leguan 专属实用源 · jinsb 插件源

面向 iOS 27 **jinsb** 的个人自用插件源，包含两个本地运行的实用插件，纯本地逻辑、零联网。

## 包含插件

| 插件 | Bundle ID | 说明 |
| --- | --- | --- |
| **NotifShield · 通知降噪与锁屏隐私盾** | `com.leguan.jinsb.notifshield` | 按关键词 / App Bundle ID 静音营销骚扰通知；锁屏时自动遮罩指定 App 或验证码、余额、转账等敏感通知预览。支持「试运行模式（只写日志、不真拦截）」，白名单 App 永远放行。 |
| **EdgeQuickPanel · 侧边全能效率面板** | `com.leguan.jinsb.edgequickpanel` | 屏幕边缘半透明毛玻璃把手，轻点弹出效率面板：深色模式、低电量、手电筒、旋转锁、勿扰、飞行模式、一键清后台、截屏、锁屏、控制中心，外加 3 个自定义 App / URL 快捷入口。把手可上下拖动、闲置自动缩进，自动隐藏于锁屏和横屏。 |

## 添加到 jinsb

1. 打开 **jinsb → Sources（源）→ `+`**
2. 粘贴下面的 Raw 地址并确认：

```
https://raw.githubusercontent.com/Ryderwe/leguan-jinsb-repo/main/public/repo.json
```

3. 在源列表里找到 `Leguan 专属实用源`，安装 / 启用所需插件即可。
   - EdgeQuickPanel 需要 `bars`（面板）环境，仅支持 `only: bar`。

## 本地重新构建

所有插件源码在 `tweaks/<名字>/`（`package.json` + `tweak.js`，可选 `icon.png`），修改后运行：

```bash
python3 build.py
```

脚本会重新生成 `public/repo.json` 和 `public/packages/*.json`（含 `sha256` 校验值）。提交并推送到 `main` 后，Raw 地址即时生效；如果 jinsb 有缓存，刷新源即可。

## 说明与测试状态

> ⚠️ 诚实提示：这些脚本是为 **iOS 27 的 jinsb** 环境编写的，**目前还没有在真机 iOS 27 设备上实测过**，hook 的类名、方法名与行为可能因系统版本或 jinsb 版本不同而有差异。

首次使用建议：

- **NotifShield**：先把「试运行模式（`dryRun`）」打开，观察 jinsb 日志页里搜索 `[NotifShield]` 的输出，确认命中记录符合预期后再关闭试运行、真正拦截或遮罩。
- **EdgeQuickPanel**：启用后在 jinsb 日志页搜索 `[EdgeQuickPanel]`，看到 `已就绪 · 侧边: …` 说明挂钩成功；若出现异常可先关闭开关排查。

如遇到不生效或报错，请把 jinsb 日志里对应前缀的几行记录下来再调整脚本。
