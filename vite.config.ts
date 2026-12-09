import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

const proxy = { "/functions/v1/app": "http://127.0.0.1:8000" };

export default defineConfig({
  plugins: [vue()],
  base: "./",
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  server: { host: "127.0.0.1", proxy },
  preview: { host: "127.0.0.1", proxy },
  build: {
    outDir: "dist",
    // P2-7：图片不再全量内联——100MB 上限等于“全部内联”，灵石贴图（2.4MB）被塞进懒加载的
    // stoneScene chunk（3.7MB）。降到 4KB 后只有极小图标内联，大图走 dist/assets/ 静态文件。
    // 青鸾卷轴仍内联（themes.css 里写死 ?inline，是刻意选择，不动）；离线单文件不是产品要求
    //（构建本就是 index.html + assets/ 多文件，部署走整个 dist/），故不保留全量内联。
    // CSS 不另拆：cssCodeSplit 默认已开，三份 CSS 各只 import 一次、无重复；单入口应用的首屏 CSS 本就一份。
    assetsInlineLimit: 4096,
  },
});
