/**
 * The flow format in words, for get_flow_guide. Limits come from the same
 * constants the editor and the engine use; a test checks that every type,
 * operator and variable of the editor's schema is named here.
 */

import { COMMENT_TRIGGER_LIMITS } from "@/lib/flows/comment-triggers";
import { LIMITS } from "@/lib/flows/types";
import { FLOW_EDITOR_LIMITS as E, FLOW_VARIABLES, MEDIA_UPLOAD_RULES, RULE_OPS } from "@/lib/flows/validate";
import { FLOW_EXAMPLES } from "./flow-examples";

const ruleOps = Object.entries(RULE_OPS)
  .map(([subject, ops]) => `  - ${subject}: ${ops.join(", ")}`)
  .join("\n");

const variables = FLOW_VARIABLES.map((v) => `  - ${v.token}: ${v.description}`).join("\n");

const media = Object.entries(MEDIA_UPLOAD_RULES)
  .map(([kind, rule]) => `  - ${kind}: ${rule.label}`)
  .join("\n");

export const FLOW_GUIDE = `# OpenSetter flow format

A flow has triggers (what starts it) and a graph of steps (what happens).
It is saved as a draft. Nobody gets a message until it is activated.

## The rule that breaks most flows
After a COMMENT, Instagram allows exactly ONE message (the private reply)
until the person replies or taps a button. So for a comment trigger:
- The first step is one text (or one card) with a button. Nothing else in it.
- A link belongs in a url button of that first message.
- Everything after it (a file, a question, a second text) goes behind a
  button of type "next" in that first message. Opening a url button does not count as a tap.
- Never put an input step or a second message directly after the first one.
A DM keyword, a story reply, a story mention or a tap opens a 24 hour
window. Inside it the flow can send several messages in a row. After 24
hours of silence the run ends.

## Graph
{ "startNodeId": "<id>", "nodes": [ <step>, ... ] }, up to ${E.nodesMax} steps.
Step ids: letters, numbers, _ and -, up to 64. You choose them, because
"next" points to them. Ids of blocks, buttons, rules, actions and branches
can be left out. "next": null ends the flow. "name" is the label in the
editor (up to ${E.nameMax} characters); always set one, in the user's language.
Leave out "position" and "triggerPosition": the layout is made for you.

### Steps
- message: { id, type: "message", name, contents: [<block>], quickReplies?: [{ title, next }], next? }
  Sends its blocks in order (1 to ${E.contentsPerMessageMax}). With "next" it goes on at once.
  Without "next", but with buttons or quick replies, it waits for a tap.
  Up to ${LIMITS.quickRepliesMax} quick replies, titles up to ${LIMITS.quickReplyTitleMax} characters; the last block must then be a text without buttons.
- input: { id, type: "input", name, prompt, inputType: "email" | "phone" | "number" | "text" | "url",
  saveTo: "email" | "phone" | "field:<name>", retryMessage?, maxRetries? (0 to ${E.inputMaxRetries}, default 2),
  skipLabel? (a Skip button), timeoutMinutes? (1 to ${E.inputTimeoutMaxMinutes}), next, onFail }
  Asks, checks the answer and saves it. "onFail" is taken after the last wrong answer or a Skip tap.
- condition: { id, type: "condition", name, match: "all" | "any", rules: [<rule>], next, elseNext }
  "next" is the yes path, "elseNext" the no path. Up to ${E.rulesMax} rules.
- action: { id, type: "action", name, actions: [<action>], next } Up to ${E.actionsMax} actions. Sends nothing to the person.
- delay: { id, type: "delay", name, seconds, next } ${E.delayMinSeconds} to ${E.delayMaxSeconds} seconds. It never reopens the 24 hour window.
- randomizer: { id, type: "randomizer", name, branches: [{ weight, next }] } ${E.branchesMin} to ${E.branchesMax} branches, for A/B tests.
- start_flow: { id, type: "start_flow", name, flowId } Ends here and starts another flow of the same Instagram account.
- ai_handoff: { id, type: "ai_handoff", name } Ends the flow and hands the chat to the AI setter.

### Message blocks
- text: { type: "text", text, buttons?: [<button>] } Up to ${LIMITS.textMax} characters, ${LIMITS.textWithButtonsMax} with buttons.
- image, video, audio, file: { type: "image", mediaId } or { type: "image", url }
  mediaId comes from list_media or add_media_from_url (preferred). A url must be public https. "file" is a PDF.
- cards: { type: "cards", cards: [{ title, subtitle?, imageMediaId?, imageUrl?, buttons: [<button>] }] }
  Up to ${LIMITS.cardsMax} cards, title and subtitle up to ${LIMITS.cardTitleMax} characters each.
- typing: { type: "typing", seconds } A pause of 1 to ${LIMITS.typingMaxSeconds} seconds that shows "typing".
Media limits:
${media}

### Buttons (up to ${LIMITS.buttonsMax} per text or card, titles up to ${LIMITS.buttonTitleMax} characters)
- url: { type: "url", title, url, track: true } Opens a link. "track" counts clicks; set it unless the user objects.
- next: { type: "next", title, next: "<step id>" } Continues the flow. Counts as a tap.
- flow: { type: "flow", title, flowId } Starts another flow.

### Condition rules: { subject, op, key?, value? }
${ruleOps}
"field" needs "key" (the field name). "tag" keeps the tag in "value".
"follows" checks live whether the person follows the account.

### Actions
- { type: "add_tag", tag } and { type: "remove_tag", tag } Tags up to ${E.tagMax} characters.
- { type: "set_field", key, value } and { type: "clear_field", key } Field names: letters, numbers, underscores, up to 40.
- { type: "webhook", url, method?: "POST" | "GET", body?, headers?, saveResponse?: [{ path, key }] }. Header values of a stored flow read "(hidden)"; send that back to keep them.
  Calls a public https URL. "body" is a JSON text with variables; without it the contact profile is sent.
- { type: "notify", message } Shows up for the owner in Diagnostics.
- { type: "pause_ai" } and { type: "resume_ai" } Switch the AI setter off or on for this chat.

### Variables in texts, urls, field values and webhook bodies
${variables}

## Triggers (up to ${E.triggersMax}; a flow can have several)
- comment: { type: "comment", keywords: ["guide"], publicReplyMessages?: ["..."] } plus exactly one of
  - postId and postUrl: one post or reel. Both come from list_recent_posts ("my newest reel" is the first reel there).
  - matchAnyPost: true: every post.
  - pendingNextReel: true: the next reel the account will post in the future.
  matchAnyWord: true reacts to every comment (then no keywords). wholeWordMatch is on by default.
  Up to ${COMMENT_TRIGGER_LIMITS.keywordsMax} keywords. publicReplyMessages are answers under the comment, used in turn; write 3 or more so
  they do not look automatic (up to ${COMMENT_TRIGGER_LIMITS.publicRepliesMax}).
  aiPersonalizeOpener: true lets the AI setter adapt the first message to the comment.
- dm_keyword: { type: "dm_keyword", keywords, match: "contains" | "is" | "whole_word" | "begins_with", excludeKeywords? } Up to ${E.keywordsMax} keywords.
- story_reply: { type: "story_reply", keywords?, match? } Without keywords it reacts to every story reply.
- story_mention: { type: "story_mention", oncePer24h? } Someone mentions the account in their story.
- ref_link: { type: "ref_link", ref } Someone opens https://ig.me/m/<handle>?ref=<ref>.
- welcome: { type: "welcome" } The first message ever from a new contact.
- default_reply: { type: "default_reply", oncePer24h? } No other trigger matched and the AI setter is off.
- new_follower: { type: "new_follower" } Can be saved, but Instagram does not send this event yet, so it never fires. Tell the user.

## How to work
1. Read this guide once. Use list_accounts, list_recent_posts, list_media and list_tags_and_fields for real values.
2. Write the texts in the user's language and tone. Do not invent links, files, prices or promises: ask for them.
3. create_flow, then fix every problem it reports with update_flow. Take warnings seriously.
4. Give the user the edit link and a short summary. Say that the flow is a draft.
5. Activate only when the user asks for it.
`;

/** Guide plus examples, as one text. */
export function flowGuideText(): string {
  const examples = FLOW_EXAMPLES.map(
    (example) =>
      `### ${example.title}\nRequest: "${example.request}"\n\`\`\`json\n${JSON.stringify(
        { triggers: example.triggers, graph: example.graph },
        null,
        1
      )}\n\`\`\``
  );
  return `${FLOW_GUIDE}\n## Examples (example.com links and post ids are placeholders)\n${examples.join("\n\n")}\n`;
}
