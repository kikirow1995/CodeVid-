/** First run: welcome → connect Claude → optional media providers → finish. Keyboard-safe, 320 px to tablets. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowRight, ChevronLeft } from 'lucide-preact';
import { actions } from '../../app/actions';
import { connectionState, inClaudeApp, route, settings } from '../../app/state';
import { Button, cx } from '../kit';
import { attempt, tick } from '../shell/guard';
import { navigate } from '../shell/navigation';
import { prefersReducedMotion } from '../shell/platform';
import { ConnectStep } from './ConnectStep';
import { FinishStep } from './FinishStep';
import { clampStep, footerFor, isConnected, stepsFor, type StepId } from './flow';
import { MediaStep } from './MediaStep';
import { useStepHistory } from './step-history';
import { WelcomeStep } from './WelcomeStep';
import './onboarding.css';

const STEP_NAMES: Record<StepId, string> = { welcome: 'Welcome', connect: 'Connect Claude', media: 'Media providers', finish: 'Finish' };

export function OnboardingScreen() {
  const order = stepsFor(inClaudeApp.value);
  // Steps are history entries: the system back button goes back a step, not out of the app.
  const steps = useStepHistory(order.length);
  const { index, direction } = steps;
  const [finishing, setFinishing] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const step = order[clampStep(index, order.length)];
  const s = settings.value;
  const connected = isConnected(s, connectionState.value.status, inClaudeApp.value);
  const providerKeys = Object.values(s.providers.keys).filter(Boolean).length;
  const footer = footerFor(step, { connected, providerKeys });

  // New step: back to the top, and move focus to its heading for screen readers.
  useEffect(() => {
    window.scrollTo(0, 0);
    const heading = body.current?.querySelector<HTMLElement>('.ob-title');
    if (index > 0) heading?.focus({ preventScroll: true });
  }, [index]);

  // Keep a focused field visible above the keyboard and the fixed footer.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const onFocus = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (!target.matches('input, textarea')) return;
      setTimeout(() => target.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }), 320);
    };
    el.addEventListener('focusin', onFocus);
    return () => el.removeEventListener('focusin', onFocus);
  }, []);

  const go = (to: number) => {
    if (clampStep(to, order.length) === index) return;
    tick('light');
    steps.go(to);
  };

  const finish = async () => {
    if (finishing) return;
    setFinishing(true);
    tick('success');
    // Finishing replaces the onboarding entry with the next screen: drop the step entries first, so
    // back from there doesn't walk into setup again.
    await steps.unwind();
    await attempt(() => actions.completeOnboarding(), "Couldn't finish setting up");
    setFinishing(false);
    // completeOnboarding normally routes to Projects; make sure we never stay here.
    if (route.value.name === 'onboarding' && settings.value.onboarded) navigate({ name: 'projects' }, { replace: true });
    else if (route.value.name === 'onboarding') steps.restore();
  };

  const primary = () => (step === 'finish' ? void finish() : go(index + 1));

  return (
    <div class="ob-screen">
      <header class="ob-top">
        <div class="ob-top__inner">
          {footer.back ? (
            <button type="button" class="ob-back" onClick={() => go(index - 1)} aria-label="Back">
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
          ) : (
            <span class="ob-back ob-back--placeholder" aria-hidden="true" />
          )}
          <div class="ob-dots" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={order.length} aria-valuenow={index + 1} aria-valuetext={`Step ${index + 1} of ${order.length}: ${STEP_NAMES[step]}`}>
            {order.map((id, i) => (
              <span key={id} class={cx('ob-dot', i === index && 'ob-dot--active', i < index && 'ob-dot--done')} />
            ))}
          </div>
          <span class="ob-back ob-back--placeholder" aria-hidden="true" />
        </div>
      </header>

      <main class="ob-body" ref={body}>
        <div key={step} class={cx('ob-pane', `ob-pane--${direction}`)}>
          {step === 'welcome' && <WelcomeStep />}
          {step === 'connect' && <ConnectStep />}
          {step === 'media' && <MediaStep />}
          {step === 'finish' && <FinishStep />}
        </div>
      </main>

      <footer class="ob-foot">
        <div class="ob-foot__inner">
          {footer.back && (
            <Button size="lg" variant="ghost" onClick={() => go(index - 1)} class="ob-foot__back">
              Back
            </Button>
          )}
          <Button size="lg" variant={footer.emphasis} block iconEnd={step === 'welcome' || step === 'finish' ? ArrowRight : undefined} loading={finishing} onClick={primary}>
            {footer.primary}
          </Button>
        </div>
      </footer>
    </div>
  );
}
