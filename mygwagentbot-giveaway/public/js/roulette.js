(function () {
  const PALETTE = [
    '#0ea5e9', '#6366f1', '#ec4899', '#f59e0b',
    '#10b981', '#8b5cf6', '#ef4444', '#14b8a6',
    '#f97316', '#06b6d4', '#a855f7', '#eab308',
    '#3b82f6', '#22c55e', '#f43f5e', '#0284c7',
  ];

  class WeightedRoulette {
    constructor(canvas, tickerEl, confettiCanvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.tickerEl = tickerEl;
      this.confettiCanvas = confettiCanvas;
      this.participants = [];
      this.slices = [];
      this.totalEntries = 0;
      this.rotation = 0; // radians
      this.spinning = false;
      this.soundEnabled = true;
      this.audioCtx = null;
      this.lastSliceIndex = -1;
      this.ledPhase = 0;
      this.animFrame = null;

      this.resize();
      window.addEventListener('resize', () => this.resize());
      this.draw();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const size = Math.max(260, Math.floor(rect.width || 340));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      this.canvas.width = size * dpr;
      this.canvas.height = size * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.size = size;
      this.draw();
    }

    setParticipants(participants) {
      this.participants = Array.isArray(participants) ? participants : [];
      this.totalEntries = this.participants.reduce(
        (sum, p) => sum + Math.max(1, Number(p.total_entries || 1)),
        0
      );

      let cursor = 0;
      this.slices = this.participants.map((p, idx) => {
        const weight = Math.max(1, Number(p.total_entries || 1));
        const startRatio = this.totalEntries > 0 ? cursor / this.totalEntries : 0;
        const endRatio = this.totalEntries > 0 ? (cursor + weight) / this.totalEntries : 1;
        const slice = {
          index: idx,
          participant: p,
          weight,
          ticketStart: cursor,
          ticketEnd: cursor + weight,
          startAngle: startRatio * Math.PI * 2,
          endAngle: endRatio * Math.PI * 2,
          color: PALETTE[idx % PALETTE.length],
        };
        cursor += weight;
        return slice;
      });
      this.draw();
      this.updatePointerTicker();
    }

    getSliceColor(idx) {
      return PALETTE[idx % PALETTE.length];
    }

    getSliceUnderPointer(rot = this.rotation) {
      if (this.slices.length === 0) return null;
      // Pointer sits at 12 o'clock (-PI/2 = 1.5*PI in canvas coordinates)
      const pointerAngle = (1.5 * Math.PI - (rot % (Math.PI * 2)) + Math.PI * 4) % (Math.PI * 2);
      for (const s of this.slices) {
        if (pointerAngle >= s.startAngle && pointerAngle < s.endAngle) {
          return s;
        }
      }
      return this.slices[this.slices.length - 1];
    }

    updatePointerTicker() {
      if (!this.tickerEl) return;
      if (this.slices.length === 0) {
        this.tickerEl.textContent = 'Waiting for participants...';
        return;
      }
      const s = this.getSliceUnderPointer();
      if (s) {
        const pct = ((s.weight / Math.max(1, this.totalEntries)) * 100).toFixed(1);
        this.tickerEl.textContent = `🎯 ${s.participant.display_name} (${s.weight}x • ${pct}%)`;
      }
    }

    playTick() {
      if (window.Telegram?.WebApp?.HapticFeedback) {
        try {
          window.Telegram.WebApp.HapticFeedback.impactOccurred('light');
        } catch {}
      }
      if (!this.soundEnabled) return;
      try {
        if (!this.audioCtx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) this.audioCtx = new AC();
        }
        if (!this.audioCtx) return;
        if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(880, this.audioCtx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(220, this.audioCtx.currentTime + 0.032);
        gain.gain.setValueAtTime(0.08, this.audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.035);
        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        osc.start();
        osc.stop(this.audioCtx.currentTime + 0.036);
      } catch {}
    }

    playWinFanfare() {
      if (window.Telegram?.WebApp?.HapticFeedback) {
        try {
          window.Telegram.WebApp.HapticFeedback.notificationOccurred('success');
        } catch {}
      }
      if (!this.soundEnabled || !this.audioCtx) return;
      try {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((freq, i) => {
          const osc = this.audioCtx.createOscillator();
          const gain = this.audioCtx.createGain();
          const t0 = this.audioCtx.currentTime + i * 0.09;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t0);
          gain.gain.setValueAtTime(0.09, t0);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);
          osc.connect(gain);
          gain.connect(this.audioCtx.destination);
          osc.start(t0);
          osc.stop(t0 + 0.36);
        });
      } catch {}
    }

    draw() {
      const ctx = this.ctx;
      const size = this.size || 340;
      const cx = size / 2;
      const cy = size / 2;
      const outerR = size * 0.46;
      const wheelR = size * 0.42;

      ctx.clearRect(0, 0, size, size);

      // Outer metallic bezel
      const bezelGrad = ctx.createRadialGradient(cx, cy, wheelR, cx, cy, outerR);
      bezelGrad.addColorStop(0, '#1e293b');
      bezelGrad.addColorStop(0.6, '#334155');
      bezelGrad.addColorStop(1, '#0f172a');
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fillStyle = bezelGrad;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.stroke();

      // Perimeter LED bulbs
      const ledCount = 24;
      const ledR = (outerR + wheelR) / 2;
      for (let i = 0; i < ledCount; i++) {
        const a = (i / ledCount) * Math.PI * 2;
        const lx = cx + Math.cos(a) * ledR;
        const ly = cy + Math.sin(a) * ledR;
        const lit = (i + Math.floor(this.ledPhase)) % 2 === 0;
        ctx.beginPath();
        ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = lit ? '#fde047' : 'rgba(148, 163, 184, 0.3)';
        ctx.fill();
      }

      // Draw weighted wheel slices
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.rotation);

      if (this.slices.length === 0) {
        ctx.beginPath();
        ctx.arc(0, 0, wheelR, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 14px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No Participants Yet', 0, 0);
      } else {
        for (const s of this.slices) {
          const arcSpan = s.endAngle - s.startAngle;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, wheelR, s.startAngle, s.endAngle);
          ctx.closePath();
          ctx.fillStyle = s.color;
          ctx.fill();
          ctx.lineWidth = this.slices.length > 40 ? 0.8 : 1.6;
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.stroke();

          // Draw participant name & entry badge if slice is wide enough to stay readable
          if (arcSpan >= 0.085) {
            const mid = (s.startAngle + s.endAngle) / 2;
            ctx.save();
            ctx.rotate(mid);
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            const fontSize = Math.max(9, Math.min(13, Math.floor(arcSpan * 42)));
            ctx.font = `700 ${fontSize}px -apple-system, Inter, sans-serif`;
            const rawLabel = s.participant.display_name;
            const maxChars = arcSpan > 0.35 ? 16 : 11;
            const shortName = rawLabel.length > maxChars ? rawLabel.slice(0, maxChars - 1) + '…' : rawLabel;
            const label = arcSpan > 0.22 ? `${shortName} (${s.weight})` : shortName;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
            ctx.fillText(label, wheelR - 11, 1);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(label, wheelR - 12, 0);
            ctx.restore();
          }
        }
      }
      ctx.restore();

      // Center Hub
      const hubR = size * 0.095;
      const hubGrad = ctx.createRadialGradient(cx - 4, cy - 4, 2, cx, cy, hubR);
      hubGrad.addColorStop(0, '#38bdf8');
      hubGrad.addColorStop(1, '#1e1b4b');
      ctx.beginPath();
      ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
      ctx.fillStyle = hubGrad;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#f8fafc';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SPIN', cx, cy);

      // Top Golden Pointer Needle (12 o'clock)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, cy - wheelR + 14);
      ctx.lineTo(cx - 14, cy - outerR - 4);
      ctx.lineTo(cx + 14, cy - outerR - 4);
      ctx.closePath();
      ctx.fillStyle = '#facc15';
      ctx.shadowColor = 'rgba(250, 204, 21, 0.7)';
      ctx.shadowBlur = 10;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#78350f';
      ctx.stroke();
      ctx.restore();
    }

    // Spin precisely to a server-determined winning ticket (or random demo ticket)
    spinToTicket(winningTicket, onComplete) {
      if (this.spinning || this.slices.length === 0 || this.totalEntries <= 0) return;
      this.spinning = true;

      const safeTicket = Math.max(0, Math.min(this.totalEntries - 1, Number(winningTicket)));
      const targetSliceAngle = ((safeTicket + 0.5) / this.totalEntries) * Math.PI * 2;
      // We need (finalRotation + targetSliceAngle) === 1.5*PI (mod 2*PI)
      const desiredMod = (1.5 * Math.PI - targetSliceAngle + Math.PI * 4) % (Math.PI * 2);
      const currentMod = ((this.rotation % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const deltaMod = (desiredMod - currentMod + Math.PI * 2) % (Math.PI * 2);

      const fullSpins = 8 + Math.floor(Math.random() * 3);
      const startRot = this.rotation;
      const totalDelta = fullSpins * Math.PI * 2 + deltaMod;
      const durationMs = 6200;
      const startTime = performance.now();

      const step = (now) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        // Smooth quintic ease-out for thrilling casino roulette deceleration
        const eased = 1 - Math.pow(1 - t, 5);
        this.rotation = startRot + totalDelta * eased;
        this.ledPhase = elapsed / 110;

        const currentSlice = this.getSliceUnderPointer();
        if (currentSlice && currentSlice.index !== this.lastSliceIndex) {
          this.lastSliceIndex = currentSlice.index;
          this.playTick();
          this.updatePointerTicker();
        }

        this.draw();

        if (t < 1) {
          this.animFrame = requestAnimationFrame(step);
        } else {
          this.spinning = false;
          this.rotation = startRot + totalDelta;
          this.draw();
          this.updatePointerTicker();
          this.playWinFanfare();
          this.fireConfetti();
          const landed = this.getSliceUnderPointer();
          if (typeof onComplete === 'function') onComplete(landed);
        }
      };

      this.animFrame = requestAnimationFrame(step);
    }

    spinDemo(onComplete) {
      if (this.totalEntries <= 0) return;
      const randomTicket = Math.floor(Math.random() * this.totalEntries);
      this.spinToTicket(randomTicket, onComplete);
    }

    fireConfetti() {
      const c = this.confettiCanvas;
      if (!c) return;
      c.width = window.innerWidth;
      c.height = window.innerHeight;
      const ctx = c.getContext('2d');
      const pieces = Array.from({ length: 110 }, () => ({
        x: Math.random() * c.width,
        y: -20 - Math.random() * 120,
        vx: (Math.random() - 0.5) * 6,
        vy: 3 + Math.random() * 5.5,
        size: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.25,
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      }));

      let frames = 0;
      const tick = () => {
        frames++;
        ctx.clearRect(0, 0, c.width, c.height);
        for (const p of pieces) {
          p.x += p.vx;
          p.y += p.vy;
          p.vy += 0.08;
          p.rot += p.vrot;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
          ctx.restore();
        }
        if (frames < 140) {
          requestAnimationFrame(tick);
        } else {
          ctx.clearRect(0, 0, c.width, c.height);
        }
      };
      requestAnimationFrame(tick);
    }
  }

  window.WeightedRoulette = WeightedRoulette;
})();
