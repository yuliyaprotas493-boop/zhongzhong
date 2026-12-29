import {mountMotion} from './wanshi/ui/motion'
import {installShellRecovery} from './wanshi/ui/shellRecovery'
import './wanshi/ui/readingPreferences'
import {createApp} from 'vue'
import type {Launch} from './main'
import App from "./wanshi/App.vue";
import "./wanshi/ui/theme/universal-tokens.css";
import "./wanshi/styles.css";
import "./wanshi/ui-redo-compact.css";
import "./wanshi/ui/theme/palette.css";
import "./wanshi/ui/theme/layout.css";
import "./wanshi/ui/theme/story-controls.css";
import "./wanshi/ui/theme/shell.css";
import "./wanshi/ui/theme/measure-flow.css";
import "./wanshi/ui/theme/nav-unify.css";
import "./wanshi/ui/theme/edition.css";
import "./wanshi/ui/theme/skeleton.css";
import { initEnhancements } from "./wanshi/enhancements";

// The notice remains a separate Vue tree, but its owner is the app runtime.
import VersionNotice from "./wanshi/ui/VersionNotice.vue";
declare const __BUILD_ID__: string;
export function mountRuntime(launch?:Launch) {
  const app=createApp(App,{launch})
  const disposeRecovery=installShellRecovery(app)
  const disposeEnhancements=initEnhancements()
  const disposeMotion=mountMotion()
  app.onUnmount(disposeRecovery)
  app.onUnmount(disposeEnhancements)
  app.onUnmount(disposeMotion)
  try { app.mount("#app") }
  catch (error) { disposeRecovery(); disposeEnhancements(); disposeMotion(); throw error }
  if (__BUILD_ID__ && location.protocol !== 'file:') {
    const noticeRoot=document.createElement("div")
    document.body.appendChild(noticeRoot)
    const notice=createApp(VersionNotice,{buildId:__BUILD_ID__})
    try { notice.mount(noticeRoot) }
    catch (error) { noticeRoot.remove(); console.warn('Version notice mount failed',error); return app }
    app.onUnmount(()=>{notice.unmount(); noticeRoot.remove()})
  }
  return app
}
