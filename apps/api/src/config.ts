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
  s3: {
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    region: process.env.S3_REGION || 'eu-central-1',
    accessKey: process.env.S3_ACCESS_KEY || 'minio_admin',
    secretKey: process.env.S3_SECRET_KEY || 'minio_dev_password',
    bucketModels: process.env.S3_BUCKET_MODELS || 'printhive-raw-models',
  },
  jwtSecret: process.env.JWT_SECRET || 'dev_secret_printhive',
};
