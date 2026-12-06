"use strict";
const { run, get, all } = require("../db");

function push(userId, title, body, type = "info") {
  const r = run(
    `INSERT INTO notifications (user_id, title, body, type, read, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`,
    userId,
    String(title),
    String(body),
    String(type),
    Date.now()
  );
  return r.lastId;
}

function list(userId, limit = 40) {
  return all(
    `SELECT id, title, body, type, read, created_at AS createdAt
       FROM notifications WHERE user_id = ?
      ORDER BY created_at DESC, id DESC LIMIT ?`,
    userId,
    limit
  );
}

function markRead(userId, id) {
  run("UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?", id, userId);
}

function markAllRead(userId) {
  run("UPDATE notifications SET read = 1 WHERE user_id = ?", userId);
}

function unreadCount(userId) {
  const row = get("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0", userId);
  return Number(row.c);
}

module.exports = { push, list, markRead, markAllRead, unreadCount };
