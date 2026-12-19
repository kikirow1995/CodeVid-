/** QA results in a run card: errors/warnings, captured frames, the vision review verdict. */
import { memo } from 'preact/compat';
import { useState } from 'preact/hooks';
import { ChevronDown, ChevronRight, CircleCheck, ScanEye, TriangleExclamationPoint } from 'lucide-preact';
import type { QaReport } from '../../../types';
import { Badge, openSheet, pluralize } from '../../kit';

function QaSectionImpl({ qa }: { qa: QaReport }) {
  const [open, setOpen] = useState(false);
  const problems = qa.errors.length + qa.warnings.length;
  const reviewFailed = qa.review && !qa.review.pass;
  const ok = qa.ok && !qa.errors.length && !reviewFailed;
  const issues = qa.review?.issues ?? [];
  return (
    <section class="sd-qa" aria-label="Quality check">
      <div class="sd-qa__head">
        <ScanEye size={16} aria-hidden="true" />
        <span class="sd-qa__title">Quality check</span>
        {ok ? (
          <Badge tone="success" icon={CircleCheck}>
            Passed
          </Badge>
        ) : (
          <Badge tone={qa.errors.length || reviewFailed ? 'danger' : 'warn'} icon={TriangleExclamationPoint}>
            {qa.errors.length ? pluralize(qa.errors.length, 'error') : reviewFailed ? 'Needs work' : pluralize(qa.warnings.length, 'warning')}
          </Badge>
        )}
      </div>
      {qa.screenshots.length > 0 && (
        <div class="sd-qa__shots" role="list" aria-label="Captured frames">
          {qa.screenshots.map((src, i) => (
            <button key={i} type="button" role="listitem" class="sd-qa__shot" onClick={() => openShot(qa.screenshots, i)} aria-label={`Frame ${i + 1} of ${qa.screenshots.length}`}>
              <img src={src} alt="" loading="lazy" decoding="async" />
            </button>
          ))}
        </div>
      )}
      {qa.review?.summary && <p class="sd-qa__review">{qa.review.summary}</p>}
      {(problems > 0 || issues.length > 0) && (
        <>
          <button type="button" class="sd-agent__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            {open ? 'Hide details' : `Details (${problems + issues.length})`}
          </button>
          {open && (
            <ul class="sd-qa__list">
              {qa.errors.map((e, i) => (
                <li key={`e${i}`} class="sd-qa__item sd-qa__item--error">
                  {e}
                </li>
              ))}
              {qa.warnings.map((w, i) => (
                <li key={`w${i}`} class="sd-qa__item sd-qa__item--warn">
                  {w}
                </li>
              ))}
              {issues.map((w, i) => (
                <li key={`r${i}`} class="sd-qa__item">
                  {w}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function openShot(shots: string[], start: number) {
  void openSheet<void>(() => <ShotViewer shots={shots} start={start} />, { title: 'Captured frames' });
}

function ShotViewer({ shots, start }: { shots: string[]; start: number }) {
  const [i, setI] = useState(start);
  return (
    <div class="sd-shotview">
      <img src={shots[i]} alt={`Captured frame ${i + 1}`} />
      {shots.length > 1 && (
        <div class="sd-shotview__dots" role="tablist" aria-label="Frames">
          {shots.map((_, j) => (
            <button key={j} type="button" role="tab" aria-selected={j === i} aria-label={`Frame ${j + 1}`} onClick={() => setI(j)} />
          ))}
        </div>
      )}
    </div>
  );
}

export const QaSection = memo(
  QaSectionImpl,
  (a, b) =>
    a.qa.ok === b.qa.ok &&
    a.qa.errors.length === b.qa.errors.length &&
    a.qa.warnings.length === b.qa.warnings.length &&
    a.qa.screenshots.length === b.qa.screenshots.length &&
    a.qa.screenshots[0] === b.qa.screenshots[0] &&
    a.qa.review?.pass === b.qa.review?.pass &&
    a.qa.review?.summary === b.qa.review?.summary,
);
