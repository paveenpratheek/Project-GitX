/*
 * What an agent reads before any GitX tool is loaded: its role, and the
 * workflow in order (t-458d1860ad). Claude Code starts a session with tool
 * names and server instructions only, and GitX sent none, so nothing told an
 * agent how the tools go together (t-1f7b592df4).
 *
 * Short on purpose. Claude Code cuts server instructions at 4,096 characters,
 * and at 2,048 before v2.1.296, so the whole of this stays under 2,048 and the
 * detail is in skills/gitx-workflow (t-35415f6b21).
 */
import path from 'node:path';

export const MAX_INSTRUCTIONS = 2048;

/* The search line follows the options this server runs with: lens takes a list,
 * and include exists, only with GITX_V31. */
const SEARCH = {
  subjects: 'Name subjects from the list below, never a question, and say what you want with lens and include.',
  v31: 'Never forward the user\'s prompt: give the subject in a few words and ask by lens. Reasons and code together: {"query":"backup view","lens":["why","where"],"include":["decided","rejected","code"],"new":true}. Asking only why brings no code.',
  plain: 'Never forward the user\'s prompt: give the subject in a few words. A question asking why brings reasons without code: ask again with focus "code".',
};

export function workflowInstructions(gitxDir, { subjects = false, v31 = false } = {}) {
  const at = path.resolve(gitxDir).replace(/\\/g, '/');
  return [
    'GitX is the memory of a repository with a .gitx folder: its code, commits, and the thoughts behind them - what was decided, by whom, what was turned down and why. Pass cwd, the repository\'s absolute path.',
    'YOUR ROLE: read the record before you work, keep it true as you work, tie it to the commit. A decision made by the user is theirs to change: ask, never override it.',
    '1 START: gitx_thought_catch_up. Follow the rules it lists.',
    '2 SEARCH: gitx_search, once per sub-task. ' + SEARCH[subjects ? 'subjects' : v31 ? 'v31' : 'plain'],
    '3 READ: gitx_thought by id, or by commit for the decisions behind it.',
    '4 CHECK THE PLAN before the first edit: search it for rejected and decided ideas.',
    '5 RECORD: gitx_thought_record when something is decided, turned down, found or corrected, not at the end. decided_by "user" only if the user said it or agreed to it.',
    '6 COMMIT after recording: stage, gitx_find_related, then end the message with one block, no blank line in it:\nGitX-Builds-On: <hash>\nGitX-Thoughts: <ids>\nCo-Authored-By: ...',
    '7 CHECK: gitx_thought by the new commit shows its thoughts. If not: node "' + at + '/mcp/tools/promote.js" "<repo>". Do not amend, rebase or squash after that: it cuts them off.',
    'Tools missing? node "' + at + '/mcp/call.js" runs any of them. Detail: the gitx-workflow skill, ' + at + '/skills/gitx-workflow/SKILL.md',
  ].join('\n');
}
