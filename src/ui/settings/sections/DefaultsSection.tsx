/** Defaults for new projects: kind, style, aspect ratio and length. */
import { SlidersHorizontal } from 'lucide-preact';
import { settings } from '../../../app/state';
import type { AspectRatio, ProjectKind, StyleId } from '../../../types';
import { Chip, ChipRow, cx, Slider } from '../../kit';
import { tick } from '../../shell/guard';
import { ASPECTS, DEFAULT_KINDS, DURATION_PRESETS, nearestPreset, shortDuration, STYLES, styleName } from '../catalog';
import { Group, Panel, Row } from '../parts';
import { saveSettings, useDraftValue } from '../save';

/** Width:height for drawing an aspect frame. */
function ratio(a: AspectRatio): number {
  const [w, h] = a.split(':').map(Number);
  return w > 0 && h > 0 ? w / h : 1;
}

export function DefaultsSection() {
  const d = settings.value.defaults;
  const [durIndex, setDurIndex] = useDraftValue(nearestPreset(d.durationSec), (i) => saveSettings({ defaults: { durationSec: DURATION_PRESETS[i] } }));

  const setKind = (kind: ProjectKind) => {
    tick('light');
    saveSettings({ defaults: { kind } });
  };
  const setAspect = (aspect: AspectRatio) => {
    tick('light');
    saveSettings({ defaults: { aspect } });
  };
  const setStyle = (style: StyleId) => {
    tick('light');
    saveSettings({ defaults: { style } });
  };

  return (
    <Group id="defaults" icon={SlidersHorizontal} title="New project defaults" lead="Used when your prompt doesn't say otherwise.">
      <Panel>
        <Row label="Kind" stack>
          <ChipRow wrap label="Default kind">
            {DEFAULT_KINDS.map((k) => (
              <Chip key={k.value} selected={d.kind === k.value} onClick={() => setKind(k.value)}>
                {k.label}
              </Chip>
            ))}
          </ChipRow>
        </Row>
        <Row label="Aspect ratio" stack>
          <div class="st-aspects" role="radiogroup" aria-label="Default aspect ratio">
            {ASPECTS.map((a) => {
              const r = ratio(a.value);
              return (
                <button key={a.value} type="button" role="radio" aria-checked={d.aspect === a.value} class={cx('st-aspect', d.aspect === a.value && 'st-aspect--on')} onClick={() => setAspect(a.value)}>
                  <span class="st-aspect__frame" aria-hidden="true">
                    <span style={{ width: r >= 1 ? '100%' : `${r * 100}%`, height: r >= 1 ? `${100 / r}%` : '100%' }} />
                  </span>
                  <span class="st-aspect__label">{a.label}</span>
                  <span class="st-aspect__hint">{a.hint}</span>
                </button>
              );
            })}
          </div>
        </Row>
        <div class="st-row st-row--stack">
          <Slider label="Length" value={durIndex} min={0} max={DURATION_PRESETS.length - 1} onChange={setDurIndex} format={(i) => shortDuration(DURATION_PRESETS[i])} />
          <span class="st-row__hint">For videos, reels and movies. Games and worlds run as long as you play.</span>
        </div>
      </Panel>
      <Panel>
        <Row label="Style" hint={d.style === 'auto' ? 'Auto: Claude matches the style to your idea.' : styleName(d.style)} stack>
          <div class="st-styles" role="radiogroup" aria-label="Default style">
            {STYLES.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={d.style === s.id} class={cx('st-style', d.style === s.id && 'st-style--on')} onClick={() => setStyle(s.id)}>
                <span class="st-style__swatch" style={{ background: s.swatch }} aria-hidden="true" />
                <span class="st-style__name">{s.name}</span>
              </button>
            ))}
          </div>
        </Row>
      </Panel>
    </Group>
  );
}
