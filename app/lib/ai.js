// Optional AI personalisation of outreach drafts (Claude Haiku 5.5 by default, the user's own key).
// Drafts it writes are always shown for review before sending.
const Anthropic = require('@anthropic-ai/sdk');

const MODEL = 'claude-haiku-5-5';
const SYSTEM = `You personalise B2B outreach emails. You get a template draft and facts about one company.
Rewrite the draft so it reads as written for that company: mention what they do or where they are when the facts support it.
Rules: keep the sender's offer, tone, language and length roughly the same; never invent facts, names, prices or claims;
keep any unsubscribe or opt-out line exactly as written, at the end; plain text, no markdown.
Answer in exactly this shape and nothing else:
Subject: <subject line>

<body>`;

async function personalise({ apiKey, model, draft, company, instructions }) {
  if (!apiKey) throw new Error('Add an Anthropic API key in Outreach settings to use AI personalisation.');
  const client = new Anthropic({ apiKey, timeout: 60000, maxRetries: 2 });
  const facts = Object.entries(company).filter(([, v]) => v !== undefined && v !== null && String(v).trim()).map(([k, v]) => `${k}: ${String(v).slice(0, 300)}`).join('\n');
  const res = await client.messages.create({
    model: model || MODEL,
    max_tokens: 4000,
    output_config: { effort: 'low' },
    system: SYSTEM,
    messages: [{ role: 'user', content: `Company facts:\n${facts}\n\n${instructions ? 'Extra instructions from the sender: ' + instructions + '\n\n' : ''}Template draft:\nSubject: ${draft.subject}\n\n${draft.text}` }],
  });
  if (res.stop_reason === 'refusal') throw new Error('The AI declined to write this draft; the template text is used instead.');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  const m = text.match(/^Subject:\s*(.+)\r?\n\r?\n?([\s\S]+)$/i);
  if (!m) throw new Error('The AI answer was not in the expected shape.');
  let body = m[2].trim();
  // Never lose the unsubscribe line, whatever the model did.
  const unsub = draft.unsubscribe && draft.unsubscribe.trim();
  if (unsub && !body.includes(unsub)) body += '\n\n' + unsub;
  return { subject: m[1].trim(), text: body, usage: res.usage };
}

async function check(apiKey) {
  const client = new Anthropic({ apiKey, timeout: 30000, maxRetries: 1 });
  await client.models.retrieve(MODEL);
  return true;
}

module.exports = { personalise, check, MODEL };
