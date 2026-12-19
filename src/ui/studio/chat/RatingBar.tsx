/** Thumbs up/down on the latest result (+ optional feedback) → actions.rateResult. */
import { useState } from 'preact/hooks';
import { Send, ThumbsDown, ThumbsUp } from 'lucide-preact';
import type { Project } from '../../../types';
import { actions } from '../../../app/actions';
import { IconButton, TextInput, cx } from '../../kit';
import { fireAndForget } from '../lib/safe';

export function RatingBar({ project }: { project: Project }) {
  const rating = project.rating;
  const [asking, setAsking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [sent, setSent] = useState(false);

  const rate = (value: 1 | -1) => {
    const next = rating === value ? undefined : value;
    actions.haptic(next ? 'success' : 'light');
    fireAndForget(() => actions.rateResult(project.id, next));
    setAsking(!!next);
    setSent(false);
    setFeedback('');
  };
  const send = (e?: Event) => {
    e?.preventDefault();
    const text = feedback.trim();
    if (!text || !rating) return;
    fireAndForget(() => actions.rateResult(project.id, rating, text));
    setSent(true);
    setAsking(false);
  };

  return (
    <div class="sd-rate">
      <div class="sd-rate__row">
        <span class="sd-rate__q">{sent ? 'Thanks — Claude will use this next time.' : rating ? (rating > 0 ? 'Glad you like it.' : 'Sorry about that.') : 'How did it turn out?'}</span>
        <IconButton icon={ThumbsUp} label="Good result" pressed={rating === 1} class={cx('sd-rate__btn', rating === 1 && 'sd-rate__btn--up')} onClick={() => rate(1)} />
        <IconButton icon={ThumbsDown} label="Not good" pressed={rating === -1} class={cx('sd-rate__btn', rating === -1 && 'sd-rate__btn--down')} onClick={() => rate(-1)} />
      </div>
      {asking && (
        <form class="sd-rate__form" onSubmit={send}>
          <TextInput
            value={feedback}
            onValue={(v) => setFeedback(v.slice(0, 500))}
            placeholder={rating === -1 ? 'What should be better? (optional)' : 'What did you like? (optional)'}
            aria-label="Feedback"
            enterkeyhint="send"
          />
          <IconButton icon={Send} label="Send feedback" variant="primary" disabled={!feedback.trim()} onClick={() => send()} />
        </form>
      )}
    </div>
  );
}
