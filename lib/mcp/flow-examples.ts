/**
 * Complete flows an MCP client can copy. They are part of the guide
 * (get_flow_guide) and tested: each one must normalize and validate
 * without an error or a warning (__tests__/mcp-flow-input.test.ts).
 */

export interface FlowExample {
  key: string;
  title: string;
  /** A request in a person's own words that this flow answers. */
  request: string;
  triggers: unknown[];
  graph: unknown;
}

export const FLOW_EXAMPLES: FlowExample[] = [
  {
    key: "comment_to_link",
    title: "Comment to link",
    request: "When someone comments GUIDE on this reel, send them the link.",
    triggers: [
      {
        type: "comment",
        postId: "17900000000000000",
        postUrl: "https://www.instagram.com/reel/EXAMPLE/",
        keywords: ["guide"],
        publicReplyMessages: ["Sent it to you, check your DMs!", "Just messaged you."],
      },
    ],
    graph: {
      startNodeId: "opener",
      nodes: [
        {
          id: "opener",
          type: "message",
          name: "Send the link",
          contents: [
            {
              type: "text",
              text: "Hey {{first_name}}, here is the guide you asked for.",
              buttons: [{ type: "url", title: "Open the guide", url: "https://example.com/guide", track: true }],
            },
          ],
        },
      ],
    },
  },
  {
    key: "comment_to_email_to_link",
    title: "Comment to email to link",
    request: "When someone comments GUIDE, reply publicly, ask for their email by DM and then send the PDF.",
    triggers: [
      {
        type: "comment",
        matchAnyPost: true,
        keywords: ["guide"],
        publicReplyMessages: ["Check your DMs!"],
      },
    ],
    graph: {
      startNodeId: "opener",
      nodes: [
        {
          id: "opener",
          type: "message",
          name: "Opener",
          contents: [
            {
              type: "text",
              text: "Hey {{first_name}}, the guide is ready. Want me to send it?",
              buttons: [{ type: "next", title: "Yes, send it", next: "ask_email" }],
            },
          ],
        },
        {
          id: "ask_email",
          type: "input",
          name: "Ask for the email",
          prompt: "Which email should I note down for you?",
          inputType: "email",
          saveTo: "email",
          retryMessage: "That does not look like an email address. Can you check it?",
          maxRetries: 2,
          skipLabel: "Skip",
          next: "tag_lead",
          onFail: "send_guide",
        },
        {
          id: "tag_lead",
          type: "action",
          name: "Tag the lead",
          actions: [{ type: "add_tag", tag: "guide" }],
          next: "send_guide",
        },
        {
          id: "send_guide",
          type: "message",
          name: "Send the guide",
          contents: [
            { type: "text", text: "Here it is. Have fun with it!" },
            { type: "file", url: "https://example.com/guide.pdf" },
          ],
        },
      ],
    },
  },
  {
    key: "dm_keyword",
    title: "DM keyword with a choice",
    request: "When someone writes PRICE in the DMs, ask what they are interested in and answer.",
    triggers: [{ type: "dm_keyword", keywords: ["price", "prices"], match: "whole_word" }],
    graph: {
      startNodeId: "choice",
      nodes: [
        {
          id: "choice",
          type: "message",
          name: "Ask what fits",
          contents: [{ type: "text", text: "Happy to help! What are you interested in?" }],
          quickReplies: [
            { title: "Coaching", next: "coaching" },
            { title: "Course", next: "course" },
          ],
        },
        {
          id: "coaching",
          type: "message",
          name: "Coaching answer",
          contents: [
            {
              type: "text",
              text: "For coaching we talk first. Pick a time that suits you.",
              buttons: [{ type: "url", title: "Book a call", url: "https://example.com/call", track: true }],
            },
          ],
        },
        {
          id: "course",
          type: "message",
          name: "Course answer",
          contents: [
            {
              type: "text",
              text: "Everything about the course is on this page.",
              buttons: [{ type: "url", title: "See the course", url: "https://example.com/course", track: true }],
            },
          ],
        },
      ],
    },
  },
  {
    key: "story_reply",
    title: "Story reply",
    request: "When someone replies to my story, thank them, and give followers a discount code.",
    triggers: [{ type: "story_reply" }],
    graph: {
      startNodeId: "check_follow",
      nodes: [
        {
          id: "check_follow",
          type: "condition",
          name: "Follows us?",
          match: "all",
          rules: [{ subject: "follows", op: "is_true" }],
          next: "send_code",
          elseNext: "ask_follow",
        },
        {
          id: "send_code",
          type: "message",
          name: "Send the code",
          contents: [
            { type: "text", text: "Thanks for replying, {{first_name}}!" },
            { type: "typing", seconds: 2 },
            { type: "text", text: "Your code is STORY10." },
          ],
        },
        {
          id: "ask_follow",
          type: "message",
          name: "Ask to follow",
          contents: [
            {
              type: "text",
              text: "Thanks for replying! The code is for followers. Follow us, then tap here.",
              buttons: [{ type: "next", title: "I follow you", next: "check_follow" }],
            },
          ],
        },
      ],
    },
  },
];
