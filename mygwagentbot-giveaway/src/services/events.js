const rooms = new Map(); // giveawayId -> Set<res>

function subscribe(giveawayId, res) {
  if (!rooms.has(giveawayId)) {
    rooms.set(giveawayId, new Set());
  }
  rooms.get(giveawayId).add(res);

  res.on('close', () => {
    const set = rooms.get(giveawayId);
    if (set) {
      set.delete(res);
      if (set.size === 0) rooms.delete(giveawayId);
    }
  });
}

function broadcast(giveawayId, eventName, payload) {
  const set = rooms.get(giveawayId);
  if (!set || set.size === 0) return;
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) {
    try {
      res.write(frame);
    } catch {
      set.delete(res);
    }
  }
}

module.exports = {
  subscribe,
  broadcast,
};
