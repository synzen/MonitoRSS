import { createHash } from 'crypto';
import type { Pool } from 'pg';
import {
  RequestSource,
  RequestStatus,
  type PartitionedRequestInsert,
  type Request,
} from '../../feed-fetcher/types';
import { getUrlHost } from '../../utils/get-url-host';
import logger from '../../utils/logger';
import { createExecutor, toPgPlaceholders, withTransaction } from './index';

const sha1 = createHash('sha1');

const FLUSH_MAX_ATTEMPTS = 3;
const FLUSH_RETRY_BASE_DELAY_MS = 100;
const POSTGRES_DEADLOCK_SQLSTATE = '40P01';
const RESPONSE_BODY_FIELDS = `
  CASE WHEN res.content_hash COLLATE "C" = ? AND octet_length(res.content) > 0
    THEN NULL ELSE res.content END AS response_body_content,
  res.content_hash AS response_content_hash,
  COALESCE(octet_length(res.content) > 0, false) AS has_response_body`;

function isDeadlockError(err: unknown): boolean {
  const error = err as { code?: string; message?: string };

  return (
    error?.code === POSTGRES_DEADLOCK_SQLSTATE ||
    (error?.message?.includes('deadlock detected') ?? false)
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toStoredBodyHash(hash: string | undefined): string | null {
  return hash?.length === 40 && /^[0-9a-f]{40}$/.test(hash) ? hash : null;
}

export interface StoredRequest extends Request {
  responseBodyOmitted?: true;
}

export interface PartitionedRequestsStore {
  wasRequestedInPastSeconds(
    lookupKey: string,
    timeframeSeconds: number,
  ): Promise<boolean>;
  flushInserts(
    inserts: PartitionedRequestInsert[],
  ): Promise<ReadonlyMap<string, string>>;
  getLatestNextRetryDate(lookupKey: string, since?: Date): Promise<Date | null>;
  getLatestRequestWithOkStatus(
    lookupKey: string,
    opts: {
      fields?: Array<'response_headers'>;
    },
  ): Promise<null | {
    createdAt: Date;
    responseHeaders?: Record<string, string>;
    requestInitiatedAt: Date | null;
  }>;
  getLatestAttempt(lookupKey: string): Promise<null | {
    createdAt: Date;
    statusCode: number | null;
    responseHeaders?: Record<string, string>;
  }>;
  getEarliestRequestCreatedAt(lookupKey: string): Promise<Date | null>;
  getLatestStatusAfterTime(
    lookupKey: string,
    time: Date,
  ): Promise<{ status: RequestStatus } | null>;
  getRequests(params: {
    skip: number;
    limit: number;
    url: string;
    lookupKey?: string;
    afterDate?: string;
    beforeDate?: string;
  }): Promise<
    Array<{
      id: string;
      createdAt: Date;
      finishedAt: Date;
      nextRetryDate: Date | null;
      url: string;
      status: RequestStatus;
      fetchOptions: Record<string, string> | null;
      response: {
        statusCode: number;
        headers: Record<string, string> | null;
      } | null;
    }>
  >;
  getLatestRequestWithResponseBody(
    lookupKey: string,
    hashToCompare?: string,
  ): Promise<StoredRequest | null>;
  getLatestRequestNon304(
    lookupKey: string,
    hashToCompare?: string,
  ): Promise<StoredRequest | null>;
  getLatestRequestAnyStatus(
    lookupKey: string,
    hashToCompare?: string,
  ): Promise<StoredRequest | null>;
}

export function createPartitionedRequestsStore(
  pool: Pool,
): PartitionedRequestsStore {
  const exec = createExecutor(pool);

  const query = async (sql: string, params?: unknown[]) =>
    exec(toPgPlaceholders(sql), params);

  return {
    async wasRequestedInPastSeconds(lookupKey, timeframeSeconds) {
      const rows = await query(
        // make_interval is the parameter-safe form of "NOW() - INTERVAL n SECOND"
        `SELECT 1 FROM request_partitioned
       WHERE lookup_key = ?
       AND created_at >= NOW() - make_interval(secs => ?::int)
       LIMIT 1`,
        [lookupKey, timeframeSeconds.toString()],
      );

      return rows.length > 0;
    },

    async flushInserts(inserts) {
      if (inserts.length === 0) {
        return new Map<string, string>();
      }

      const stringifyJson = (json?: object | null) =>
        json ? JSON.stringify(json) : null;

      // Deterministic ordering so concurrent flushes acquire locks (primarily
      // response_bodies rows shared by duplicate URLs across batches) in the
      // same sequence — otherwise overlapping batches can deadlock.
      const orderedInserts = [...inserts].sort((a, b) => {
        const urlCompare = a.url < b.url ? -1 : a.url > b.url ? 1 : 0;

        return urlCompare !== 0
          ? urlCompare
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0;
      });

      const flushInsertBatch = async (batch: PartitionedRequestInsert[]) => {
        return withTransaction(pool, async (txExec) => {
          const contentHashesByRequestId = new Map<string, string>();
          const query = async (sql: string, params?: unknown[]) =>
            txExec(toPgPlaceholders(sql), params);

          if (batch.some((i) => i.response?.s3ObjectKey)) {
            logger.info('DEBUG: Flushing pending inserts', {
              pendingInserts: batch.map((i) => ({
                id: i.id,
                lookupKey: i.lookupKey,
                url: i.url,
              })),
            });
          }

          for (const responseInsert of batch) {
            const urlHash = sha1
              .copy()
              .update(responseInsert.url)
              .digest('hex');
            let hostHash: string | null = null;

            try {
              const host = getUrlHost(responseInsert.url);
              hostHash = sha1.copy().update(host).digest('hex');
            } catch (err) {
              logger.error('Failed to get host from url', {
                url: responseInsert.url,
                err: (err as Error).stack,
              });
            }

            if (responseInsert.response?.body) {
              const contentHash = sha1
                .copy()
                .update(responseInsert.response.body.contents)
                .digest('hex');

              contentHashesByRequestId.set(responseInsert.id, contentHash);

              // does this content already exist in the db?
              const results = await query(
                `SELECT 1 FROM response_bodies WHERE hash_key = ? AND content_hash = ?`,
                [responseInsert.response.body.hashKey, contentHash],
              );

              if (results.length === 0) {
                await query(
                  `INSERT INTO response_bodies (content, content_hash, hash_key) VALUES (?, ?, ?)
                  ON CONFLICT (hash_key) DO UPDATE SET content = ?, content_hash = ?
                `,
                  [
                    responseInsert.response.body.contents,
                    contentHash,
                    responseInsert.response.body.hashKey,
                    responseInsert.response.body.contents,
                    contentHash,
                  ],
                );
              }
            }

            await query(
              `INSERT INTO request_partitioned (
                id,
                status,
                source,
                fetch_options,
                url,
                url_hash,
                host_hash,
                lookup_key,
                created_at,
                next_retry_date,
                error_message,
                response_status_code,
                response_text_hash,
                response_body_hash_key,
                response_s3object_key,
                response_redis_cache_key,
                response_headers,
                request_initiated_at
              ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
              )`,
              [
                responseInsert.id,
                responseInsert.status,
                responseInsert.source ?? null,
                stringifyJson(responseInsert.fetchOptions),
                responseInsert.url,
                urlHash,
                hostHash,
                responseInsert.lookupKey ?? null,
                responseInsert.createdAt,
                responseInsert.nextRetryDate ?? null,
                responseInsert.errorMessage ?? null,
                responseInsert.response?.statusCode ?? null,
                null,
                responseInsert.response?.body?.hashKey ?? null,
                responseInsert.response?.s3ObjectKey ?? null,
                responseInsert.response?.redisCacheKey ?? null,
                stringifyJson(responseInsert.response?.headers),
                responseInsert.requestInitiatedAt,
              ],
            );
          }

          return contentHashesByRequestId;
        });
      };

      for (let attempt = 1; ; ++attempt) {
        try {
          return await flushInsertBatch(orderedInserts);
        } catch (err) {
          if (!isDeadlockError(err) || attempt >= FLUSH_MAX_ATTEMPTS) {
            throw err;
          }

          logger.warn(
            'Deadlock detected while flushing request inserts, retrying',
            {
              attempt,
              insertCount: orderedInserts.length,
            },
          );
          await sleep(FLUSH_RETRY_BASE_DELAY_MS * attempt);
        }
      }
    },

    async getLatestNextRetryDate(lookupKey, since) {
      const rows = await query(
        `SELECT next_retry_date FROM request_partitioned
       WHERE lookup_key = ?
       AND next_retry_date IS NOT NULL
       ${since ? 'AND created_at >= ?' : ''}
       ORDER BY created_at DESC
       LIMIT 1`,
        since ? [lookupKey, since.toISOString()] : [lookupKey],
      );

      const result = rows[0];

      if (!result) {
        return null;
      }

      return new Date(result.next_retry_date) || null;
    },

    async getLatestRequestWithOkStatus(lookupKey, opts) {
      const rows = await query(
        `SELECT request_initiated_at, created_at ${
          opts?.fields?.includes('response_headers') ? ', response_headers' : ''
        } FROM request_partitioned
       WHERE lookup_key = ?
       AND status = 'OK'
       ORDER BY created_at DESC
       LIMIT 1`,
        [lookupKey],
      );

      const result = rows[0];

      if (!result) {
        return null;
      }

      return {
        createdAt: new Date(result.created_at),
        responseHeaders: result.response_headers,
        requestInitiatedAt: result.request_initiated_at
          ? new Date(result.request_initiated_at)
          : null,
      };
    },

    async getLatestAttempt(lookupKey) {
      const rows = await query(
        `SELECT created_at, response_status_code, response_headers FROM request_partitioned
       WHERE lookup_key = ?
       ORDER BY created_at DESC
       LIMIT 1`,
        [lookupKey],
      );

      const result = rows[0] as
        | {
            created_at: Date;
            response_status_code: number | null;
            response_headers: Record<string, string> | null;
          }
        | undefined;

      if (!result) {
        return null;
      }

      return {
        createdAt: new Date(result.created_at),
        statusCode: result.response_status_code,
        responseHeaders: result.response_headers ?? undefined,
      };
    },

    async getEarliestRequestCreatedAt(lookupKey) {
      const rows = await query(
        `SELECT MIN(created_at) AS earliest FROM request_partitioned
       WHERE lookup_key = ?`,
        [lookupKey],
      );

      const value = rows[0]?.earliest as string | Date | undefined;

      return value ? new Date(value) : null;
    },

    async getLatestStatusAfterTime(lookupKey, time) {
      const rows = await query(
        `SELECT status FROM request_partitioned
       WHERE lookup_key = ?
       AND created_at > ?
       AND source = ?
       ORDER BY created_at DESC
       LIMIT 1`,
        [lookupKey, time.toISOString(), RequestSource.Schedule],
      );

      const result = rows[0];

      if (!result) {
        return null;
      }

      return { status: result.status as RequestStatus };
    },

    async getRequests({ limit, skip, url, lookupKey, afterDate, beforeDate }) {
      const rows = (await query(
        `SELECT id, url, created_at, next_retry_date, status, response_status_code,` +
          ` fetch_options, response_headers, request_initiated_at FROM request_partitioned
       WHERE lookup_key = ?
       ${afterDate ? 'AND created_at >= ?' : ''}
       ${beforeDate ? 'AND created_at <= ?' : ''}
       ORDER BY created_at DESC
       LIMIT ?
       OFFSET ?`,
        [
          lookupKey || url,
          ...(afterDate ? [afterDate] : []),
          ...(beforeDate ? [beforeDate] : []),
          limit,
          skip,
        ],
      )) as unknown as RequestRow[];

      return rows.map((result) => ({
        id: result.id,
        createdAt: new Date(result.request_initiated_at || result.created_at),
        finishedAt: new Date(result.created_at),
        nextRetryDate: result.next_retry_date,
        url: result.url,
        status: result.status,
        fetchOptions: result.fetch_options,
        response: result.response_status_code
          ? {
              statusCode: result.response_status_code,
              headers: result.response_headers,
            }
          : null,
      }));
    },

    async getLatestRequestWithResponseBody(lookupKey, hashToCompare) {
      // The lookup walks the partition's btree newest-first and heap-checks
      // every row until it finds one with a stored body. For feeds with a
      // long run of 304/no-body requests that walk grows unbounded and
      // dominates database I/O. Bounding by created_at caps each walk (and
      // prunes old partitions); the bound widens until a match is found, so
      // the result is identical to the unbounded query.
      const bounds = ['7 days', '30 days', '90 days'];

      for (const bound of bounds) {
        const rows = (await query(
          `SELECT req.*, ${RESPONSE_BODY_FIELDS}
         FROM request_partitioned req
         LEFT JOIN response_bodies res
         ON req.response_body_hash_key = res.hash_key
         WHERE req.lookup_key = ?
         AND req.response_status_code != 304
         AND response_body_hash_key IS NOT NULL
         AND created_at >= now() - ?::interval
         ORDER BY created_at DESC
         LIMIT 1`,
          [toStoredBodyHash(hashToCompare), lookupKey, bound],
        )) as unknown as JoinedRequestRow[];

        const result = rows[0];

        if (!result) {
          continue;
        }

        if (!result.has_response_body) {
          /**
           * Handle cases where response bodies were temporarily stored in S3 and Redis instead
           */
          return null;
        }

        return mapPartitionedRequestToModel(result);
      }

      return null;
    },

    async getLatestRequestNon304(lookupKey, hashToCompare) {
      const rows = (await query(
        `SELECT req.*, ${RESPONSE_BODY_FIELDS}
       FROM request_partitioned req
       LEFT JOIN response_bodies res
       ON req.response_body_hash_key = res.hash_key
       WHERE req.lookup_key = ?
       AND (req.response_status_code != 304 OR req.response_status_code IS NULL)
       ORDER BY created_at DESC
       LIMIT 1`,
        [toStoredBodyHash(hashToCompare), lookupKey],
      )) as unknown as JoinedRequestRow[];

      const result = rows[0];

      if (!result) {
        return null;
      }

      return mapPartitionedRequestToModel(result);
    },

    async getLatestRequestAnyStatus(lookupKey, hashToCompare) {
      const rows = (await query(
        `SELECT req.*, ${RESPONSE_BODY_FIELDS}
       FROM request_partitioned req
       LEFT JOIN response_bodies res
       ON req.response_body_hash_key = res.hash_key
       WHERE req.lookup_key = ?
       ORDER BY created_at DESC
       LIMIT 1`,
        [toStoredBodyHash(hashToCompare), lookupKey],
      )) as unknown as JoinedRequestRow[];

      const result = rows[0];

      if (!result) {
        return null;
      }

      return mapPartitionedRequestToModel(result);
    },
  };
}

interface RequestRow {
  // TEXT column; pg returns it as a string.
  id: string;
  url: string;
  created_at: Date;
  next_retry_date: Date | null;
  status: RequestStatus;
  response_status_code: number | null;
  fetch_options: Record<string, string> | null;
  response_headers: Record<string, string> | null;
  request_initiated_at: Date | null;
}

// The row shape of the getLatestRequest* queries, which join the response
// bodies table onto every request_partitioned column.
interface JoinedRequestRow extends RequestRow {
  source: string | null;
  error_message: string | null;
  lookup_key: string | null;
  response_s3object_key: string | null;
  response_redis_cache_key: string | null;
  response_body_hash_key: string | null;
  response_body_content: string | null;
  response_content_hash: string | null;
  has_response_body: boolean;
}

function mapPartitionedRequestToModel(result: JoinedRequestRow): StoredRequest {
  const request: Request = {
    id: result.id,
    status: result.status,
    source: result.source,
    // Rows predating the request_initiated_at column map to the epoch, as
    // the pre-migration store service did.
    createdAt: new Date(result.request_initiated_at ?? 0),
    lookupKey: result.lookup_key,
    nextRetryDate: result.next_retry_date,
    url: result.url,
    fetchOptions: result.fetch_options,
    errorMessage: result.error_message,
    response: result.response_status_code
      ? {
          id: result.id,
          statusCode: result.response_status_code,
          textHash: result.response_content_hash,
          hasCompressedText: true,
          isCloudflare: false,
          s3ObjectKey: result.response_s3object_key,
          redisCacheKey: result.response_redis_cache_key,
          headers: result.response_headers,
          createdAt: new Date(result.created_at),
          content: result.response_body_content,
          responseHashKey: result.response_body_hash_key,
        }
      : null,
  };

  return result.has_response_body && result.response_body_content === null
    ? { ...request, responseBodyOmitted: true }
    : request;
}

export default createPartitionedRequestsStore;
