// Also imported by the standalone release check. Keep this module dependency-free.
export const FLASH = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
const OLD_FLASH = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
export const GLM = "@cf/zai-org/glm-5.3";
export const DIALOGUE = "@cf/openai/gpt-oss-120b";
export const VISION = "@cf/qwen/qwen3.8-27b";
export const INKLING = "@cf/thinkingmachines/inkling-2-small";
export const productionModels = [FLASH, DIALOGUE, VISION].join(",");

export function modelOrder(setting?: string, photo = false) {
  // A retained Worker variable can still contain the original fallback list.
  // Upgrade that list only. An explicit single-model or disabled configuration stays so.
  const ids = new Set((setting ?? "").split(",").map(s => s.trim()).filter(Boolean)
    .map(id => id === OLD_FLASH ? FLASH : id));
  const list = [...ids].join(",");
  if (list === productionModels || list === [FLASH, GLM, INKLING].join(",")) {
    return [FLASH, photo ? VISION : DIALOGUE];
  }
  return [...ids];
}
