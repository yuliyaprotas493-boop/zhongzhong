<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { createVersionCheck, freshReloadUrl } from "../core/versionCheck";

const props = defineProps<{ buildId: string }>();
const version = ref<string | null>(null);
const leaving = ref(false);
let leaveTimer: ReturnType<typeof setTimeout> | undefined;
const checker = createVersionCheck(props.buildId);
let timer: ReturnType<typeof setInterval> | undefined;
let checking = false;
async function check() {
  if (checking) return;
  checking = true;
  try {
    const id = await checker.check(`${import.meta.env.BASE_URL}version.json`);
    if (id) version.value = id;
  } finally { checking = false; }
}
function close() {
  if (version.value) checker.dismiss(version.value);
  // 先播退场再卸载，不硬切；reduced-motion 下 CSS 无过渡，延时无感。
  leaving.value = true;
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => { version.value = null; leaving.value = false; }, 250);
}
function visible() { if (document.visibilityState === "visible") void check(); }
function reload() {
  // Remember this build before refreshing: if the refreshed page still
  // mismatches version.json (stale deploy/CDN), don't loop the notice.
  if (version.value) checker.dismiss(version.value);
  location.replace(freshReloadUrl(location.href, version.value ?? ""));
}
onMounted(() => {
  // Arrived via a cache-busting refresh: drop the marker so the URL stays clean.
  if (location.search.includes("_v=")) {
    const url = new URL(location.href);
    url.searchParams.delete("_v");
    history.replaceState(null, "", url.href);
  }
  if (!props.buildId) return;
  void check();
  timer = setInterval(check, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", visible);
});
onUnmounted(() => {
  if (timer) clearInterval(timer);
  document.removeEventListener("visibilitychange", visible);
});
</script>

<template>
  <div v-if="version" class="version-notice" :class="{ leaving }" role="status">
    <span>有新版本</span>
    <button type="button" @click="reload">刷新</button>
    <button type="button" aria-label="关闭" @click="close">×</button>
  </div>
</template>

<style scoped>
@layer components {

.version-notice { position: fixed; z-index: 950; top: max(8px, env(safe-area-inset-top)); left: 50%; transform: translateX(-50%); opacity: 1; transition: opacity 180ms var(--ease-out), transform 240ms var(--spring-gentle); display: flex; align-items: center; gap: 10px; padding: 6px 8px 6px 14px; white-space: nowrap; font-size: 14px; background: #fff; color: #18191c; border: 1px solid #e7e0d2; border-radius: 22px; box-shadow: 0 2px 8px #4a3b2414; }
@starting-style { .version-notice { opacity: 0; transform: translateX(-50%) translateY(-10px); } }
.version-notice.leaving { opacity: 0; transform: translateX(-50%) translateY(-10px); pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .version-notice { transition: none; } }
.version-notice button { color: inherit; background: #f6f3ec; border: 1px solid #e7e0d2; border-radius: 16px; padding: 4px 14px; min-height: 44px; min-width: 44px; white-space: nowrap; cursor: pointer; font: inherit; }

}
</style>
