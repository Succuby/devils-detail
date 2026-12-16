// UI smoke for instance A (Anna). Runs inside the window via DD_SMOKE_JS; returns a result list.
(async () => {
  const R = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const shot = n => dd.smoke('shot', 'A-' + n);
  const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch { /* retry */ } await sleep(250); } return false; };
  const $ = s => document.querySelector(s);
  try {
    await until(() => window.__ddReady && App.S.companies.length > 0);
    const dirs = await dd.smoke('dir');
    ok(App.S.companies.length > 10000, `A loaded ${App.S.companies.length} companies`);

    // Team: A creates, B joins with the key.
    const key = await dd.teamCreate();
    await dd.smoke('put', { k: 'key', v: key });
    ok(await until(() => App.S.online.length >= 2, 90000), 'B came online in A\'s top bar');

    // Mail (test mailbox) and a template.
    await dd.out('connect', { kind: 'test', testDir: dirs.shared + '/box', testName: 'Anna Popescu', testAddress: 'anna@test.local' });
    ok(await until(() => App.S.profile.name === 'Anna Popescu'), 'username becomes the mail account name');
    const tid = await dd.saveTemplate({ name: 'First touch', category: null, subject: 'Partnership with {Company}', body: 'Hello {Name|team},\n\nWe supply additives to companies in {City}.\n\nBest regards,\n{Sender}', unsubscribe: '' });

    // Filter to Slovenia, review-mode queue of 3.
    App.F.country = 'Slovenia'; App.apply(); App.flyToFiltered();
    await sleep(1500);
    const ids = App.S.filtered.filter(c => c.email).slice(0, 3).map(c => c.id);
    ok(ids.length === 3, 'three Slovenian companies with email');
    await dd.out('start', { ids, template: tid, review: true });
    ok(await until(() => $('#draftBox')), 'draft shown for review');
    await sleep(800); await shot('01-draft-review');
    $('#dbSend').click();
    ok(await until(() => App.M.list.filter(m => m.dir === 'out').length >= 1), 'first email sent from review');
    await until(() => $('#draftBox'), 8000); if ($('#draftBox')) $('#dbSend').click();
    await until(() => $('#draftBox'), 8000); if ($('#draftBox')) $('#dbSkip').click();
    ok(await until(() => App.S.byId.get(ids[0]).status === 'emailed'), 'pin turned green');
    await dd.smoke('put', { k: 'sent', v: ids });

    // Reply arrives (test mailbox), shows in the email panel.
    await dd.out('testReply', { id: ids[0], text: 'Hello Anna,\n\nYes, send us your price list 👍\n\nMarko' });
    ok(await until(() => App.M.unread.length === 1), 'unread reply counted');
    App.tools.emails();
    await sleep(800); await shot('02-emails');
    await dd.smoke('put', { k: 'replied', v: ids[0] });
    // B opens it; wait for "read by" here.
    ok(await until(() => { const m = App.M.list.find(x => x.dir === 'in'); return m && m.readBy; }, 60000), 'reply read on B shows "Read by" on A: ' + ((App.M.list.find(x => x.dir === 'in') || {}).readBy || ''));
    App.Mail.openThread(ids[0]);
    await sleep(1200); await shot('03-thread');

    // Card panel with outreach section.
    App.renderCard(ids[0]); await sleep(600); await shot('04-card');

    // Table.
    App.tools.table(); await sleep(1000); await shot('05-table'); App.tools.table();

    // Chat with emoji, mention, company link and reaction.
    App.showPane('chat'); await sleep(500);
    const c0 = App.S.byId.get(ids[0]);
    await dd.chatSend({ text: `Morning team :tada: @[Mihai Ionescu] check #[${c0.name}](${c0.id}) — they replied!` });
    ok(await until(() => document.querySelectorAll('.ch-m').length >= 1), 'chat message shown');
    await until(async () => (await dd.smoke('get', 'chatB')), 60000);
    await sleep(1500);
    const first = (await dd.chatList())[0];
    await dd.chatReact(first.id, '🔥', true);
    await sleep(800);
    $('#chEmoji').click(); await sleep(900); await shot('06-chat');
    document.querySelectorAll('.emoji-pop').forEach(p => p.remove());
    await dd.chatExport({ format: 'html', file: dirs.data + '/chat.html' });
    ok(true, 'chat exported');

    // Leaderboard + news reel + reply tour.
    App.showPane('leaders'); App.Reel.setReel(true); await sleep(2500); await shot('07-leaders-reel');

    // Shared note and an office card on the map; browser card with tabs.
    const nid = await dd.saveCard({ kind: 'note', title: 'Note', text: 'Call Slovenian leads on Monday', lat: 46.05, lon: 14.5 });
    await sleep(800); App.Wins.openCard(nid);
    App.tools.browser(); await sleep(4000);
    await shot('08-cards-browser');

    // Focus area via magnifier logic, radio.
    App.Focus.openAt({ lng: 14.5, lat: 46.1 }, { x: 200, y: 200 }); await sleep(3500);
    App.Radio.setOn(true); await sleep(5000);
    await shot('09-focus-radio');

    // Colour schemes.
    Schemes.use('avacone-light'); await sleep(2000); await shot('10-avacone-light');
    Schemes.use('avacone-dark'); await sleep(2000); await shot('11-avacone-dark');
    Schemes.openEditor(); await sleep(600); await shot('12-scheme-editor'); $('#schemeDlg').close();
    Schemes.use('green');

    // Outreach dialog (Microsoft 365 sign-in guide) and export dialog.
    await dd.out('disconnect');
    await App.Mail.openOutreach('account'); await sleep(600); await shot('13-outreach-account'); $('#outDlg').close();
    App.tools.export(); await sleep(400); await shot('14-export'); $('#exportDlg').close();
    const r = $('#map').getBoundingClientRect();
    const pdf = await dd.exportRun({ format: 'pdf', file: dirs.data + '/report.pdf', ids: App.S.filtered.map(c => c.id), history: true, title: 'Slovenia', mapRect: { x: r.left, y: r.top, width: r.width, height: r.height } });
    ok(pdf && pdf.files, 'PDF report exported');

    // Meeting pauses radio.
    await dd.out('connect', { kind: 'test', testDir: dirs.shared + '/box', testName: 'Anna Popescu', testAddress: 'anna@test.local' });
    await dd.out('testMeeting', 3);
    ok(await until(() => !App.Radio.playing && !$('#meetingPill').hidden, 15000), 'meeting shows in the top bar and pauses the radio');
    await dd.smoke('put', { k: 'meeting', v: true });
    await sleep(1500); await shot('15-meeting');
    await until(async () => (await dd.smoke('get', 'doneB')), 60000);
  } catch (e) { R.push('FAIL exception ' + (e && e.stack || e)); }
  return R.join('\n');
})();
