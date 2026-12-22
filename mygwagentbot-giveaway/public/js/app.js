(function () {
  const tg = window.Telegram?.WebApp || null;
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#0b0f1a'); } catch {}
    try { tg.setBackgroundColor('#0b0f1a'); } catch {}
  }

  // ==================== APP STATE ====================
  const state = {
    boot: null,
    activeTab: 'create',
    selectedThemeId: 'cyber_neon',
    uploadedMediaId: null,
    uploadedMediaUrl: null,
    requiredChannels: [],
    bonusChannels: [],
    currentRouletteGw: null,
    currentEnterGw: null,
    pendingReferrer: null,
    sseSource: null,
    roulette: null,
    selectedDrawIndex: -1,
  };

  // ==================== HELPERS ====================
  function $(id) {
    return document.getElementById(id);
  }

  function toast(msg, type = 'info') {
    const el = $('toast');
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 3600);
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatUtc(dateInput) {
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '—';
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi} UTC`;
  }

  function toUtcDatetimeLocalValue(date) {
    const d = new Date(date);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
  }

  function parseUtcDatetimeLocal(val) {
    if (!val) return null;
    // Treat datetime-local strictly as UTC by appending Z
    const iso = val.length === 16 ? `${val}:00Z` : `${val}Z`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  function formatCountdown(endsAtIso) {
    const diff = new Date(endsAtIso).getTime() - Date.now();
    if (diff <= 0) return 'Ended';
    const secs = Math.floor(diff / 1000);
    const d = Math.floor(secs / 86400);
    const h = Math.floor((secs % 86400) / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function openTgLink(url) {
    if (!url) return;
    if (tg && typeof tg.openTelegramLink === 'function' && url.includes('t.me/')) {
      tg.openTelegramLink(url);
    } else if (tg && typeof tg.openLink === 'function') {
      tg.openLink(url);
    } else {
      window.open(url, '_blank');
    }
  }

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (tg?.initData) {
      headers['x-telegram-init-data'] = tg.initData;
    }
    if (!(opts.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }
    const resp = await fetch(`/api${path}`, { ...opts, headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  function buildExcelDownloadUrl(gwId) {
    const q = tg?.initData ? `?initData=${encodeURIComponent(tg.initData)}` : '';
    return `/api/giveaways/${encodeURIComponent(gwId)}/export${q}`;
  }

  function getChannelLink(ch) {
    if (ch.invite_link) return ch.invite_link;
    const u = (ch.username || '').replace(/^@/, '').trim();
    if (u) return `https://t.me/${u}`;
    if (String(ch.chat_id || '').startsWith('@')) {
      return `https://t.me/${String(ch.chat_id).slice(1)}`;
    }
    return '';
  }

  function getGiveawayBannerUrl(gw) {
    if (gw.media_id) return `/api/media/${gw.media_id}`;
    if (gw.custom_image_url) return gw.custom_image_url;
    return `/themes/${gw.theme_id || 'cyber_neon'}.png`;
  }

  // ==================== UTC CLOCK ====================
  function startUtcClock() {
    const update = () => {
      const now = new Date();
      const hh = String(now.getUTCHours()).padStart(2, '0');
      const mi = String(now.getUTCMinutes()).padStart(2, '0');
      const ss = String(now.getUTCSeconds()).padStart(2, '0');
      $('utcClock').textContent = `${hh}:${mi}:${ss} UTC`;
    };
    update();
    setInterval(update, 1000);
  }

  // ==================== NAVIGATION ====================
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    const targetView = $(`view-${tabName}`);
    if (targetView) targetView.classList.add('active');
    const navBtn = document.querySelector(`.nav-btn[data-tab="${tabName}"]`);
    if (navBtn) navBtn.classList.add('active');

    if (tabName === 'roulette') {
      setTimeout(() => state.roulette?.resize(), 50);
    }
    if (tabName === 'manage') {
      refreshBootstrapLists();
    }
  }

  // ==================== BUILDER & TEMPLATE LOGIC ====================
  function renderThemePicker() {
    const themes = state.boot?.themes || [];
    const grid = $('themeGrid');
    grid.innerHTML = themes
      .map(
        (t) => `
      <div class="theme-card ${!state.uploadedMediaId && !$('gwCustomImageUrl').value && state.selectedThemeId === t.id ? 'selected' : ''}" data-theme-id="${t.id}">
        <img src="/themes/${t.file}" alt="${escapeHtml(t.name)}" />
        <div class="theme-name">${escapeHtml(t.name)}</div>
      </div>`
      )
      .join('');

    grid.querySelectorAll('.theme-card').forEach((card) => {
      card.addEventListener('click', () => {
        state.selectedThemeId = card.dataset.themeId;
        state.uploadedMediaId = null;
        state.uploadedMediaUrl = null;
        $('gwCustomImageUrl').value = '';
        renderThemePicker();
        updateLivePreview();
      });
    });
  }

  function renderChannelLists() {
    // Required channels
    $('reqCountBadge').textContent = `${state.requiredChannels.length} added`;
    $('reqChannelsList').innerHTML = state.requiredChannels.length
      ? state.requiredChannels
          .map(
            (c, i) => `
          <div class="channel-item">
            <div>
              <div style="font-weight:700;">🔒 ${escapeHtml(c.chat_id)}</div>
              ${c.invite_link ? `<div class="muted">${escapeHtml(c.invite_link)}</div>` : ''}
            </div>
            <button class="btn btn-sm btn-danger" data-remove-req="${i}">✕</button>
          </div>`
          )
          .join('')
      : '<div class="muted" style="margin-bottom:6px;">No required channels — anyone can enter.</div>';

    $('reqChannelsList').querySelectorAll('[data-remove-req]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.requiredChannels.splice(Number(btn.dataset.removeReq), 1);
        renderChannelLists();
        updateLivePreview();
      });
    });

    // Bonus channels
    $('bonusCountBadge').textContent = `${state.bonusChannels.length} channels`;
    $('bonusChannelsList').innerHTML = state.bonusChannels.length
      ? state.bonusChannels
          .map(
            (c, i) => `
          <div class="channel-item">
            <div>
              <div style="font-weight:700;">⚡ ${escapeHtml(c.chat_id)} <span style="color:#86efac;">(+${c.bonus_entries} entries)</span></div>
              ${c.invite_link ? `<div class="muted">${escapeHtml(c.invite_link)}</div>` : ''}
            </div>
            <button class="btn btn-sm btn-danger" data-remove-bonus="${i}">✕</button>
          </div>`
          )
          .join('')
      : '<div class="muted" style="margin-bottom:6px;">Add sponsor/bonus channels to reward extra wheel weight!</div>';

    $('bonusChannelsList').querySelectorAll('[data-remove-bonus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.bonusChannels.splice(Number(btn.dataset.removeBonus), 1);
        renderChannelLists();
        updateLivePreview();
      });
    });
  }

  function renderConnectedChannelsDropdown() {
    const sel = $('targetChannelSelect');
    const prev = sel.value;
    const channels = state.boot?.channels || [];
    sel.innerHTML =
      '<option value="">— Select connected channel or type below —</option>' +
      channels
        .map(
          (c) =>
            `<option value="${escapeHtml(c.chat_id)}">${escapeHtml(c.title)} ${c.username ? '(@' + escapeHtml(c.username) + ')' : ''}</option>`
        )
        .join('');
    if (prev) sel.value = prev;
  }

  function renderTemplateSelectors() {
    const templates = state.boot?.templates || [];
    $('templateSelector').innerHTML =
      '<option value="">— Load a saved template —</option>' +
      templates
        .map((t) => `<option value="${escapeHtml(t.id)}">${t.is_default ? '⭐ ' : ''}${escapeHtml(t.name)}</option>`)
        .join('');

    const listEl = $('savedTemplatesList');
    if (!templates.length) {
      listEl.innerHTML = '<div class="empty-state">No saved templates yet. Create one in the Create tab!</div>';
      return;
    }
    listEl.innerHTML = templates
      .map(
        (t) => `
      <div class="channel-item">
        <div>
          <div style="font-weight:700;">${t.is_default ? '⭐ ' : ''}${escapeHtml(t.name)}</div>
          <div class="muted">${escapeHtml(t.title || 'Custom template')} • Theme: ${escapeHtml(t.theme_id)}</div>
        </div>
        <div class="row">
          <button class="btn btn-sm" data-tpl-load="${t.id}">Load</button>
          <button class="btn btn-sm btn-danger" data-tpl-del="${t.id}">🗑</button>
        </div>
      </div>`
      )
      .join('');

    listEl.querySelectorAll('[data-tpl-load]').forEach((b) => {
      b.addEventListener('click', () => {
        loadTemplateIntoForm(b.dataset.tplLoad);
        switchTab('create');
      });
    });
    listEl.querySelectorAll('[data-tpl-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/templates/${b.dataset.tplDel}`, { method: 'DELETE' });
          toast('Template deleted', 'success');
          await refreshBootstrapLists();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  function setEndDurationMinutes(mins) {
    const target = new Date(Date.now() + mins * 60000);
    $('gwEndUtcInput').value = toUtcDatetimeLocalValue(target);
    updateUtcLabel();
    updateLivePreview();
  }

  function updateUtcLabel() {
    const iso = parseUtcDatetimeLocal($('gwEndUtcInput').value);
    $('utcPreviewLabel').textContent = iso ? `Scheduled End: ${formatUtc(iso)}` : 'Select a valid UTC time';
  }

  function getFormPayload() {
    const targetChat = $('targetChannelManual').value.trim() || $('targetChannelSelect').value.trim();
    const customUrl = $('gwCustomImageUrl').value.trim();
    return {
      title: $('gwTitle').value.trim(),
      prize: $('gwPrize').value.trim(),
      description: $('gwDesc').value.trim(),
      winners_count: Math.max(1, Number($('gwWinnersCount').value || 1)),
      base_entries: Math.max(1, Number($('gwBaseEntries').value || 1)),
      theme_id: state.selectedThemeId,
      media_id: state.uploadedMediaId,
      custom_image_url: customUrl || null,
      target_chat_id: targetChat || null,
      required_channels: state.requiredChannels,
      bonus_channels: state.bonusChannels,
      referral_bonus: Math.max(0, Number($('gwRefBonus').value || 0)),
      max_referral_entries: Math.max(0, Number($('gwMaxRefEntries').value || 0)),
      ends_at_utc: parseUtcDatetimeLocal($('gwEndUtcInput').value),
      reverify_on_draw: $('gwReverifyToggle').checked,
      auto_draw_on_end: $('gwAutoDrawToggle').checked,
      body_template: $('gwBodyTemplate').value,
    };
  }

  function updateLivePreview() {
    const p = getFormPayload();
    const imgUrl = p.media_id
      ? `/api/media/${p.media_id}`
      : p.custom_image_url || `/themes/${p.theme_id || 'cyber_neon'}.png`;
    $('previewBannerImg').src = imgUrl;
    $('mediaModeLabel').textContent = p.media_id
      ? 'Uploaded Custom Pic'
      : p.custom_image_url
      ? 'Custom Image URL'
      : `Theme: ${p.theme_id}`;

    const reqList = p.required_channels.length
      ? p.required_channels.map((c) => `  • ${escapeHtml(c.chat_id)}`).join('\n')
      : '  • Open to everyone';
    const bonusParts = p.bonus_channels.map((c) => `  • ${escapeHtml(c.chat_id)} <b>(+${c.bonus_entries} entries)</b>`);
    if (p.referral_bonus > 0) {
      bonusParts.push(`  • Invite friends via referral link <b>(+${p.referral_bonus} entries/friend)</b>`);
    }
    const bonusList = bonusParts.length ? bonusParts.join('\n') : '  • None';

    const descBlock = p.description ? `\n📝 ${escapeHtml(p.description)}\n` : '';
    const reqBlock = p.required_channels.length ? `\n📌 <b>Required Channels:</b>\n${reqList}` : '';
    const bonusBlock = bonusParts.length ? `\n⚡ <b>Bonus Entries:</b>\n${bonusList}` : '';

    let text = p.body_template || state.boot?.system_default_template || '';
    const vars = {
      '{{title}}': escapeHtml(p.title || 'Your Giveaway Title'),
      '{{prize}}': escapeHtml(p.prize || 'Your Prize Here'),
      '{{description}}': escapeHtml(p.description),
      '{{description_block}}': descBlock,
      '{{winners_count}}': String(p.winners_count),
      '{{end_time_utc}}': formatUtc(p.ends_at_utc),
      '{{required_channels}}': reqList,
      '{{required_channels_block}}': reqBlock,
      '{{bonus_channels}}': bonusList,
      '{{bonus_channels_block}}': bonusBlock,
      '{{participants_count}}': '0',
      '{{entries_count}}': '0',
      '{{host_name}}': escapeHtml(state.boot?.user?.first_name || 'Host'),
      '{{status}}': 'ACTIVE',
    };
    for (const [k, v] of Object.entries(vars)) {
      text = text.split(k).join(v);
    }
    text = text.replace(/\n{3,}/g, '\n\n').trim();
    // Safe subset preview rendering
    $('previewPostBody').innerHTML = text.replace(/\n/g, '<br/>');
  }

  function loadTemplateIntoForm(tplId) {
    const tpl = (state.boot?.templates || []).find((t) => t.id === tplId);
    if (!tpl) return;
    $('gwTitle').value = tpl.title || '';
    $('gwPrize').value = tpl.prize || '';
    $('gwDesc').value = tpl.description || '';
    $('gwWinnersCount').value = tpl.winners_count || 1;
    $('gwBaseEntries').value = tpl.base_entries || 1;
    $('gwRefBonus').value = tpl.referral_bonus ?? 1;
    $('gwMaxRefEntries').value = tpl.max_referral_entries ?? 10;
    $('gwReverifyToggle').checked = tpl.reverify_on_draw !== false;
    $('gwBodyTemplate').value = tpl.body_template || state.boot?.system_default_template || '';
    state.selectedThemeId = tpl.theme_id || 'cyber_neon';
    state.uploadedMediaId = tpl.media_id || null;
    $('gwCustomImageUrl').value = tpl.custom_image_url || '';
    state.requiredChannels = Array.isArray(tpl.required_channels) ? JSON.parse(JSON.stringify(tpl.required_channels)) : [];
    state.bonusChannels = Array.isArray(tpl.bonus_channels) ? JSON.parse(JSON.stringify(tpl.bonus_channels)) : [];
    renderThemePicker();
    renderChannelLists();
    updateLivePreview();
    toast(`Loaded template "${tpl.name}"`, 'success');
  }

  function resetFormToDefault() {
    $('gwTitle').value = '';
    $('gwPrize').value = '';
    $('gwDesc').value = '';
    $('gwWinnersCount').value = 1;
    $('gwBaseEntries').value = 1;
    $('gwRefBonus').value = 2;
    $('gwMaxRefEntries').value = 20;
    $('gwReverifyToggle').checked = true;
    $('gwAutoDrawToggle').checked = true;
    $('gwBodyTemplate').value =
      state.boot?.settings?.default_template_body || state.boot?.system_default_template || '';
    state.selectedThemeId = state.boot?.settings?.default_theme_id || 'cyber_neon';
    state.uploadedMediaId = null;
    state.uploadedMediaUrl = null;
    $('gwCustomImageUrl').value = '';
    state.requiredChannels = [];
    state.bonusChannels = [];
    setEndDurationMinutes(1440);
    renderThemePicker();
    renderChannelLists();
    updateLivePreview();
  }

  // ==================== MANAGE HOST GIVEAWAYS ====================
  function renderManageGiveaways() {
    const list = state.boot?.my_giveaways || [];
    const el = $('myGiveawaysList');
    if (!list.length) {
      el.innerHTML = '<div class="empty-state">You have not created any giveaways yet. Use the Create tab to launch your first one!</div>';
      return;
    }

    el.innerHTML = list
      .map((g) => {
        const badgeCls = g.status === 'active' ? 'badge-active' : g.status === 'ended' ? 'badge-ended' : 'badge-draft';
        return `
        <div class="card" style="background: var(--bg-input); margin-bottom: 10px; padding: 12px;">
          <div class="space-between" style="margin-bottom: 6px;">
            <div style="font-weight: 800; font-size: 14.5px;">${escapeHtml(g.title)}</div>
            <span class="badge ${badgeCls}">${escapeHtml(g.status)}</span>
          </div>
          <div class="muted" style="margin-bottom: 6px;">
            🏆 ${escapeHtml(g.prize)} • 📣 ${escapeHtml(g.target_chat_title || g.target_chat_id || 'No channel')}
          </div>
          <div class="muted" style="margin-bottom: 10px;">
            👥 <b>${g.participants_count || 0}</b> users • 🎟 <b>${g.entries_count || 0}</b> entries • ⏰ ${formatUtc(g.ends_at_utc)}
          </div>
          <div class="row-wrap">
            ${g.status === 'draft' ? `<button class="btn btn-sm btn-primary" data-act="activate" data-id="${g.id}">🚀 Post & Activate</button>` : ''}
            ${g.status === 'active' ? `<button class="btn btn-sm btn-danger" data-act="end" data-id="${g.id}">🛑 End Now</button>` : ''}
            ${g.status === 'ended' ? `<button class="btn btn-sm btn-warning" data-act="reroll" data-id="${g.id}">🔄 Reroll</button>` : ''}
            <button class="btn btn-sm" data-act="roulette" data-id="${g.id}">🎰 Roulette</button>
            <button class="btn btn-sm" data-act="excel-dm" data-id="${g.id}">📊 Excel (DM)</button>
            <button class="btn btn-sm" data-act="excel-dl" data-id="${g.id}">📥 .xlsx</button>
            <button class="btn btn-sm" data-act="copy-link" data-id="${g.id}">🔗 Link</button>
          </div>
        </div>`;
      })
      .join('');

    el.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => handleHostGiveawayAction(btn.dataset.act, btn.dataset.id));
    });
  }

  async function handleHostGiveawayAction(act, gwId) {
    try {
      if (act === 'roulette') {
        await loadRouletteGiveaway(gwId);
        switchTab('roulette');
        return;
      }
      if (act === 'copy-link') {
        const botName = state.boot?.bot?.username || 'mygwagentbot';
        const appName = state.boot?.bot?.mini_app_short_name || 'giveaway';
        const link = `https://t.me/${botName}/${appName}?startapp=gw_${gwId}`;
        await navigator.clipboard?.writeText(link).catch(() => {});
        toast(`Copied link: ${link}`, 'success');
        return;
      }
      if (act === 'excel-dl') {
        window.open(buildExcelDownloadUrl(gwId), '_blank');
        return;
      }
      if (act === 'excel-dm') {
        toast('Generating Excel & sending to @mygwagentbot DM...');
        const res = await api(`/giveaways/${gwId}/export-dm`, { method: 'POST' });
        toast(res.message || 'Excel sent to your Telegram DM!', 'success');
        return;
      }
      if (act === 'activate') {
        const target = prompt('Enter target channel (@channel or -100id), or leave empty to use saved channel:') || '';
        const res = await api(`/giveaways/${gwId}/activate`, {
          method: 'POST',
          body: JSON.stringify({ target_chat_id: target.trim() || undefined }),
        });
        toast(`Posted & activated in ${res.giveaway.target_chat_title || 'channel'}!`, 'success');
        await refreshBootstrapLists();
        return;
      }
      if (act === 'end') {
        if (!confirm('End this giveaway right now and pick the weighted winner(s)?')) return;
        toast('Ending giveaway & running official weighted draw...');
        await api(`/giveaways/${gwId}/end`, { method: 'POST' });
        toast('Giveaway ended! Opening official Roulette Spin!', 'success');
        await refreshBootstrapLists();
        await loadRouletteGiveaway(gwId, true);
        switchTab('roulette');
        return;
      }
      if (act === 'reroll') {
        if (!confirm('Reroll winner(s) now? Previous winners will be excluded.')) return;
        toast('Rerolling winner(s)...');
        await api(`/giveaways/${gwId}/reroll`, {
          method: 'POST',
          body: JSON.stringify({ exclude_previous: true }),
        });
        toast('Reroll complete! Spinning wheel to new winner!', 'success');
        await refreshBootstrapLists();
        await loadRouletteGiveaway(gwId, true);
        switchTab('roulette');
        return;
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ==================== ROULETTE ARENA ====================
  function populateGiveawaySelectors() {
    const combined = [];
    const seen = new Set();
    for (const g of [...(state.boot?.my_giveaways || []), ...(state.boot?.active_giveaways || [])]) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        combined.push(g);
      }
    }
    const html =
      '<option value="">— Select a giveaway —</option>' +
      combined
        .map(
          (g) =>
            `<option value="${g.id}">[${g.status.toUpperCase()}] ${escapeHtml(g.title)} (${g.participants_count || 0} users)</option>`
        )
        .join('');

    const prevR = $('rouletteGiveawaySelect').value;
    const prevE = $('enterGiveawaySelect').value;
    $('rouletteGiveawaySelect').innerHTML = html;
    $('enterGiveawaySelect').innerHTML = html;
    if (prevR) $('rouletteGiveawaySelect').value = prevR;
    if (prevE) $('enterGiveawaySelect').value = prevE;
  }

  function connectRouletteSSE(gwId) {
    if (state.sseSource) {
      state.sseSource.close();
      state.sseSource = null;
    }
    if (!gwId) return;
    try {
      const es = new EventSource(`/api/giveaways/${encodeURIComponent(gwId)}/stream`);
      es.addEventListener('participants_updated', () => {
        if (state.currentRouletteGw?.giveaway?.id === gwId && !state.roulette?.spinning) {
          loadRouletteGiveaway(gwId, false, true);
        }
      });
      es.addEventListener('roulette_draw', async (evt) => {
        toast('🎰 Official Roulette Draw Triggered Live!', 'success');
        await loadRouletteGiveaway(gwId, true, true);
      });
      state.sseSource = es;
    } catch {}
  }

  async function loadRouletteGiveaway(gwId, autoSpinLatest = false, keepSse = false) {
    if (!gwId) return;
    try {
      const data = await api(`/giveaways/${gwId}`);
      state.currentRouletteGw = data;
      $('rouletteGiveawaySelect').value = gwId;

      const gw = data.giveaway;
      $('rouletteTitle').textContent = gw.title;
      $('rouletteMeta').textContent = `Prize: ${gw.prize} • Ends: ${formatUtc(gw.ends_at_utc)}`;
      const badge = $('rouletteStatusBadge');
      badge.textContent = gw.status.toUpperCase();
      badge.className = `badge ${gw.status === 'active' ? 'badge-active' : gw.status === 'ended' ? 'badge-ended' : 'badge-draft'}`;

      state.roulette.setParticipants(data.wheel_participants || []);
      $('rouletteTotalsLabel').textContent = `${data.stats.participants_count} users • ${data.stats.entries_count} total entries`;

      // Render round selector & winner banner if ended
      const logs = data.draw_logs || [];
      const roundPicker = $('rouletteRoundPicker');
      const winnerBanner = $('rouletteWinnerBanner');

      if (logs.length > 0) {
        state.selectedDrawIndex = logs.length - 1;
        roundPicker.innerHTML = logs
          .map(
            (d, idx) =>
              `<button class="preset-btn ${idx === state.selectedDrawIndex ? 'active' : ''}" data-draw-idx="${idx}">
                ${d.draw_type === 'reroll' ? '🔄 Reroll' : '🏆 Draw'} R${d.round_number}#${d.slot_number}
              </button>`
          )
          .join('');
        roundPicker.querySelectorAll('[data-draw-idx]').forEach((b) => {
          b.addEventListener('click', () => {
            state.selectedDrawIndex = Number(b.dataset.drawIdx);
            roundPicker.querySelectorAll('[data-draw-idx]').forEach((x) => x.classList.remove('active'));
            b.classList.add('active');
            spinOfficialDrawLog(logs[state.selectedDrawIndex]);
          });
        });

        const activeWins = data.active_winners || [];
        winnerBanner.style.display = 'block';
        winnerBanner.innerHTML = `
          <h3>🎊 Official Winner${activeWins.length > 1 ? 's' : ''}</h3>
          ${activeWins
            .map(
              (w) =>
                `<div style="font-weight:700; margin-top:3px;">🏆 #${w.slot_number}: ${escapeHtml(
                  w.winner_username ? '@' + w.winner_username : w.winner_name
                )} <span class="muted">(${w.winner_entries} entries • Ticket #${w.winning_ticket + 1}/${w.total_entries_pool})</span></div>`
            )
            .join('')}
        `;
        $('btnSpinOfficialOrDemo').textContent = '▶️ Replay Official Winning Spin';
      } else {
        roundPicker.innerHTML = '';
        winnerBanner.style.display = 'none';
        $('btnSpinOfficialOrDemo').textContent = '🎲 Test Preview Spin (Demo)';
      }

      // Host controls visibility
      const hostBox = $('rouletteHostControls');
      if (data.is_host) {
        hostBox.style.display = 'block';
        $('btnWheelEndNow').style.display = gw.status === 'active' ? 'inline-flex' : 'none';
        $('btnWheelReroll').style.display = gw.status === 'ended' ? 'inline-flex' : 'none';
      } else {
        hostBox.style.display = 'none';
      }

      // Weighted Odds List
      const activeWinIds = new Set((data.active_winners || []).map((w) => String(w.winner_user_id)));
      const sorted = [...(data.wheel_participants || [])].sort((a, b) => b.total_entries - a.total_entries);
      $('oddsList').innerHTML = sorted.length
        ? sorted
            .map((p, i) => {
              const origIdx = data.wheel_participants.findIndex((x) => x.user_id === p.user_id);
              const col = state.roulette.getSliceColor(origIdx >= 0 ? origIdx : i);
              const isWin = activeWinIds.has(String(p.user_id));
              return `
              <div class="odds-row ${isWin ? 'is-winner' : ''}">
                <div class="row" style="min-width:0;">
                  <span class="odds-color" style="background:${col};"></span>
                  <div style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    <span style="font-weight:700;">${isWin ? '👑 ' : ''}${escapeHtml(p.display_name)}</span>
                    <div class="muted">Base ${p.base_entries} + Bonus ${p.bonus_entries} + Ref ${p.referral_entries}</div>
                  </div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                  <div style="font-weight:800; color:#38bdf8;">${p.total_entries}x</div>
                  <div class="muted">${p.win_chance_pct}% odds</div>
                </div>
              </div>`;
            })
            .join('')
        : '<div class="empty-state">No participants have entered yet. Share the giveaway link!</div>';

      if (!keepSse) connectRouletteSSE(gwId);

      if (autoSpinLatest && logs.length > 0) {
        setTimeout(() => spinOfficialDrawLog(logs[logs.length - 1]), 250);
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function spinOfficialDrawLog(drawLog) {
    if (!drawLog || !state.roulette) return;
    state.roulette.spinToTicket(drawLog.winning_ticket, () => {
      const winnerLabel = drawLog.winner_username ? '@' + drawLog.winner_username : drawLog.winner_name;
      toast(`🏆 Official Winner: ${winnerLabel} (${drawLog.winner_entries} entries)!`, 'success');
    });
  }

  // ==================== PARTICIPANT ENTER & BONUS VIEW ====================
  async function loadEnterGiveaway(gwId) {
    if (!gwId) return;
    try {
      const data = await api(`/giveaways/${gwId}`);
      state.currentEnterGw = data;
      $('enterGiveawaySelect').value = gwId;

      const gw = data.giveaway;
      const me = data.my_entry;
      const reqs = gw.required_channels || [];
      const bonuses = gw.bonus_channels || [];
      const claimedSet = new Set(me?.claimed_bonus_channels || []);

      const myPct =
        me && data.stats.entries_count > 0
          ? ((me.total_entries / data.stats.entries_count) * 100).toFixed(2)
          : '0.00';

      $('enterDetailContainer').innerHTML = `
        <div class="card" style="padding:0; overflow:hidden;">
          <img src="${escapeHtml(getGiveawayBannerUrl(gw))}" class="tg-preview-img" style="max-height:200px;" alt="Banner" />
          <div style="padding:14px;">
            <div class="space-between" style="margin-bottom:6px;">
              <div style="font-weight:800; font-size:17px;">${escapeHtml(gw.title)}</div>
              <span class="badge ${gw.status === 'active' ? 'badge-active' : 'badge-ended'}">${escapeHtml(gw.status)}</span>
            </div>
            <div style="font-size:14px; font-weight:700; color:#fde047; margin-bottom:6px;">🏆 Prize: ${escapeHtml(gw.prize)}</div>
            ${gw.description ? `<div class="muted" style="margin-bottom:10px; font-size:13px; color:#cbd5e1;">${escapeHtml(gw.description)}</div>` : ''}

            <div class="grid-3" style="margin-bottom:12px;">
              <div class="stat-box">
                <div class="stat-val">${data.stats.participants_count}</div>
                <div class="stat-lbl">Participants</div>
              </div>
              <div class="stat-box">
                <div class="stat-val">${data.stats.entries_count}</div>
                <div class="stat-lbl">Total Entries</div>
              </div>
              <div class="stat-box">
                <div class="stat-val" style="font-size:14px; color:#38bdf8;">${formatCountdown(gw.ends_at_utc)}</div>
                <div class="stat-lbl">Ends (UTC)</div>
              </div>
            </div>

            <div class="muted" style="text-align:center; margin-bottom:12px;">
              ⏰ Exact UTC End: <b>${formatUtc(gw.ends_at_utc)}</b> • 👑 ${gw.winners_count} Winner(s)
            </div>

            ${
              me
                ? `<div class="winner-banner" style="margin-top:0; margin-bottom:12px;">
                     <h3>✅ You're Entered!</h3>
                     <div style="font-weight:700;">Your Entries: ${me.total_entries} (Win Odds: ${myPct}%)</div>
                     <div class="muted">Base: ${me.base_entries} • Bonus Channels: ${me.bonus_entries} • Referrals: ${me.referral_entries}</div>
                   </div>`
                : ''
            }

            ${
              reqs.length
                ? `<div style="margin-bottom:12px;">
                     <div style="font-weight:700; margin-bottom:6px;">🔒 Step 1: Join Required Channel(s)</div>
                     ${reqs
                       .map((c) => {
                         const link = getChannelLink(c);
                         return `
                         <div class="channel-item">
                           <div style="font-weight:600;">${escapeHtml(c.title || c.chat_id)}</div>
                           ${link ? `<button class="btn btn-sm" data-open-url="${escapeHtml(link)}">Join ↗</button>` : '<span class="muted">Channel</span>'}
                         </div>`;
                       })
                       .join('')}
                   </div>`
                : ''
            }

            ${
              gw.status === 'active'
                ? `<button class="btn btn-primary btn-block" id="btnEnterJoinNow" style="padding:12px; font-size:15px;">
                     ${me ? '🔄 Re-Verify Entry Status' : '🎉 Verify Channels & Participate'}
                   </button>`
                : ''
            }

            <button class="btn btn-block" id="btnJumpToRoulette" style="margin-top:8px;">
              🎰 Open Live Weighted Roulette Wheel
            </button>
          </div>
        </div>

        ${
          bonuses.length
            ? `<div class="card">
                 <div class="card-header">
                   <div class="card-title">⚡ Step 2: Bonus Entry Channels</div>
                   <span class="muted">Bigger wheel slice!</span>
                 </div>
                 ${bonuses
                   .map((b) => {
                     const link = getChannelLink(b);
                     const key = String(b.chat_id || '').toLowerCase();
                     const claimed = claimedSet.has(key);
                     return `
                     <div class="channel-item">
                       <div>
                         <div style="font-weight:700;">${claimed ? '✅ ' : '⚡ '}${escapeHtml(b.title || b.chat_id)}</div>
                         <div class="muted" style="color:#86efac;">+${b.bonus_entries} bonus entries ${claimed ? '(Claimed!)' : ''}</div>
                       </div>
                       ${link ? `<button class="btn btn-sm" data-open-url="${escapeHtml(link)}">Join ↗</button>` : ''}
                     </div>`;
                   })
                   .join('')}
                 ${
                   gw.status === 'active'
                     ? `<button class="btn btn-success btn-block" id="btnClaimBonus" style="margin-top:8px;">⚡ Verify & Claim Bonus Entries</button>`
                     : ''
                 }
               </div>`
            : ''
        }

        ${
          gw.referral_bonus > 0 && data.referral_link
            ? `<div class="card">
                 <div class="card-header">
                   <div class="card-title">🤝 Invite Friends for +${gw.referral_bonus} Bonus Entries</div>
                 </div>
                 <div class="muted" style="margin-bottom:8px;">
                   Share your personal link below! Earn <b>+${gw.referral_bonus} entries</b> for every friend who joins (up to ${gw.max_referral_entries} bonus referral entries).
                 </div>
                 <div class="row">
                   <input type="text" readonly value="${escapeHtml(data.referral_link)}" id="myRefLinkInput" />
                   <button class="btn btn-sm btn-primary" id="btnCopyRef">Copy</button>
                 </div>
               </div>`
            : ''
        }
      `;

      $('enterDetailContainer').querySelectorAll('[data-open-url]').forEach((b) => {
        b.addEventListener('click', () => openTgLink(b.dataset.openUrl));
      });

      const joinBtn = $('btnEnterJoinNow');
      if (joinBtn) {
        joinBtn.addEventListener('click', async () => {
          try {
            joinBtn.disabled = true;
            const res = await api(`/giveaways/${gw.id}/join`, {
              method: 'POST',
              body: JSON.stringify({ referred_by: state.pendingReferrer }),
            });
            if (!res.ok && res.code === 'CHANNELS_REQUIRED') {
              const names = res.missing_channels.map((c) => c.title || c.chat_id).join(', ');
              toast(`Please join required channel(s) first: ${names}`, 'error');
            } else {
              toast(`🎉 Entered! You now have ${res.participant.total_entries} entries!`, 'success');
              await loadEnterGiveaway(gw.id);
            }
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            joinBtn.disabled = false;
          }
        });
      }

      const bonusBtn = $('btnClaimBonus');
      if (bonusBtn) {
        bonusBtn.addEventListener('click', async () => {
          try {
            bonusBtn.disabled = true;
            const res = await api(`/giveaways/${gw.id}/verify-bonus`, { method: 'POST' });
            toast(`⚡ Verified! Your total entries: ${res.participant.total_entries}`, 'success');
            await loadEnterGiveaway(gw.id);
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            bonusBtn.disabled = false;
          }
        });
      }

      const jumpBtn = $('btnJumpToRoulette');
      if (jumpBtn) {
        jumpBtn.addEventListener('click', async () => {
          await loadRouletteGiveaway(gw.id);
          switchTab('roulette');
        });
      }

      const copyRefBtn = $('btnCopyRef');
      if (copyRefBtn) {
        copyRefBtn.addEventListener('click', async () => {
          await navigator.clipboard?.writeText(data.referral_link).catch(() => {});
          toast('Referral link copied!', 'success');
        });
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ==================== BOOTSTRAP & STARTAPP ROUTING ====================
  async function refreshBootstrapLists() {
    const boot = await api('/bootstrap');
    state.boot = boot;
    renderConnectedChannelsDropdown();
    renderTemplateSelectors();
    renderManageGiveaways();
    populateGiveawaySelectors();
    return boot;
  }

  function getStartParam() {
    const fromTg = tg?.initDataUnsafe?.start_param || '';
    const fromUrl = new URLSearchParams(window.location.search).get('startapp') || '';
    return (fromTg || fromUrl).trim();
  }

  async function init() {
    startUtcClock();

    // Initialize roulette wheel instance
    state.roulette = new window.WeightedRoulette(
      $('rouletteCanvas'),
      $('pointerTicker'),
      $('confettiCanvas')
    );

    // Wire bottom navigation
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Wire builder inputs -> live preview
    ['gwTitle', 'gwPrize', 'gwDesc', 'gwWinnersCount', 'gwBaseEntries', 'gwRefBonus', 'gwMaxRefEntries', 'gwCustomImageUrl', 'gwBodyTemplate'].forEach((id) => {
      $(id).addEventListener('input', () => {
        if (id === 'gwCustomImageUrl') renderThemePicker();
        updateLivePreview();
      });
    });

    $('gwEndUtcInput').addEventListener('change', () => {
      updateUtcLabel();
      updateLivePreview();
    });

    // Duration presets
    $('durationPresets').querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('durationPresets').querySelectorAll('.preset-btn').forEach((x) => x.classList.remove('active'));
        btn.classList.add('active');
        setEndDurationMinutes(Number(btn.dataset.mins));
      });
    });

    // Placeholder chips click -> insert at cursor
    $('placeholderChips').querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ta = $('gwBodyTemplate');
        const v = chip.dataset.var;
        const start = ta.selectionStart || ta.value.length;
        const end = ta.selectionEnd || ta.value.length;
        ta.value = ta.value.slice(0, start) + v + ta.value.slice(end);
        ta.focus();
        updateLivePreview();
      });
    });

    // Picture upload
    $('picUploadInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        toast('Uploading picture...');
        const fd = new FormData();
        fd.append('image', file);
        const res = await api('/media', { method: 'POST', body: fd });
        state.uploadedMediaId = res.media.id;
        state.uploadedMediaUrl = res.media.url;
        $('gwCustomImageUrl').value = '';
        renderThemePicker();
        updateLivePreview();
        toast('Custom picture uploaded!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    });

    $('btnClearCustomPic').addEventListener('click', () => {
      state.uploadedMediaId = null;
      state.uploadedMediaUrl = null;
      $('gwCustomImageUrl').value = '';
      renderThemePicker();
      updateLivePreview();
      toast('Switched back to built-in picture theme');
    });

    // Verify & connect target channel
    $('btnVerifyTarget').addEventListener('click', async () => {
      const val = $('targetChannelManual').value.trim();
      if (!val) return toast('Enter @channel or -100chatid first', 'error');
      try {
        const res = await api('/channels/verify', {
          method: 'POST',
          body: JSON.stringify({ chat_id: val }),
        });
        await refreshBootstrapLists();
        $('targetChannelSelect').value = res.channel.chat_id;
        $('targetChannelManual').value = '';
        toast(
          res.bot_is_admin
            ? `✅ Verified & connected ${res.channel.title}!`
            : `Connected ${res.channel.title}, but please make @mygwagentbot an Admin!`,
          res.bot_is_admin ? 'success' : 'error'
        );
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Add Required Channel
    $('btnAddReqChannel').addEventListener('click', () => {
      const ch = $('reqChannelInput').value.trim();
      const inv = $('reqInviteInput').value.trim();
      if (!ch) return toast('Enter a channel @username or -100id', 'error');
      state.requiredChannels.push({ chat_id: ch, invite_link: inv });
      $('reqChannelInput').value = '';
      $('reqInviteInput').value = '';
      renderChannelLists();
      updateLivePreview();
    });

    // Add Bonus Channel
    $('btnAddBonusChannel').addEventListener('click', () => {
      const ch = $('bonusChannelInput').value.trim();
      const pts = Math.max(1, Number($('bonusEntriesInput').value || 1));
      const inv = $('bonusInviteInput').value.trim();
      if (!ch) return toast('Enter a bonus channel @username or -100id', 'error');
      state.bonusChannels.push({ chat_id: ch, bonus_entries: pts, invite_link: inv });
      $('bonusChannelInput').value = '';
      $('bonusInviteInput').value = '';
      renderChannelLists();
      updateLivePreview();
    });

    // Template controls
    $('btnResetForm').addEventListener('click', () => {
      resetFormToDefault();
      toast('Form reset to your default template');
    });

    $('btnLoadTemplate').addEventListener('click', () => {
      const id = $('templateSelector').value;
      if (!id) return toast('Select a template first', 'error');
      loadTemplateIntoForm(id);
    });

    $('btnResetDefaultTpl').addEventListener('click', () => {
      $('gwBodyTemplate').value = state.boot?.system_default_template || '';
      updateLivePreview();
      toast('Restored system default template text');
    });

    $('btnSaveMyDefault').addEventListener('click', async () => {
      try {
        const res = await api('/settings', {
          method: 'PUT',
          body: JSON.stringify({
            default_template_body: $('gwBodyTemplate').value,
            default_theme_id: state.selectedThemeId,
          }),
        });
        state.boot.settings = res.settings;
        toast('⭐ Saved as your personal default template!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnSaveNamedTemplate').addEventListener('click', async () => {
      const name = prompt('Enter a name for this template:', $('gwTitle').value.trim() || 'Promo Template');
      if (!name) return;
      try {
        const p = getFormPayload();
        await api('/templates', {
          method: 'POST',
          body: JSON.stringify({ ...p, name }),
        });
        await refreshBootstrapLists();
        toast(`💾 Template "${name}" saved!`, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnSendPreviewDm').addEventListener('click', async () => {
      try {
        const res = await api('/preview', {
          method: 'POST',
          body: JSON.stringify(getFormPayload()),
        });
        toast(res.message, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Create Draft vs Post & Activate
    async function submitGiveaway(activateNow) {
      const payload = getFormPayload();
      if (!payload.title || !payload.prize) {
        return toast('Please fill in Giveaway Title and Prize.', 'error');
      }
      if (activateNow && !payload.target_chat_id) {
        return toast('Please select or enter a Target Channel to post the giveaway.', 'error');
      }
      try {
        $('btnPostActivate').disabled = true;
        $('btnSaveDraft').disabled = true;
        const res = await api('/giveaways', {
          method: 'POST',
          body: JSON.stringify({ ...payload, activate_now: activateNow }),
        });
        await refreshBootstrapLists();
        toast(
          activateNow
            ? `🚀 Giveaway posted & activated via @mygwagentbot!`
            : `📝 Draft saved! Activate anytime from Manage.`,
          'success'
        );
        await loadRouletteGiveaway(res.giveaway.id);
        switchTab('manage');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        $('btnPostActivate').disabled = false;
        $('btnSaveDraft').disabled = false;
      }
    }

    $('btnPostActivate').addEventListener('click', () => submitGiveaway(true));
    $('btnSaveDraft').addEventListener('click', () => submitGiveaway(false));

    // Manage & Enter & Roulette refreshes
    $('btnRefreshManage').addEventListener('click', async () => {
      await refreshBootstrapLists();
      toast('Refreshed giveaways');
    });

    $('btnRefreshEnter').addEventListener('click', async () => {
      await refreshBootstrapLists();
      if ($('enterGiveawaySelect').value) await loadEnterGiveaway($('enterGiveawaySelect').value);
    });

    $('btnRefreshRoulette').addEventListener('click', async () => {
      if ($('rouletteGiveawaySelect').value) await loadRouletteGiveaway($('rouletteGiveawaySelect').value);
    });

    $('rouletteGiveawaySelect').addEventListener('change', (e) => {
      if (e.target.value) loadRouletteGiveaway(e.target.value);
    });

    $('enterGiveawaySelect').addEventListener('change', (e) => {
      if (e.target.value) loadEnterGiveaway(e.target.value);
    });

    // Roulette buttons
    $('btnToggleSound').addEventListener('click', () => {
      state.roulette.soundEnabled = !state.roulette.soundEnabled;
      $('btnToggleSound').textContent = state.roulette.soundEnabled ? '🔊 Sound: ON' : '🔇 Sound: OFF';
    });

    $('btnSpinOfficialOrDemo').addEventListener('click', () => {
      const data = state.currentRouletteGw;
      if (!data) return toast('Select a giveaway first', 'error');
      if (!data.wheel_participants?.length) return toast('No participants on the wheel yet', 'error');
      const logs = data.draw_logs || [];
      if (logs.length > 0) {
        const idx = state.selectedDrawIndex >= 0 ? state.selectedDrawIndex : logs.length - 1;
        spinOfficialDrawLog(logs[idx]);
      } else {
        state.roulette.spinDemo((landed) => {
          if (landed) toast(`Demo spin landed on ${landed.participant.display_name} (not official)`, 'info');
        });
      }
    });

    $('btnOpenParticipantFromWheel').addEventListener('click', async () => {
      const gwId = state.currentRouletteGw?.giveaway?.id;
      if (gwId) await loadEnterGiveaway(gwId);
      switchTab('enter');
    });

    $('btnWheelEndNow').addEventListener('click', () => {
      const gwId = state.currentRouletteGw?.giveaway?.id;
      if (gwId) handleHostGiveawayAction('end', gwId);
    });

    $('btnWheelReroll').addEventListener('click', () => {
      const gwId = state.currentRouletteGw?.giveaway?.id;
      if (gwId) handleHostGiveawayAction('reroll', gwId);
    });

    $('btnWheelExcelDm').addEventListener('click', () => {
      const gwId = state.currentRouletteGw?.giveaway?.id;
      if (gwId) handleHostGiveawayAction('excel-dm', gwId);
    });

    $('btnWheelExcelDl').addEventListener('click', () => {
      const gwId = state.currentRouletteGw?.giveaway?.id;
      if (gwId) handleHostGiveawayAction('excel-dl', gwId);
    });

    // Load initial data from server
    try {
      const boot = await refreshBootstrapLists();
      $('botSubtitle').textContent = `@${boot.bot.username} • t.me/${boot.bot.username}/${boot.bot.mini_app_short_name}`;
      resetFormToDefault();

      // Handle startapp deep links!
      const sp = getStartParam();
      if (sp.startsWith('roulette_')) {
        const gwId = sp.slice('roulette_'.length);
        await loadRouletteGiveaway(gwId, true);
        switchTab('roulette');
      } else if (sp.startsWith('ref_')) {
        // Format: ref_<gw_xxxx>_<referrerUserId>
        const lastUnderscore = sp.lastIndexOf('_');
        const gwId = sp.slice(4, lastUnderscore);
        state.pendingReferrer = sp.slice(lastUnderscore + 1);
        await loadEnterGiveaway(gwId);
        switchTab('enter');
      } else if (sp.startsWith('gw_')) {
        const gwId = sp.slice(3);
        await loadEnterGiveaway(gwId);
        switchTab('enter');
      } else if (sp.startsWith('manage_')) {
        switchTab('manage');
      } else if (boot.active_giveaways?.length > 0) {
        // Preload latest giveaway into roulette & enter tabs for instant access
        loadRouletteGiveaway(boot.active_giveaways[0].id);
        loadEnterGiveaway(boot.active_giveaways[0].id);
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
