// Mail and calendar back ends. All three have the same shape:
//   connect()                       -> { name, address, mailboxes: [address] }
//   send({ to, subject, text, mailbox })              -> { imid, convId, at, from }
//   reply({ imid, to, subject, text, mailbox })       -> { imid, convId, at, from }
//   inbox({ since, mailboxes })     -> [{ imid, convId, from, fromName, to, subject, text, at, mailbox }]
//   meeting()                       -> { until, subject } | null
// - com:   classic desktop Outlook through a PowerShell COM bridge (no registration, no admin).
// - graph: Outlook.com / Microsoft 365 through Microsoft Graph (MSAL sign-in, needs a client ID).
// - test:  a folder on disk standing in for a mailbox, so the whole flow can be tried (and tested
//          with two app instances) without sending real email.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const uid = () => crypto.randomBytes(12).toString('hex');

// ------------------------------------------------------------------ classic Outlook (COM)
const PS_HEAD = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$in = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:DD_IN)) | ConvertFrom-Json
try { $o = New-Object -ComObject Outlook.Application } catch { throw 'Classic Outlook is not installed (the new Outlook app has no automation). ' + $_.Exception.Message }
$ns = $o.GetNamespace('MAPI')
function SmtpOf($ae) { try { $x = $ae.GetExchangeUser(); if ($x -and $x.PrimarySmtpAddress) { return $x.PrimarySmtpAddress } } catch {} ; try { return $ae.Address } catch { return '' } }
function Utc($d) { return ([datetime]$d).ToUniversalTime().ToString('o') }
function Out($v) { ConvertTo-Json -InputObject $v -Depth 5 -Compress }
`;
const PS = {
  whoami: `
if ($ns.Accounts.Count -eq 0) { throw 'Outlook has no email account set up yet. Open Outlook once and add your account.' }
$me = $ns.CurrentUser
$boxes = @(); foreach ($a in $ns.Accounts) { if ($a.SmtpAddress) { $boxes += $a.SmtpAddress } }
Out @{ name = $me.Name; address = (SmtpOf $me.AddressEntry); mailboxes = $boxes }`,
  send: `
$m = $o.CreateItem(0)
$m.To = $in.to
$m.Subject = $in.subject
$m.Body = $in.text
if ($in.mailbox) { $m.SentOnBehalfOfName = $in.mailbox }
$m.Save()
$conv = ''; try { $conv = $m.ConversationID } catch {}
$m.Send()
Out @{ convId = $conv; at = (Utc (Get-Date)) }`,
  reply: `
$found = $null
$inbox = $ns.GetDefaultFolder(6)
if ($in.imid) { try { $found = $inbox.Items.Find('@SQL="http://schemas.microsoft.com/mapi/proptag/0x1035001F" = ''' + ($in.imid -replace "'", "''") + '''') } catch {} }
if ($found) { $m = $found.Reply(); $m.Body = $in.text + [Environment]::NewLine + [Environment]::NewLine + $m.Body }
else { $m = $o.CreateItem(0); $m.To = $in.to; $m.Subject = $in.subject; $m.Body = $in.text }
if ($in.mailbox) { $m.SentOnBehalfOfName = $in.mailbox }
$m.Save()
$conv = ''; try { $conv = $m.ConversationID } catch {}
$m.Send()
Out @{ convId = $conv; at = (Utc (Get-Date)); threaded = [bool]$found }`,
  inbox: `
$since = [datetime]::Parse($in.since).ToLocalTime()
$folders = @(@{ f = $ns.GetDefaultFolder(6); mb = '' })
foreach ($mb in $in.mailboxes) { try { $r = $ns.CreateRecipient($mb); [void]$r.Resolve(); if ($r.Resolved) { $folders += @{ f = $ns.GetSharedDefaultFolder($r, 6); mb = $mb } } } catch {} }
$list = @()
foreach ($x in $folders) {
  $items = $x.f.Items; $items.Sort('[ReceivedTime]', $true)
  $n = 0
  foreach ($it in $items) {
    if ($n -ge 400) { break }
    if ($it.Class -ne 43) { continue }
    if ($it.ReceivedTime -lt $since) { break }
    $n++
    $from = if ($it.SenderEmailType -eq 'EX') { SmtpOf $it.Sender } else { $it.SenderEmailAddress }
    $imid = ''; try { $imid = $it.PropertyAccessor.GetProperty('http://schemas.microsoft.com/mapi/proptag/0x1035001F') } catch {}
    $irt = ''; try { $irt = $it.PropertyAccessor.GetProperty('http://schemas.microsoft.com/mapi/proptag/0x1042001F') } catch {}
    $body = [string]$it.Body; if ($body.Length -gt 20000) { $body = $body.Substring(0, 20000) }
    $list += @{ imid = $imid; inReplyTo = $irt; convId = $it.ConversationID; from = $from; fromName = $it.SenderName; to = $it.To; subject = $it.Subject; text = $body; at = (Utc $it.ReceivedTime); mailbox = $x.mb }
  }
}
Out $list`,
  meeting: `
$cal = $ns.GetDefaultFolder(9).Items
$cal.IncludeRecurrences = $true
$cal.Sort('[Start]')
$now = Get-Date
$r = $cal.Restrict("[Start] <= '" + $now.AddMinutes(1).ToString('g') + "' AND [End] >= '" + $now.ToString('g') + "'")
$hit = $null
foreach ($a in $r) { if ($a.Start -le $now -and $a.End -gt $now -and $a.BusyStatus -ne 0) { if (-not $hit -or $a.End -gt $hit.End) { $hit = $a } } ; if ($a.Start -gt $now) { break } }
if ($hit) { Out @{ until = (Utc $hit.End); subject = $hit.Subject } } else { Out $null }`,
};

function runPs(script, input, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, DD_IN: Buffer.from(JSON.stringify(input || {}), 'utf8').toString('base64') };
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
      { env, windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
        const out = String(stdout || '').trim();
        if (err && !out) {
          const msg = String(stderr || err.message).split(/\r?\n/).find(l => l.trim() && !/^At line|^\+|CategoryInfo|FullyQualified/.test(l)) || err.message;
          return reject(new Error(msg.replace(/^.*?:\s*(?=Classic Outlook|Outlook has)/, '').trim()));
        }
        try { resolve(out ? JSON.parse(out.split(/\r?\n/).pop()) : null); } catch { reject(new Error('Outlook bridge: unreadable answer')); }
      });
    child.stdin.end(PS_HEAD + script);
  });
}

class ComMail {
  constructor() { this.kind = 'com'; }
  async connect() { const r = await runPs(PS.whoami); return { name: r.name, address: String(r.address || '').toLowerCase(), mailboxes: (r.mailboxes || []).map(s => String(s).toLowerCase()) }; }
  async send(m) { const r = await runPs(PS.send, m); return { imid: 'dd-' + uid(), convId: r.convId || '', at: Date.parse(r.at) || Date.now() }; }
  async reply(m) { const r = await runPs(PS.reply, m); return { imid: 'dd-' + uid(), convId: r.convId || '', at: Date.parse(r.at) || Date.now() }; }
  async inbox({ since, mailboxes }) {
    const list = await runPs(PS.inbox, { since: new Date(since).toISOString(), mailboxes: mailboxes || [] }, 300000);
    return (list || []).map(x => ({ ...x, from: String(x.from || '').toLowerCase(), at: Date.parse(x.at) || Date.now() }));
  }
  async meeting() { const r = await runPs(PS.meeting); return r && r.until ? { until: Date.parse(r.until), subject: r.subject || '' } : null; }
}

// ------------------------------------------------------------------ Microsoft Graph
const GRAPH = 'https://graph.microsoft.com/v1.0';
const SCOPES = ['User.Read', 'Mail.Send', 'Mail.ReadWrite', 'Calendars.Read', 'offline_access'];
const SHARED_SCOPES = ['Mail.Send.Shared', 'Mail.ReadWrite.Shared'];

class GraphMail {
  // store: { read() -> string|null, write(string) } for the encrypted token cache.
  constructor({ clientId, tenant, shared, cacheStore, openBrowser }) {
    this.kind = 'graph';
    if (!/^[0-9a-f-]{36}$/i.test(String(clientId || ''))) throw new Error('Enter the Application (client) ID from your Azure app registration first.');
    const { PublicClientApplication } = require('@azure/msal-node');
    this.scopes = shared ? [...SCOPES, ...SHARED_SCOPES] : SCOPES;
    this.openBrowser = openBrowser;
    this.pca = new PublicClientApplication({
      auth: { clientId, authority: 'https://login.microsoftonline.com/' + (tenant || 'common') },
      cache: { cachePlugin: {
        beforeCacheAccess: async ctx => { const s = cacheStore.read(); if (s) ctx.tokenCache.deserialize(s); },
        afterCacheAccess: async ctx => { if (ctx.cacheHasChanged) cacheStore.write(ctx.tokenCache.serialize()); },
      } },
    });
  }
  async token(interactive) {
    const accounts = await this.pca.getTokenCache().getAllAccounts();
    if (accounts[0]) {
      try { return (await this.pca.acquireTokenSilent({ account: accounts[0], scopes: this.scopes })).accessToken; } catch (e) { if (!interactive) throw new Error('Microsoft sign-in expired: sign in again in Outreach settings.'); }
    } else if (!interactive) throw new Error('Not signed in to Microsoft yet.');
    const r = await this.pca.acquireTokenInteractive({
      scopes: this.scopes, openBrowser: async url => this.openBrowser(url), prompt: 'select_account',
      successTemplate: "<h2 style='font-family:Segoe UI'>Signed in to Devil's Detail. You can close this tab.</h2>",
      errorTemplate: "<h2 style='font-family:Segoe UI'>Sign-in failed: {error}</h2>",
    });
    return r.accessToken;
  }
  async call(method, url, body, interactive) {
    const tok = await this.token(interactive);
    const res = await fetch(url.startsWith('http') ? url : GRAPH + url, {
      method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Prefer: 'outlook.body-content-type="text", outlook.timezone="UTC"' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 202 || res.status === 204) return null;
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = j && j.error ? `${j.error.code}: ${j.error.message}` : 'HTTP ' + res.status;
      if (/consent|AADSTS65001|AADSTS90094/i.test(msg)) throw new Error('Your organisation must approve this app first (admin consent). Classic Outlook works without it. ' + msg);
      throw new Error(msg);
    }
    return j;
  }
  async connect(interactive = true) {
    await this.token(interactive);
    const me = await this.call('GET', '/me?$select=displayName,mail,userPrincipalName');
    const address = String(me.mail || me.userPrincipalName || '').toLowerCase();
    return { name: me.displayName || address, address, mailboxes: [address] };
  }
  base(mailbox) { return mailbox ? '/users/' + encodeURIComponent(mailbox) : '/me'; }
  async send({ to, subject, text, mailbox }) {
    const d = await this.call('POST', this.base(mailbox) + '/messages', { subject, body: { contentType: 'Text', content: text }, toRecipients: [{ emailAddress: { address: to } }] });
    await this.call('POST', this.base(mailbox) + '/messages/' + d.id + '/send');
    return { imid: d.internetMessageId || 'dd-' + uid(), convId: d.conversationId || '', at: Date.now() };
  }
  async reply({ imid, to, subject, text, mailbox }) {
    let orig = null;
    if (imid && !imid.startsWith('dd-')) {
      const r = await this.call('GET', this.base(mailbox) + `/messages?$filter=internetMessageId eq '${imid.replace(/'/g, "''")}'&$select=id,conversationId`);
      orig = r && r.value && r.value[0];
    }
    if (!orig) return this.send({ to, subject, text, mailbox });
    const d = await this.call('POST', this.base(mailbox) + '/messages/' + orig.id + '/createReply');
    await this.call('PATCH', this.base(mailbox) + '/messages/' + d.id, { body: { contentType: 'Text', content: text + '\n\n' + ((d.body && d.body.content) || '') } });
    await this.call('POST', this.base(mailbox) + '/messages/' + d.id + '/send');
    return { imid: d.internetMessageId || 'dd-' + uid(), convId: d.conversationId || orig.conversationId || '', at: Date.now() };
  }
  async inbox({ since, mailboxes }) {
    const out = [];
    for (const mb of ['', ...(mailboxes || [])]) {
      let url = this.base(mb) + `/mailFolders/inbox/messages?$filter=receivedDateTime ge ${new Date(since).toISOString()}&$orderby=receivedDateTime desc&$top=50&$select=subject,from,toRecipients,receivedDateTime,conversationId,internetMessageId,body`;
      for (let page = 0; url && page < 8; page++) {
        let r; try { r = await this.call('GET', url); } catch (e) { if (mb) break; throw e; }
        for (const m of r.value || []) out.push({
          imid: m.internetMessageId, convId: m.conversationId, from: String((m.from && m.from.emailAddress && m.from.emailAddress.address) || '').toLowerCase(),
          fromName: m.from && m.from.emailAddress && m.from.emailAddress.name, to: (m.toRecipients || []).map(t => t.emailAddress.address).join('; '),
          subject: m.subject, text: String((m.body && m.body.content) || '').slice(0, 20000), at: Date.parse(m.receivedDateTime + (/Z$/.test(m.receivedDateTime) ? '' : 'Z')) || Date.now(), mailbox: mb,
        });
        url = r['@odata.nextLink'];
      }
    }
    return out;
  }
  async meeting() {
    const now = new Date();
    const r = await this.call('GET', `/me/calendarView?startDateTime=${now.toISOString()}&endDateTime=${new Date(+now + 60000).toISOString()}&$select=subject,end,showAs,isAllDay`);
    const hit = (r.value || []).filter(e => e.showAs !== 'free' && !e.isAllDay).sort((a, b) => b.end.dateTime.localeCompare(a.end.dateTime))[0];
    return hit ? { until: Date.parse(hit.end.dateTime + 'Z'), subject: hit.subject || '' } : null;
  }
  async signOut() { const c = this.pca.getTokenCache(); for (const a of await c.getAllAccounts()) await c.removeAccount(a); }
}

// ------------------------------------------------------------------ test mailbox (a folder)
// <dir>/sent/*.json is what was "sent"; <dir>/inbox/*.json is what "arrives". Two instances can
// share one folder; the app's "simulate reply" writes a reply into inbox/.
class TestMail {
  constructor({ dir, name, address }) {
    this.kind = 'test'; this.dir = dir; this.name = name; this.address = address;
    for (const d of ['sent', 'inbox']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  }
  async connect() { return { name: this.name, address: this.address, mailboxes: [this.address] }; }
  async send({ to, subject, text, mailbox }) {
    const r = { imid: `<dd-${uid()}@test.local>`, convId: 'conv-' + uid(), at: Date.now() };
    fs.writeFileSync(path.join(this.dir, 'sent', r.imid.replace(/[<>@]/g, '_') + '.json'), JSON.stringify({ ...r, to, subject, text, from: mailbox || this.address, fromName: this.name }));
    return r;
  }
  async reply(m) {
    let convId = '';
    for (const f of fs.readdirSync(path.join(this.dir, 'inbox'))) { try { const x = JSON.parse(fs.readFileSync(path.join(this.dir, 'inbox', f), 'utf8')); if (x.imid === m.imid) convId = x.convId; } catch { /* skip */ } }
    const r = await this.send(m);
    return { ...r, convId: convId || r.convId };
  }
  async inbox({ since }) {
    const out = [];
    for (const f of fs.readdirSync(path.join(this.dir, 'inbox'))) {
      try { const x = JSON.parse(fs.readFileSync(path.join(this.dir, 'inbox', f), 'utf8')); if (x.at >= since && String(x.to || '').toLowerCase().includes(this.address)) out.push(x); } catch { /* half-written */ }
    }
    return out;
  }
  async meeting() {
    try { const m = JSON.parse(fs.readFileSync(path.join(this.dir, 'meeting-' + this.address.replace(/[^\w.-]/g, '_') + '.json'), 'utf8')); return m.until > Date.now() ? m : null; } catch { return null; }
  }
  // Writes a reply from the company into the inbox, threaded onto what was sent to it.
  simulateReply({ to, from, fromName, subject, text, convId }) {
    const r = { imid: `<reply-${uid()}@test.local>`, convId: convId || 'conv-' + uid(), at: Date.now(), from, fromName, to, subject: 'RE: ' + (subject || ''), text };
    fs.writeFileSync(path.join(this.dir, 'inbox', r.imid.replace(/[<>@]/g, '_') + '.json'), JSON.stringify(r));
    return r;
  }
  setMeeting(minutes, subject = 'Test meeting') {
    const f = path.join(this.dir, 'meeting-' + this.address.replace(/[^\w.-]/g, '_') + '.json');
    if (!minutes) { try { fs.unlinkSync(f); } catch { /* none */ } return null; }
    const m = { until: Date.now() + minutes * 60000, subject }; fs.writeFileSync(f, JSON.stringify(m)); return m;
  }
}

module.exports = { ComMail, GraphMail, TestMail, runPs };
