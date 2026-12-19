/**
 * OWNER: agents agent (A2). Public surface of the multi-agent orchestrator.
 *
 * createOrchestrator(deps) runs the production pipeline (router → builder or director/workers/
 * integrator → QA with fix rounds → librarian) for each RunRequest and streams RunState
 * snapshots. The other exports are building blocks that are useful on their own (and in tests).
 */
export { createOrchestrator } from './orchestrator';
export { decideRun, heuristicClassify, type RouterInput, type RouterOutput } from './router';
export { InlineParser, stripInlineBlocks, type InlineOp, type InlineEndResult, type InlineTruncation } from './inline-protocol';
export { buildReference, type PackedReference, type ReferenceNeeds } from './reference';
export { normalizePlan } from './director';
export { normalizePath, ALLOWED_EXTENSIONS, MAX_FILE_BYTES } from './paths';
export { applyEdit, type EditResult } from './edit';
export { checkFile, checkProject, formatIssue, type ScriptIssue } from './lint';
