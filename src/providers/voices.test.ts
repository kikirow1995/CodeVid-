import { describe, expect, it } from 'vitest';
import { applyStyle, audioTags, withAvoid } from './style';
import { nearestAspect, openaiImageSize } from './sizes';
import { ELEVENLABS_VOICES, GEMINI_VOICES, KOKORO_VOICES, OPENAI_VOICES, looksLikeElevenLabsId, matchVoice, traitsOf } from './voices';

describe('voice matching', () => {
  it('resolves ids and names exactly', () => {
    expect(matchVoice('nova', OPENAI_VOICES)?.id).toBe('nova');
    expect(matchVoice('Charon', GEMINI_VOICES)?.id).toBe('Charon');
    expect(matchVoice('charon', GEMINI_VOICES)?.id).toBe('Charon');
    expect(matchVoice('21m00Tcm4TlvDq8ikWAM', ELEVENLABS_VOICES)?.name).toBe('Rachel');
  });

  it('matches descriptive names', () => {
    expect(matchVoice('deep male narrator', OPENAI_VOICES)?.id).toBe('onyx');
    expect(matchVoice('warm British storyteller, older man', ELEVENLABS_VOICES)?.name).toBe('George');
    expect(matchVoice('young energetic woman', GEMINI_VOICES)?.gender).toBe('female');
    expect(matchVoice('gravelly man', GEMINI_VOICES)?.id).toBe('Algenib');
    expect(matchVoice('soft whispery girl', KOKORO_VOICES)?.id).toBe('af_nicole');
    expect(matchVoice('a British woman reading the news', ELEVENLABS_VOICES)?.name).toBe('Alice');
  });

  it('never picks the wrong gender when one is asked for', () => {
    for (const list of [OPENAI_VOICES, GEMINI_VOICES, ELEVENLABS_VOICES, KOKORO_VOICES]) {
      expect(matchVoice('calm female voice', list)?.gender).toBe('female');
      expect(matchVoice('friendly guy', list)?.gender).toBe('male');
    }
  });

  it('falls back to the default voice when nothing matches', () => {
    expect(matchVoice(undefined, GEMINI_VOICES, 'Kore')?.id).toBe('Kore');
    expect(matchVoice('zzz qqq', OPENAI_VOICES, 'marin')?.id).toBe('marin');
  });

  it('extracts traits from free text', () => {
    expect([...traitsOf('Deep, authoritative male narrator with a British accent')].sort()).toEqual(
      ['authoritative', 'british', 'deep', 'male', 'narration'].sort(),
    );
    expect(looksLikeElevenLabsId('JBFqnCBsd6RMkjVDRZzb')).toBe(true);
    expect(looksLikeElevenLabsId('deep male narrator')).toBe(false);
  });

  it('ships the 30 Gemini prebuilt voices and 13 OpenAI voices', () => {
    expect(GEMINI_VOICES).toHaveLength(30);
    expect(new Set(GEMINI_VOICES.map((v) => v.id)).size).toBe(30);
    expect(OPENAI_VOICES).toHaveLength(13);
  });
});

describe('prompt helpers', () => {
  it('adds style direction and negative prompts', () => {
    expect(applyStyle('a fox in snow', 'auto')).toBe('a fox in snow');
    expect(applyStyle(' a fox ', 'claymation')).toMatch(/^a fox\n\nStyle: claymation stop-motion/);
    expect(withAvoid('city', ' text, watermarks ')).toBe('city\n\nAvoid: text, watermarks.');
    expect(withAvoid('city', undefined)).toBe('city');
  });

  it('turns delivery directions into Eleven audio tags', () => {
    expect(audioTags('warm, excited and whispering')).toBe('[warm] [excited] [whispering] ');
    expect(audioTags('')).toBe('');
  });
});

describe('sizes', () => {
  it('maps aspects to GPT Image custom sizes (multiples of 16) and legacy sizes', () => {
    expect(openaiImageSize('gpt-image-2.6-sunburst', '16:9')).toBe('2048x1152');
    expect(openaiImageSize('gpt-image-2.5-flare', '4:5')).toBe('1280x1600');
    expect(openaiImageSize('gpt-image-2', '21:9')).toBe('2240x960');
    expect(openaiImageSize('gpt-image-1.5', '9:16')).toBe('1024x1536');
    expect(openaiImageSize('gpt-image-1.5', '1:1')).toBe('1024x1024');
    for (const aspect of ['16:9', '9:16', '1:1', '4:5', '21:9'] as const) {
      const [w, h] = openaiImageSize('gpt-image-2.6-sunburst', aspect).split('x').map(Number) as [number, number];
      expect(w % 16).toBe(0);
      expect(h % 16).toBe(0);
      expect(w * h).toBeGreaterThanOrEqual(655_360);
      expect(w * h).toBeLessThanOrEqual(8_294_400);
    }
  });

  it('picks the nearest supported aspect', () => {
    expect(nearestAspect('1:1', ['16:9', '9:16'])).toBe('16:9');
    expect(nearestAspect('4:5', ['16:9', '9:16'])).toBe('9:16');
    expect(nearestAspect('21:9', ['16:9', '4:3', '1:1'])).toBe('16:9');
    expect(nearestAspect('4:5', ['16:9', '4:3', '1:1', '3:4', '9:16'])).toBe('3:4');
  });
});
