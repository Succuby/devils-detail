// UI smoke for instance B (Mihai): joins A's team, sees A's emails and reply, opens it (read for
// everyone), answers in chat, sees A's meeting status.
(async () => {
  const R = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const shot = n => dd.smoke('shot', 'B-' + n);
  const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch { /* retry */ } await sleep(250); } return false; };
  try {
    await until(() => window.__ddReady);
    await dd.setProfile({ name: 'Mihai Ionescu' });
    const key = await (async () => { let k = null; await until(async () => (k = await dd.smoke('get', 'key')), 60000); return k; })();
    await dd.teamJoin(key);
    ok(await until(() => App.S.online.length >= 2, 90000), 'B sees A online');
    ok(await until(() => App.S.companies.length > 10000, 180000), `B received ${App.S.companies.length} companies over P2P`);
    const sent = await (async () => { let v = null; await until(async () => (v = await dd.smoke('get', 'sent')), 120000); return v; })();
    ok(await until(() => sent && App.S.byId.get(sent[0]) && App.S.byId.get(sent[0]).status !== 'new', 30000), 'A\'s sent email turned the pin green on B');
    const replied = await (async () => { let v = null; await until(async () => (v = await dd.smoke('get', 'replied')), 120000); return v; })();
    ok(await until(() => App.S.byId.get(replied).status === 'replied' && App.M.unread.length === 1, 30000), 'reply turned the pin red on B');
    App.F.country = 'Slovenia'; App.apply(); App.flyToFiltered();
    await sleep(2500); await shot('01-red-pin');
    App.Mail.openThread(replied);   // opening marks it read for everyone
    ok(await until(() => App.M.unread.length === 0, 15000), 'B opened the reply: read for everyone');
    await sleep(1000); await shot('02-thread');
    ok(await until(() => document.querySelector('#chatBadge') && !document.querySelector('#chatBadge').hidden, 60000), 'chat badge shows A\'s message');
    App.showPane('chat'); await sleep(800);
    await dd.chatSend({ text: 'On it 💪 calling them now' });
    await dd.smoke('put', { k: 'chatB', v: true });
    const cleared = await until(() => document.querySelector('#chatBadge').hidden, 10000);
    ok(cleared, `badge clears once seen (window hidden=${document.hidden}, chat pane open=${!document.querySelector('#p-chat').hidden})`);
    await sleep(1500); await shot('03-chat');
    await until(async () => (await dd.smoke('get', 'meeting')), 180000);
    ok(await until(() => App.S.online.some(p => !p.me && p.meetingUntil > Date.now()), 30000), 'A\'s meeting status visible on B');
    App.showPane('leaders'); await sleep(1500); await shot('04-meeting-leaders');
  } catch (e) { R.push('FAIL exception ' + (e && e.stack || e)); }
  await dd.smoke('put', { k: 'doneB', v: true });
  return R.join('\n');
})();
