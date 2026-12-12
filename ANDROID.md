# 归汀 Android

Android 安装包使用 Capacitor 打包本地资源。入口源文件位于 `android/web/`，沿用原有应用接口与设备数据。由 Vercel 发布的归汀桌面使用 `design-preview/`。

## 本机准备

- Node.js 22 或更高版本
- Android Studio（包含 Android SDK 36 和 JDK 17 或更高版本）

## 在 Windows 上打开

在仓库根目录运行：

```powershell
npm install
npm run android:open
```

第二条命令会先复制最新网页资源、同步 Android 工程，再打开 Android Studio。随后选择模拟器或已开启 USB 调试的手机，点击 Run。

## 生成测试 APK

可以在 Android Studio 中选择 **Build > Build APK(s)**，也可以在 Git Bash / WSL 中运行：

```bash
npm run android:apk
```

测试 APK 会位于：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

GitHub 上的 `Android` 检查也会自动编译测试 APK，并将其保存为工作流产物 `ouo-home-debug-apk`。

## 每次网页代码更新后

```powershell
npm run android:sync
```

应用标识为 `com.ouoalways.home`，应用名为“归汀”。应用内部网页使用 `https://ouoalways.com` 作为 Capacitor 虚拟来源；没有配置远程 `server.url`，网页资源来自 APK。

构建脚本会对生成的 `dist/` 和同步后的 Android assets 执行 canonical transport 审计，确认聊天发送目标仍为 `https://api.ouoalways.com/relay/app/send`，并拒绝旧的 `/chat`、`APP_API_BASE` 和 Memory authority 路由。

当前 Android 版保留聊天、附件、相机和录音能力。网页推送通知不会直接继承到 Android WebView；需要时再单独接入 Android 原生通知。
