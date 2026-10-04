# 归汀应用图标 · 2026-10-04

奶油纸感小兔、浅粉蝴蝶结和小星星。由内置 `image_gen` 生成，尺寸导出仅缩放并移除附加元数据。图像为不透明正方形，由系统处理桌面圆角。

- `bunny-192-20261004.png` / `bunny-512-20261004.png`：PWA manifest。
- `bunny-apple-20261004.png`：180 × 180 Apple touch icon。
- `bunny-favicon-20261004.png`：48 × 48 浏览器图标。

更新图标时使用新文件名，同步 manifest、HTML 和 Service Worker 白名单，并提高缓存版本。保留 manifest id、scope、start_url，避免生成另一个应用身份。Chrome 144 起较大的图标变更可能需要在应用菜单的「Review app update」中确认；Safari 的桌面图标更新取决于系统安装机制。参考：https://developer.chrome.com/blog/improvements-to-web-app-updates

本轮生成提示词：

+ Use case: logo-brand. Create one finished square 1024x1024 mobile PWA application icon for a personal chat app called 归汀 (do NOT put the name or any text in the image). The app has an elegant Korean stationery aesthetic: cream paper, dusty rose, tiny stars, and a little bunny. Primary subject: a single irresistibly cute ivory-white bunny face with two soft rounded ears, one slightly bent, tiny deep cocoa dot eyes, a very small quiet mouth, and dusty pink blush. A subtle blush-pink ribbon tucked below its chin, very simple. One small four-point pale silver-pink star beside the upper ear. Make the bunny soft and tactile like a tiny porcelain/mochi keepsake, with restrained hand-painted shading and a crisp clear silhouette; sophisticated Korean illustration, not shiny 3D, not a generic emoji. Full-bleed opaque warm cream-pink background, very subtle paper texture. Center the entire rabbit and star within the middle 68 percent of the square so all meaningful features survive circular and rounded-square masking. The rabbit should be large, immediately legible and endearing at 48 pixels. Quiet, affectionate, refined, minimal, plenty of breathing room. Uniform background extends all the way to all four square corners. No device mockup, no drawn outer rounded-square tile, no border, no frame, no text, no lettering, no watermark, no extra characters, no complex scenery. Deliver the standalone artwork only.
