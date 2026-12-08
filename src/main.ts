import { createApp } from "vue";
import App from "./wanshi/App.vue";
import "./wanshi/styles.css";
import "./wanshi/ui/theme/themes.css";
import "./wanshi/ui/theme/paper-ink.css";
import { initEnhancements } from "./wanshi/enhancements";
import { initZzExt } from "./wanshi/ui/zzExt";
import { initSceneFraming } from "./wanshi/ui/sceneFraming";
import "./wanshi/ui/zzBgApi";

initZzExt();
initSceneFraming();
initEnhancements();
createApp(App).mount("#app");
