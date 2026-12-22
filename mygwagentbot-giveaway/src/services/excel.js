const ExcelJS = require('exceljs');
const { formatUtc } = require('./template');

async function buildParticipantsWorkbook(giveaway, participants, drawLogs) {
  const wb = new ExcelJS.Workbook();
  wb.creator = '@mygwagentbot Giveaway Bot';
  wb.created = new Date();

  const totalEntries = participants.reduce((acc, p) => acc + Number(p.total_entries || 0), 0);
  const activeWinnerIds = new Set(
    drawLogs.filter((d) => d.is_active_winner).map((d) => String(d.winner_user_id))
  );

  const navyFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  const accentFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  const zebraFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  const winnerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
  const headerFont = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  const bodyFont = { name: 'Calibri', size: 11, color: { argb: 'FF0F172A' } };
  const borderThin = {
    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  };

  // ================= SHEET 1: PARTICIPANTS LIST =================
  const wsP = wb.addWorksheet('Participants', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  wsP.columns = [
    { header: '#', key: 'rank', width: 7 },
    { header: 'Telegram User ID', key: 'user_id', width: 18 },
    { header: 'Username', key: 'username', width: 20 },
    { header: 'Full Name', key: 'full_name', width: 24 },
    { header: 'Base Entries', key: 'base_entries', width: 14 },
    { header: 'Bonus Channel Entries', key: 'bonus_entries', width: 20 },
    { header: 'Referral Entries', key: 'referral_entries', width: 16 },
    { header: 'Total Entries', key: 'total_entries', width: 15 },
    { header: 'Win Chance %', key: 'win_chance', width: 15 },
    { header: 'Claimed Bonus Channels', key: 'claimed_bonus', width: 30 },
    { header: 'Referred By (ID)', key: 'referred_by', width: 18 },
    { header: 'Joined At (UTC)', key: 'joined_at', width: 22 },
    { header: 'Status', key: 'status', width: 14 },
  ];

  const headerRow = wsP.getRow(1);
  headerRow.height = 26;
  headerRow.eachCell((cell) => {
    cell.fill = navyFill;
    cell.font = headerFont;
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = borderThin;
  });

  const sorted = [...participants].sort(
    (a, b) => Number(b.total_entries) - Number(a.total_entries) || new Date(a.joined_at_utc) - new Date(b.joined_at_utc)
  );

  sorted.forEach((p, idx) => {
    const fullName = [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Unknown';
    const isWin = activeWinnerIds.has(String(p.user_id));
    const chance = totalEntries > 0 ? Number(p.total_entries) / totalEntries : 0;
    const claimed = Array.isArray(p.claimed_bonus_channels)
      ? p.claimed_bonus_channels.join(', ')
      : '';

    const row = wsP.addRow({
      rank: idx + 1,
      user_id: String(p.user_id),
      username: p.username ? `@${p.username}` : '—',
      full_name: fullName,
      base_entries: Number(p.base_entries || 1),
      bonus_entries: Number(p.bonus_entries || 0),
      referral_entries: Number(p.referral_entries || 0),
      total_entries: Number(p.total_entries || 1),
      win_chance: chance,
      claimed_bonus: claimed || '—',
      referred_by: p.referred_by ? String(p.referred_by) : '—',
      joined_at: formatUtc(p.joined_at_utc),
      status: isWin ? 'WINNER' : 'Entered',
    });

    row.height = 20;
    row.eachCell((cell, colNumber) => {
      cell.font = isWin ? { ...bodyFont, bold: true, color: { argb: 'FF166534' } } : bodyFont;
      cell.border = borderThin;
      if (isWin) {
        cell.fill = winnerFill;
      } else if (idx % 2 === 1) {
        cell.fill = zebraFill;
      }
      if ([1, 5, 6, 7, 8, 9, 13].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });
    row.getCell('win_chance').numFmt = '0.00%';
  });

  // Totals footer row
  if (sorted.length > 0) {
    const lastDataRow = sorted.length + 1;
    const totalRow = wsP.addRow({
      rank: '',
      user_id: 'TOTALS',
      username: `${sorted.length} users`,
      full_name: '',
      base_entries: { formula: `SUM(E2:E${lastDataRow})` },
      bonus_entries: { formula: `SUM(F2:F${lastDataRow})` },
      referral_entries: { formula: `SUM(G2:G${lastDataRow})` },
      total_entries: { formula: `SUM(H2:H${lastDataRow})` },
      win_chance: { formula: `SUM(I2:I${lastDataRow})` },
      claimed_bonus: '',
      referred_by: '',
      joined_at: '',
      status: '',
    });
    totalRow.height = 24;
    totalRow.eachCell((cell, colNumber) => {
      cell.fill = accentFill;
      cell.font = headerFont;
      cell.border = borderThin;
      cell.alignment = { vertical: 'middle', horizontal: colNumber >= 5 && colNumber <= 9 ? 'center' : 'left' };
    });
    totalRow.getCell('win_chance').numFmt = '0.00%';
  }

  wsP.autoFilter = {
    from: 'A1',
    to: 'M1',
  };

  // ================= SHEET 2: GIVEAWAY SUMMARY =================
  const wsS = wb.addWorksheet('Giveaway Summary');
  wsS.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 58 },
  ];
  wsS.getRow(1).eachCell((cell) => {
    cell.fill = navyFill;
    cell.font = headerFont;
    cell.border = borderThin;
  });

  const activeWinnersText = drawLogs
    .filter((d) => d.is_active_winner)
    .map((d) => `${d.winner_username ? '@' + d.winner_username : d.winner_name} (ID: ${d.winner_user_id}, Entries: ${d.winner_entries})`)
    .join('; ') || 'Not drawn yet';

  const summaryPairs = [
    ['Giveaway ID', giveaway.id],
    ['Title', giveaway.title],
    ['Prize', giveaway.prize],
    ['Status', String(giveaway.status || '').toUpperCase()],
    ['Host', `${giveaway.host_name || ''} ${giveaway.host_username ? '(@' + giveaway.host_username + ')' : ''} [ID: ${giveaway.host_id}]`.trim()],
    ['Target Channel', giveaway.target_chat_title || giveaway.target_chat_id || 'Not posted'],
    ['Created At (UTC)', formatUtc(giveaway.created_at_utc)],
    ['Scheduled End (UTC)', formatUtc(giveaway.ends_at_utc)],
    ['Actual Ended At (UTC)', giveaway.ended_at_utc ? formatUtc(giveaway.ended_at_utc) : '—'],
    ['Winners Count', giveaway.winners_count],
    ['Total Participants', participants.length],
    ['Total Weighted Entries', totalEntries],
    ['Required Channels', (giveaway.required_channels || []).map((c) => c.username ? `@${c.username}` : c.chat_id).join(', ') || 'None'],
    ['Bonus Channels', (giveaway.bonus_channels || []).map((c) => `${c.username ? '@' + c.username : c.chat_id} (+${c.bonus_entries})`).join(', ') || 'None'],
    ['Referral Bonus', `+${giveaway.referral_bonus || 0} entries/friend (cap ${giveaway.max_referral_entries || 0})`],
    ['Current Official Winner(s)', activeWinnersText],
    ['Exported At (UTC)', formatUtc(new Date())],
  ];

  summaryPairs.forEach(([k, v], i) => {
    const r = wsS.addRow({ field: k, value: v });
    r.eachCell((cell, col) => {
      cell.font = col === 1 ? { ...bodyFont, bold: true } : bodyFont;
      cell.border = borderThin;
      if (i % 2 === 1) cell.fill = zebraFill;
    });
  });

  // ================= SHEET 3: DRAW & REROLL AUDIT LOG =================
  const wsD = wb.addWorksheet('Draw & Reroll Log', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsD.columns = [
    { header: 'Round #', key: 'round', width: 10 },
    { header: 'Slot #', key: 'slot', width: 10 },
    { header: 'Type', key: 'type', width: 14 },
    { header: 'Active Winner?', key: 'active', width: 16 },
    { header: 'Winner ID', key: 'uid', width: 18 },
    { header: 'Username', key: 'uname', width: 20 },
    { header: 'Name', key: 'name', width: 24 },
    { header: 'Entries', key: 'entries', width: 12 },
    { header: 'Winning Ticket #', key: 'ticket', width: 18 },
    { header: 'Pool Entries', key: 'pool_e', width: 14 },
    { header: 'Pool Users', key: 'pool_u', width: 14 },
    { header: 'Drawn At (UTC)', key: 'drawn_at', width: 22 },
  ];
  wsD.getRow(1).eachCell((cell) => {
    cell.fill = navyFill;
    cell.font = headerFont;
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = borderThin;
  });

  drawLogs.forEach((d, i) => {
    const r = wsD.addRow({
      round: d.round_number,
      slot: d.slot_number,
      type: String(d.draw_type || 'initial').toUpperCase(),
      active: d.is_active_winner ? 'YES' : 'SUPERSEDED',
      uid: String(d.winner_user_id),
      uname: d.winner_username ? `@${d.winner_username}` : '—',
      name: d.winner_name,
      entries: d.winner_entries,
      ticket: d.winning_ticket,
      pool_e: d.total_entries_pool,
      pool_u: d.total_participants_pool,
      drawn_at: formatUtc(d.drawn_at_utc),
    });
    r.eachCell((cell) => {
      cell.font = bodyFont;
      cell.border = borderThin;
      if (d.is_active_winner) cell.fill = winnerFill;
      else if (i % 2 === 1) cell.fill = zebraFill;
    });
  });

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

module.exports = {
  buildParticipantsWorkbook,
};
