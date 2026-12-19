/** Inspiring example prompts: tap to fill the composer. */
import { cx } from '../kit';
import { useExampleFill } from './CreateComposer';
import { EXAMPLE_PROMPTS, kindChoice } from './kinds';

export function ExamplePrompts({ variant, limit }: { variant: 'rail' | 'list'; limit?: number }) {
  const fill = useExampleFill();
  const items = limit ? EXAMPLE_PROMPTS.slice(0, limit) : EXAMPLE_PROMPTS;
  return (
    <div class={cx('pj-examples', `pj-examples--${variant}`)} role="list" aria-label="Example ideas">
      {items.map((ex) => {
        const c = kindChoice(ex.choice);
        const Icon = c.icon;
        return (
          <button
            key={ex.title}
            type="button"
            role="listitem"
            class={cx('pj-example', `pj-tone--${c.kind === 'auto' ? 'auto' : c.kind}`)}
            onClick={() => fill(ex.prompt, ex.choice)}
            aria-label={`Use idea: ${ex.title}. ${ex.prompt}`}
          >
            <span class="pj-example__kind">
              <span class="pj-example__icon">
                <Icon size={14} aria-hidden="true" />
              </span>
              {c.label}
            </span>
            <span class="pj-example__title">{ex.title}</span>
            {variant === 'rail' && <span class="pj-example__prompt">{ex.prompt}</span>}
          </button>
        );
      })}
    </div>
  );
}
