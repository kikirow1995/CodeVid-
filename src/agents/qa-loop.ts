/**
 * Testing and fixing: run the project headlessly, look at the frames (vision review, when enabled
 * and possible), publish a QaReport, and send real problems back to the lead agent for up to
 * settings.qa.maxFixRounds rounds. A preview that can't run at all is reported, not "fixed".
 */
import { hasVision } from './models';
import { type PreviewCheck, type Review, framesToImages, problemsText, reviewPasses, runPreviewCheck, screenshotsOf, syncDeclaredDuration, toQaReport, visionReview } from './qa';
import { ROLE_TITLES } from './prompts/roles';
import { fixTurn } from './prompts/turns';
import { checkDuration, currentProject, type RunContext, runJob } from './run-context';
import { scrubSecrets } from './secrets';
import { AgentTracker } from './tracker';
import { CancelledError, clamp, friendlyError, isCancelled, truncate } from './util';

const FIX_TURNS = 20;

export async function qualityLoop(rc: RunContext): Promise<void> {
  const maxRounds = clamp(Math.floor(Number(rc.settings.qa.maxFixRounds) || 0), 0, 5);
  const reviewModel = rc.decision.leadModel;
  const wantsReview = rc.settings.qa.visualCheck && rc.caps.inputImages && hasVision(rc.models, reviewModel);
  const qa = new AgentTracker(rc.store, { role: 'qa', title: ROLE_TITLES.qa, model: reviewModel }, { showThinking: false });

  for (let round = 0; ; round++) {
    rc.store.setStatus('testing');
    qa.start(reviewModel);
    const { check, review } = await testOnce(rc, qa, wantsReview);
    rc.lastCheck = check;
    const report = toQaReport(check, await screenshotsOf(check.frames), review);
    rc.store.patch({ qa: report });
    qa.setText(describeOutcome(check, review));
    qa.setStatus('done');

    if (!check.ran) {
      rc.log('warn', `The automatic check couldn't run: ${truncate(check.infraError ?? 'unknown problem', 200)}`);
      return;
    }
    const needsFix = check.errors.length > 0 || !reviewPasses(review);
    if (!needsFix) return;
    if (!rc.lead || round >= maxRounds) {
      if (maxRounds > 0) rc.log('warn', `The check still finds problems after ${round} fix round${round === 1 ? '' : 's'}.`);
      return;
    }
    rc.store.setStatus('fixing');
    rc.log('info', `Fix round ${round + 1} of ${maxRounds}: ${check.errors.length ? `${check.errors.length} error${check.errors.length === 1 ? '' : 's'}` : 'visual review asked for changes'}.`);
    const fixed = await fixRound(rc, round + 1, maxRounds, check, review);
    if (!fixed) return;
  }
}

async function testOnce(rc: RunContext, qa: AgentTracker, wantsReview: boolean): Promise<{ check: PreviewCheck; review: Review | null }> {
  const duration = checkDuration(rc);
  const runId = qa.syntheticStart('run_preview', `${duration} s`);
  let check: PreviewCheck;
  try {
    check = await runPreviewCheck({ preview: rc.deps.preview, projects: rc.deps.projects }, rc.request.projectId, { duration, signal: rc.signal });
  } catch (e) {
    if (isCancelled(e, rc.signal)) {
      qa.syntheticEnd(runId, 'Stopped', true);
      qa.setStatus('cancelled');
      throw new CancelledError();
    }
    check = { ran: false, infraError: `The preview couldn't run: ${scrubSecrets(friendlyError(e), rc.secrets())}`, errors: [], warnings: [], logs: [], frames: [], timedOut: false, blankRatio: 0, duration, lint: [] };
  }
  qa.syntheticEnd(runId, checkSummary(check), !check.ran || check.errors.length > 0);
  await syncDeclaredDuration(rc.deps.projects, rc.request.projectId, check).catch((e) => rc.log('warn', `Couldn't update the project length: ${truncate(friendlyError(e), 120)}`));

  let review: Review | null = null;
  // Review only a piece that runs cleanly: errors go back to the builder first.
  if (wantsReview && check.ran && check.errors.length === 0 && check.frames.length) {
    const reviewId = qa.syntheticStart('visual_review', `${Math.min(4, check.frames.length)} frames`);
    try {
      const frames = await framesToImages(check.frames, 4);
      review = await visionReview({
        connection: rc.connection,
        model: rc.decision.leadModel,
        models: rc.models,
        project: currentProject(rc),
        request: rc.request.prompt,
        kind: rc.decision.kind,
        frames,
        signal: rc.signal,
        onUsage: (model, usage) => rc.store.addCallUsage(model, usage, qa.id),
      });
      qa.syntheticEnd(reviewId, review ? `Score ${review.score}/10${reviewPasses(review) ? '' : ' — needs work'}` : 'No verdict', false);
    } catch (e) {
      if (isCancelled(e, rc.signal)) {
        qa.syntheticEnd(reviewId, 'Stopped', true);
        qa.setStatus('cancelled');
        throw new CancelledError();
      }
      const why = scrubSecrets(friendlyError(e), rc.secrets());
      qa.syntheticEnd(reviewId, `Review failed: ${truncate(why, 120)}`, true);
      rc.log('warn', `The visual review failed (${truncate(why, 200)}); continuing without it.`);
    }
  }
  return { check, review };
}

function checkSummary(check: PreviewCheck): string {
  if (!check.ran) return truncate(check.infraError ?? 'Preview could not run', 160);
  if (check.errors.length) return `${check.errors.length} problem${check.errors.length === 1 ? '' : 's'}: ${truncate(check.errors[0], 120)}`;
  return `Ran ${check.duration} s without errors${check.frames.length ? ` · ${check.frames.length} frames` : ''}`;
}

function describeOutcome(check: PreviewCheck, review: Review | null): string {
  const lines: string[] = [checkSummary(check)];
  if (check.warnings.length) lines.push(`${check.warnings.length} warning${check.warnings.length === 1 ? '' : 's'}: ${truncate(check.warnings[0], 160)}`);
  if (review) lines.push(`Visual review ${review.score}/10: ${review.summary || (reviewPasses(review) ? 'looks good' : 'needs work')}`);
  return lines.join('\n');
}

/** Send the problems back to the lead agent. False when its session failed. */
async function fixRound(rc: RunContext, round: number, maxRounds: number, check: PreviewCheck, review: Review | null): Promise<boolean> {
  const lead = rc.lead;
  if (!lead) return false;
  const problems = problemsText(check, review);
  const seeFrames = rc.caps.inputImages && hasVision(rc.models, lead.model);
  const frames = seeFrames ? await framesToImages(check.frames, 3) : [];
  const framesNote = frames.length ? `Frames from the check (t = ${frames.map((f) => `${f.t.toFixed(1)} s`).join(', ')}) are attached.` : '';
  const resume = rc.protocol === 'tools' ? lead.transcript : undefined;
  const res = await runJob(rc, {
    tracker: lead.tracker,
    role: lead.role,
    model: lead.model,
    effort: lead.effort,
    system: lead.system,
    env: lead.env,
    tools: lead.tools,
    maxTurns: FIX_TURNS,
    turn: (context) => fixTurn({ round, maxRounds, problems, framesNote, protocol: rc.protocol, context, request: rc.request.prompt }),
    plainTurn: resume ? fixTurn({ round, maxRounds, problems, framesNote, protocol: rc.protocol }) : undefined,
    resume,
    images: frames.map((f) => f.image),
    expectWork: true,
  });
  if (res.transcript) lead.transcript = res.transcript;
  if (res.text) lead.note = res.text;
  if (!res.ok) {
    rc.log('warn', `Fix round ${round} stopped: ${truncate(res.error ?? 'unknown error', 200)}`);
    return false;
  }
  return true;
}
