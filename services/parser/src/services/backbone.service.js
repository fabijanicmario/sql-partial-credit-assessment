import { python } from "pythonia";

let backboneInstance = null;
let initPromise = null;

export async function getBackbone() {
  if (backboneInstance) {
    return backboneInstance;
  }
  if (!initPromise) {
    initPromise = (async () => {
      const initP = python("../backbone/backbone.py");
      const timeoutP = new Promise((_, reject) => {
        setTimeout(() => reject(new Error("Python initialization timeout")), 30000);
      });
      backboneInstance = await Promise.race([initP, timeoutP]);
      console.log("[✅] Python backbone pokrenut (shared instance)");
      return backboneInstance;
    })();
  }
  return initPromise;
}