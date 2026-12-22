import { createReadStream, promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type BucketLocationConstraint,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { S3Config } from '../../config';
import type { FileStorage } from '.';
import { validateKey } from './key';
import { DOWNLOAD_CONTENT_TYPE, contentDisposition } from './links';

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) return undefined;
  return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
}

function createClient(config: S3Config, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    // Zusatz-Pruefsummen kennt nicht jeder S3-Server
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export function createS3Storage(config: S3Config): FileStorage {
  const client = createClient(config, config.endpoint);
  // Signierte Links gelten nur fuer den Host, den der Browser aufruft
  const publicClient = createClient(config, config.publicEndpoint);
  const Bucket = config.bucket;

  async function exists(key: string): Promise<boolean> {
    try {
      await client.send(new HeadObjectCommand({ Bucket, Key: key }));
      return true;
    } catch (error) {
      if (statusOf(error) === 404) return false;
      throw error;
    }
  }

  async function put(
    key: string,
    sourcePath: string,
    size: number,
    ifNoneMatch?: string
  ): Promise<void> {
    const body = createReadStream(sourcePath);
    try {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body: body,
          ContentLength: size,
          ContentType: DOWNLOAD_CONTENT_TYPE,
          IfNoneMatch: ifNoneMatch,
        })
      );
    } finally {
      body.destroy();
    }
  }

  return {
    async init() {
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
        return;
      } catch (error) {
        if (statusOf(error) !== 404) {
          throw new Error('S3-Speicher ist nicht erreichbar oder verweigert den Zugriff.', {
            cause: error,
          });
        }
      }
      try {
        await client.send(
          new CreateBucketCommand({
            Bucket,
            CreateBucketConfiguration:
              config.region === 'us-east-1'
                ? undefined
                : { LocationConstraint: config.region as BucketLocationConstraint },
          })
        );
      } catch (error) {
        // Eine zweite Instanz war schneller
        if (!(error instanceof Error && error.name === 'BucketAlreadyOwnedByYou')) throw error;
      }
    },

    async save(key, sourcePath) {
      validateKey(key);
      const { size } = await fs.stat(sourcePath);
      // HeadObject faengt Server ab, die If-None-Match stillschweigend ignorieren
      if (await exists(key)) {
        throw new Error('Datei existiert bereits.');
      }
      try {
        await put(key, sourcePath, size, '*');
      } catch (error) {
        if (statusOf(error) !== 501) throw error;
        await put(key, sourcePath, size);
      }
      await fs.unlink(sourcePath);
    },

    async openRead(key) {
      validateKey(key);
      const { Body } = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      if (!(Body instanceof Readable)) {
        throw new Error('Datei konnte nicht gelesen werden.');
      }
      return Body;
    },

    async remove(key) {
      validateKey(key);
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },

    async createDownloadUrl(key, fileName, expiresInSeconds) {
      validateKey(key);
      return getSignedUrl(
        publicClient,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ResponseContentDisposition: contentDisposition(fileName),
          ResponseContentType: DOWNLOAD_CONTENT_TYPE,
        }),
        { expiresIn: expiresInSeconds }
      );
    },
  };
}
