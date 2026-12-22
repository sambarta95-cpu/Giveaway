const DEFAULT_TEMPLATE_BODY = [
  '🎁 <b>{{title}}</b>',
  '',
  '🏆 <b>Prize:</b> {{prize}}',
  '{{description_block}}',
  '👑 <b>Winners:</b> {{winners_count}}',
  '⏰ <b>Ends (UTC):</b> <code>{{end_time_utc}}</code>',
  '{{required_channels_block}}',
  '{{bonus_channels_block}}',
  '🎟 <b>Participants:</b> {{participants_count}}  •  <b>Total Entries:</b> {{entries_count}}',
  '',
  '👇 <i>Tap Participate to enter, boost your odds with bonus channels, and watch the live weighted Roulette Wheel!</i>',
].join('\n');

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatUtc(dateInput) {
  if (!dateInput) return 'TBD UTC';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'TBD UTC';
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi} UTC`;
}

function formatChannelLabel(ch) {
  const title = escapeHtml(ch.title || ch.username || ch.chat_id || 'Channel');
  if (ch.invite_link) {
    return `<a href="${escapeHtml(ch.invite_link)}">${title}</a>`;
  }
  const cleanUser = (ch.username || '').replace(/^@/, '').trim();
  if (cleanUser) {
    return `<a href="https://t.me/${escapeHtml(cleanUser)}">@${escapeHtml(cleanUser)}</a>`;
  }
  return `<b>${title}</b>`;
}

function renderGiveawayPost(giveaway, stats = {}, activeWinners = []) {
  const tpl = (giveaway.body_template && giveaway.body_template.trim()) || DEFAULT_TEMPLATE_BODY;
  const reqChannels = Array.isArray(giveaway.required_channels) ? giveaway.required_channels : [];
  const bonusChannels = Array.isArray(giveaway.bonus_channels) ? giveaway.bonus_channels : [];

  const requiredList = reqChannels.length
    ? reqChannels.map((c) => `  • ${formatChannelLabel(c)}`).join('\n')
    : '  • Open to everyone';

  const bonusListParts = bonusChannels.map(
    (c) => `  • ${formatChannelLabel(c)} <b>(+${Number(c.bonus_entries) || 1} entries)</b>`
  );
  if (Number(giveaway.referral_bonus) > 0) {
    bonusListParts.push(
      `  • Invite friends via referral link <b>(+${Number(giveaway.referral_bonus)} entries/friend)</b>`
    );
  }
  const bonusList = bonusListParts.length ? bonusListParts.join('\n') : '  • None';

  const descriptionBlock = giveaway.description && giveaway.description.trim()
    ? `\n📝 ${escapeHtml(giveaway.description.trim())}\n`
    : '';

  const requiredBlock = reqChannels.length
    ? `\n📌 <b>Required Channels:</b>\n${requiredList}`
    : '';

  const bonusBlock = bonusListParts.length
    ? `\n⚡ <b>Bonus Entries:</b>\n${bonusList}`
    : '';

  const participantsCount = Number(stats.participantsCount ?? giveaway.participants_count ?? 0);
  const entriesCount = Number(stats.entriesCount ?? giveaway.entries_count ?? 0);

  const vars = {
    '{{title}}': escapeHtml(giveaway.title || 'Untitled Giveaway'),
    '{{prize}}': escapeHtml(giveaway.prize || 'Mystery Prize'),
    '{{description}}': escapeHtml(giveaway.description || ''),
    '{{description_block}}': descriptionBlock,
    '{{winners_count}}': String(giveaway.winners_count || 1),
    '{{end_time_utc}}': formatUtc(giveaway.ends_at_utc),
    '{{required_channels}}': requiredList,
    '{{required_channels_block}}': requiredBlock,
    '{{bonus_channels}}': bonusList,
    '{{bonus_channels_block}}': bonusBlock,
    '{{participants_count}}': String(participantsCount),
    '{{entries_count}}': String(entriesCount),
    '{{host_name}}': escapeHtml(giveaway.host_name || giveaway.host_username || 'Host'),
    '{{status}}': String(giveaway.status || 'active').toUpperCase(),
  };

  let text = tpl;
  for (const [k, v] of Object.entries(vars)) {
    text = text.split(k).join(v);
  }
  // Clean excessive blank lines
  text = text.replace(/\n{3,}/g, '\n\n').trim();

  if (giveaway.status === 'ended') {
    const winnerLines = activeWinners.length
      ? activeWinners
          .map((w, idx) => {
            const handle = w.winner_username ? `@${escapeHtml(w.winner_username)}` : escapeHtml(w.winner_name);
            return `  ${idx + 1}. <b>${handle}</b> (${w.winner_entries} entries)`;
          })
          .join('\n')
      : '  • No eligible participants';

    text += `\n\n🏁 <b>GIVEAWAY ENDED</b> (${formatUtc(giveaway.ended_at_utc || new Date())})\n🎉 <b>Official Winner(s):</b>\n${winnerLines}`;
  }

  // Telegram photo captions have a 1024-char hard limit
  const maxLen = giveaway.has_photo !== false ? 1015 : 4080;
  if (text.length > maxLen) {
    text = text.slice(0, maxLen - 3) + '...';
  }
  return text;
}

module.exports = {
  DEFAULT_TEMPLATE_BODY,
  escapeHtml,
  formatUtc,
  renderGiveawayPost,
};
