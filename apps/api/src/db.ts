import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config';

/**
 * Datenbank für Benutzer, Bestätigungscodes und Sitzungen.
 * Übergangslösung: SQLite-Datei (in Node.js eingebaut, kein Docker nötig).
 * Die Tabellen sind so angelegt, dass sie 1:1 nach PostgreSQL übernommen werden können.
 */
fs.mkdirSync(path.dirname(config.sqliteFile), { recursive: true });

export const db = new DatabaseSync(config.sqliteFile);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash  TEXT NOT NULL,
    role           TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'customer')),
    email_verified INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL
  );

  -- Ein offener Code pro Benutzer und Zweck (Registrierung oder neue E-Mail-Adresse)
  CREATE TABLE IF NOT EXISTS email_codes (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose    TEXT NOT NULL CHECK (purpose IN ('register', 'change_email')),
    email      TEXT NOT NULL,
    code_hash  TEXT NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    sent_at    TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    PRIMARY KEY (user_id, purpose)
  );

  -- Gespeichert wird nur der Hash des Tokens, nie der Token selbst
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
`);

export type UserRow = {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: 'admin' | 'operator' | 'customer';
  email_verified: number;
  created_at: string;
};

export type EmailCodeRow = {
  user_id: string;
  purpose: 'register' | 'change_email';
  email: string;
  code_hash: string;
  attempts: number;
  sent_at: string;
  expires_at: string;
};
