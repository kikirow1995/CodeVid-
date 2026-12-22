/** Instructions for the inline file protocol (Claude-account mode: no file-writing tools). */

const SHORTCUT_BLOCK = `Save a reusable shortcut to the library:
=====SHORTCUT=====
{"name": "neonTitle", "kind": "code", "title": "Neon title", "description": "…", "whenToUse": "…", "tags": ["text", "neon"], "content": "function (text, opts = {}) { … }", "params": "text: string — …", "example": "…"}
=====END SHORTCUT=====`;

export const INLINE_PROTOCOL = `# Writing files (this session has no file-writing tools)

Write project files directly in your answer with the markers below. Each marker sits on its own line exactly as shown; the app applies each block the moment it ends.

Create or replace a whole file:
=====FILE: main.js=====
…the complete file content…
=====END FILE=====

Change part of an existing file. Each FIND must match the current file exactly once — copy it character for character, including indentation. One EDIT block can hold several FIND/REPLACE pairs; they apply in order:
=====EDIT: main.js=====
<<<<<<< FIND
…exact existing lines…
=======
…replacement lines…
>>>>>>> REPLACE
=====END EDIT=====

Delete a file:
=====DELETE: old.js=====

Generate media (only capabilities the user turn lists as available). Generation runs in the background; reference the asset by its name right away:
=====MEDIA: image=====
{"name": "city-dawn.png", "prompt": "…", "aspect": "16:9"}
=====END MEDIA=====
Fields — image: name, prompt, aspect?, style?, references?, transparent? · video: name, prompt, aspect?, durationSec?, image?, withAudio?, negativePrompt? · speech: name, text, prompt (delivery)?, voice?, speed? · sound: name, prompt, durationSec?, loop? · music: name, prompt, durationSec?, instrumental?

${SHORTCUT_BLOCK}

Write every file in full inside its FILE block, with no placeholders such as "// rest unchanged"; use EDIT blocks for small changes to large files. Don't wrap blocks in code fences, and keep prose between blocks brief. If everything doesn't fit in one answer, close the block you are writing, put =====CONTINUE===== on its own line at the very end, and you'll be asked to continue.`;

const READ_TOOLS = `You can still read with read_file and list_files and look things up with search_shortcuts and get_shortcut; the current files are usually already in the user turn.`;

/**
 * The protocol instructions; `readTools` says whether the light read tools are offered, `learning`
 * whether agents may save shortcuts (without it the SHORTCUT block isn't offered).
 */
export function inlineProtocol(readTools: boolean, learning = true): string {
  const protocol = learning ? INLINE_PROTOCOL : INLINE_PROTOCOL.replace(`${SHORTCUT_BLOCK}\n\n`, '');
  return readTools ? `${protocol}\n\n${READ_TOOLS}` : protocol;
}
