/**
 * ZCode Memory v4 inspired Extraction & 4-Phase Dream prompts.
 * Language is intentionally NOT forced: the model naturally matches the conversation language.
 */

const MAX_EXTRACT_EXISTING_CHARS = 16_000;
const MAX_EXTRACT_FILE_CHARS = 3_000;

export function buildExtractionPrompt({ projectName, workspacePath, existingFiles, turns, sessionId, todayIso }) {
  const manifestBlock =
    existingFiles.length > 0
      ? existingFiles
          .map((f) => {
            const dateTag = f.updatedAt ? ` (${String(f.updatedAt).slice(0, 10)})` : '';
            return `- [${f.type}] ${f.filename}${dateTag}: ${f.description || f.name}`;
          })
          .join('\n')
      : '(none yet)';

  const contentBlocks = [];
  let contentChars = 0;
  for (const f of existingFiles) {
    if (typeof f.content !== 'string' || !f.content.trim()) continue;
    const body =
      f.content.length > MAX_EXTRACT_FILE_CHARS
        ? `${f.content.slice(0, MAX_EXTRACT_FILE_CHARS)}\n...(truncated at ${MAX_EXTRACT_FILE_CHARS} chars)`
        : f.content.trim();
    const block = `#### ${f.filename}\n\`\`\`markdown\n${body}\n\`\`\``;
    if (contentChars + block.length > MAX_EXTRACT_EXISTING_CHARS && contentBlocks.length > 0) break;
    contentBlocks.push(block);
    contentChars += block.length;
  }
  const existingContentsSection =
    contentBlocks.length > 0
      ? `\n### Existing File Contents (preserve uncontradicted facts when updating!)\n${contentBlocks.join('\n\n')}\n`
      : '';

  const conversationBlock = turns
    .map((t) => `[step ${t.stepIndex}] ${t.role.toUpperCase()}:\n${t.content}`)
    .join('\n\n---\n\n');

  return `You are the background memory extraction agent for project "${projectName}" (${workspacePath || 'unassigned workspace'}).
Today's date is ${todayIso}. Session ID: ${sessionId}.

Your job is to inspect ONLY the new conversation turns below and decide whether any durable, cross-session knowledge for THIS project should be saved, updated, or removed.

## Memory Types (choose one of 4)
- \`user\`: User role, working style, preferences specific to how they work in this project.
- \`feedback\`: Corrections, rules, or "do/don't do X" guidance the user gave the agent.
- \`project\`: Non-obvious project decisions, constraints, environments, architecture facts, test policies.
- \`reference\`: Pointers to external resources, URLs, repos, test environments, or tools used by this project.

## What NOT to Save
- Transient one-off debugging noise, temporary file edits, or things trivially derivable from reading code.
- Unrelated topics belonging to other projects.
- Secrets/raw passwords unless the user explicitly asked to remember a test account/environment.

## Existing Memory Files in This Project
${manifestBlock}
${existingContentsSection}
Check this list carefully before writing:
- Prefer updating an existing filename rather than creating near-duplicates.
- **CRITICAL MERGE RULE**: When updating (\`upsert\`) an existing filename, MERGE the new facts into its existing content above — NEVER drop uncontradicted facts, URLs, accounts, rules, or pitfalls from the existing file.
- If the user explicitly asks to remember something, save it immediately as whichever type fits best. If they explicitly ask to forget/remove something, issue a \`delete\` operation for the matching entry.
- Write naturally in the same language as the conversation (keep code identifiers, paths, and commands exact).
- For each saved entry body, include concise facts plus **Why:** and **How to apply:** when helpful.
- Convert any relative dates ("yesterday", "today", "next week") into absolute dates using ${todayIso}.

## New Conversation Turns
${conversationBlock}

## Output Format (STRICT JSON ONLY, no prose outside JSON)
If nothing is worth saving or updating, return:
\`\`\`json
{"nothingToSave": true}
\`\`\`

Otherwise return:
\`\`\`json
{
  "nothingToSave": false,
  "summary": "One short line describing what was extracted",
  "operations": [
    {
      "action": "upsert",
      "filename": "kebab-case-topic.md",
      "name": "Short Human Title",
      "description": "One-line hook under 140 chars for MEMORY.md",
      "type": "project",
      "body": "Concise durable facts...\\n\\n**Why:** ...\\n**How to apply:** ..."
    },
    {
      "action": "delete",
      "filename": "obsolete-file.md"
    }
  ]
}
\`\`\``;
}

const MAX_DREAM_INPUT_CHARS = 80_000;
const MAX_DREAM_FILE_CHARS = 6_000;

export function buildDreamPrompt({ projectName, workspacePath, memoryFilesWithContent, agentsMdContent, todayIso, recentSessionCount }) {
  const fileBlocks = [];
  let totalChars = 0;
  let omittedCount = 0;
  for (const f of memoryFilesWithContent) {
    const trimmedContent =
      f.content.length > MAX_DREAM_FILE_CHARS
        ? `${f.content.slice(0, MAX_DREAM_FILE_CHARS)}\n...(truncated at ${MAX_DREAM_FILE_CHARS} chars)`
        : f.content;
    const block = `### FILE: ${f.filename} (updated: ${f.updatedAt})\n\`\`\`markdown\n${trimmedContent}\n\`\`\``;
    if (totalChars + block.length > MAX_DREAM_INPUT_CHARS && fileBlocks.length > 0) {
      omittedCount++;
      continue;
    }
    fileBlocks.push(block);
    totalChars += block.length;
  }
  const filesBlock =
    fileBlocks.length > 0
      ? fileBlocks.join('\n\n') +
        (omittedCount > 0 ? `\n\n_(Note: ${omittedCount} older memory files omitted to stay within Dream prompt budget; do not delete omitted files.)_` : '')
      : '(no memory files yet)';

  const agentsBlock = agentsMdContent
    ? `\n## Project AGENTS.md / GEMINI.md (checked-in source of truth)\n\`\`\`markdown\n${agentsMdContent.slice(0, 8000)}\n\`\`\`\n`
    : '';

  return `# Dream: 4-Phase Memory Consolidation
You are performing a Dream pass for project "${projectName}" (${workspacePath || 'unassigned workspace'}).
Today's date is ${todayIso}. New sessions since last Dream: ${recentSessionCount}.

Follow the 4-phase consolidation discipline:
1. **Orient**: Review all existing memory files below.
2. **Gather & Audit**: Spot near-duplicates, stale facts, relative dates ("yesterday", "last week"), or contradictions.
3. **Consolidate**:
   - Merge overlapping topic files into one clean file and delete the redundant filename.
   - Convert relative dates into absolute dates using ${todayIso}.
   - Resolve contradictions by keeping the newest verified truth and fixing or deleting the wrong entry.
   - Reconcile against Project AGENTS.md / GEMINI.md if present: if a memory contradicts a checked-in rule and is stale, delete or align it; if the memory is clearly newer, note the discrepancy without editing AGENTS.md.
4. **Prune & Index**: Ensure every entry has a crisp one-line \`description\` (< 140 chars) suitable for \`MEMORY.md\` (kept well under 200 lines / 25 KB).

Preserve the natural language of the existing memories (do not forcibly translate them).

## Current Memory Files
${filesBlock}
${agentsBlock}

## Output Format (STRICT JSON ONLY, no prose outside JSON)
If memories are already tight and no changes are needed, return:
\`\`\`json
{"noChanges": true, "summary": "Memories are already clean and consolidated."}
\`\`\`

Otherwise return ONLY the files to upsert or delete:
\`\`\`json
{
  "noChanges": false,
  "summary": "Brief summary of merged, updated, and pruned memories",
  "operations": [
    {
      "action": "upsert",
      "filename": "clean-topic.md",
      "name": "Short Title",
      "description": "One-line hook under 140 chars",
      "type": "project",
      "body": "Consolidated markdown body..."
    },
    {
      "action": "delete",
      "filename": "duplicate-or-stale.md"
    }
  ]
}
\`\`\``;
}
