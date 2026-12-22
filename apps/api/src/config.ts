import dotenv from 'dotenv';
import path from 'path';

// Laedt .env aus dem Monorepo Root oder lokalem Verzeichnis
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5000', 10),
  databaseUrl: process.env.DATABASE_URL || '',
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    name: process.env.DB_NAME || 'printhive_db',
    user: process.env.DB_USER || 'printhive_user',
    password: process.env.DB_PASSWORD || 'printhive_dev_password',
  },
  // Benutzer und Sitzungen liegen vorerst in einer SQLite-Datei (bis PostgreSQL angebunden ist)
  sqliteFile: process.env.SQLITE_FILE || path.resolve(__dirname, '../data/printhive.db'),
  s3: {
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    region: process.env.S3_REGION || 'eu-central-1',
    accessKey: process.env.S3_ACCESS_KEY || 'minio_admin',
    secretKey: process.env.S3_SECRET_KEY || 'minio_dev_password',
    bucketModels: process.env.S3_BUCKET_MODELS || 'printhive-raw-models',
  },
  jwtSecret: process.env.JWT_SECRET || 'dev_secret_printhive',
  // Mailversand für Bestätigungscodes. Ohne SMTP_HOST wird der Code nur in der Konsole ausgegeben (nur Entwicklung).
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || 'PrintHive <no-reply@printhive.at>',
  },
  // Betreiberkonto, das beim ersten Start angelegt wird
  operator: {
    name: process.env.OPERATOR_NAME || 'PrintHive Betreiber',
    email: process.env.OPERATOR_EMAIL || 'betreiber@printhive.at',
    password: process.env.OPERATOR_PASSWORD || 'betreiber',
  },
  auth: {
    sessionDays: 30,          // so lange bleibt man eingeloggt
    codeMinutes: 15,          // so lange gilt ein Bestätigungscode
    codeMaxAttempts: 5,       // Fehlversuche pro Code
    resendCooldownSeconds: 60,
    unverifiedHours: 24,      // unbestätigte Registrierungen werden danach gelöscht
  },
};
