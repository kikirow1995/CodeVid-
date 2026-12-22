/**
 * Media providers: realistic images, video, voices, sound effects and music from the user's own
 * OpenAI / ElevenLabs / Google Gemini / fal.ai keys, called directly from the device (or through the
 * optional CORS relay in proxy/). See README.md in this folder for the verified API surface.
 */
export { PROVIDERS, AUTO_ORDER, TIMEOUTS, supports } from './catalog';
export { createProviderService, type ProviderServiceOptions } from './service';
export { ProviderError, PROVIDER_NAMES, isProviderError } from './errors';
export { fixExtension, extensionForMime } from './bytes';
export { STYLE_PROMPTS } from './style';
export { FAL_MODELS } from './clients/fal-models';
