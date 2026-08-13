# 欧欧之家 Android

这是与网页版共用同一套 HTML、图片和接口的 Android 工程。网页版仍由 Vercel 发布；Android 安装包使用 Capacitor 将仓库中的静态资源打进应用。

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

应用标识为 `com.ouoalways.home`，应用名为“欧欧之家”。应用内部网页来源固定为 `https://ouoalways.com`，以复用现有 API 的 CORS 配置。

当前 Android 版保留聊天、附件、相机和录音能力。网页推送通知不会直接继承到 Android WebView；需要时再单独接入 Android 原生通知。
