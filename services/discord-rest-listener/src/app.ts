import 'reflect-metadata'
import 'source-map-support/register'
import log, { logTelemetry } from './utils/log'
import setup from './utils/setup'
import { MikroORM } from '@mikro-orm/mongodb'
import { GLOBAL_BLOCK_TYPE, RequestTimeoutError, RESTConsumer, RESTProducer } from '@synzen/discord-rest'
import defaultConfig from './utils/config'
import DeliveryRecord from './entities/DeliveryRecord'
import GeneralStat from './entities/GeneralStat'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import { disableFeed } from './send-failure-notification'
import { BAD_FORMAT } from './constants/feedDisableReasons'
import { AmqpChannel } from './constants/amqpChannels'
import type { ConfigType } from './schemas/ConfigSchema'
import {
  DEFAULT_RABBITMQ_DISCONNECT_GRACE_MS,
  initializeWithRabbitMqRetry,
  isRabbitMqConsumerConnectionError,
  watchRabbitMqConnection,
  watchRabbitMqDisconnectRecovery,
} from './utils/rabbitmq-health'

dayjs.extend(utc)

interface ArticleMeta {
  articleID: string
  feedURL: string
  channel?: string
  webhookId?: string;
  feedId: string
  guildId: string
}

interface JobMeta {
  id: string
  duration: number
  feedId: string
}

const recordArticleSuccess = async (orm: MikroORM, jobMeta: JobMeta, articleMeta: ArticleMeta) => {
  try {
    const record = new DeliveryRecord({
      ...articleMeta,
      deliveryId: jobMeta.id,
      executionTimeSeconds: jobMeta.duration,
      feedId: jobMeta.feedId
    }, true)
    await orm.em.insert(record)
    await GeneralStat.increaseNumericStat(orm, GeneralStat.keys.ARTICLES_SENT)
  } catch (err) {
    const errMessage = `Failed to record article success (${(err as Error).message})`
    log.error(errMessage)
    logTelemetry('error', errMessage, {
      stack: (err as Error).stack
    })
  }
}

const recordArticleFailure = async (orm: MikroORM, jobMeta: JobMeta, articleMeta: ArticleMeta, errorMessage: string) => {
  try {
    const record = new DeliveryRecord({
      ...articleMeta,
      deliveryId: jobMeta.id,
      executionTimeSeconds: jobMeta.duration,
      feedId: jobMeta.feedId
    }, false)
    record.comment = errorMessage
    await orm.em.insert(record)
  } catch (err) {
    const errMessage = `Failed to record article failure (${(err as Error).message})`
    log.error(errMessage)
    logTelemetry('error', errMessage, {
      stack: (err as Error).stack
    })
  }
}

export interface ConsumerAppDeps {
  exit: (code?: number) => void
  config: ConfigType
}

export interface ConsumerAppHandle {
  orm: MikroORM
  consumer: RESTConsumer
  producer: RESTProducer
  close: () => Promise<void>
}

export async function createConsumerApp(deps: ConsumerAppDeps): Promise<ConsumerAppHandle> {
  const { exit, config } = deps
  const initializedData = await setup(config)
  const { orm, amqpConnection, amqpChannelWrapper, pollInterval } = initializedData
  let exitRequested = false
  const exitForRabbitMqFailure = (message: string, error?: Error) => {
    if (exitRequested) {
      return
    }

    exitRequested = true
    log.error(message, error)
    logTelemetry('error', message, {
      stack: error?.stack,
    })
    exit(1)
  }
  const producer = new RESTProducer(config.rabbitmqUri, {
    clientId: config.discordClientId
  })
  const consumer = new RESTConsumer(config.rabbitmqUri, {
    authHeader: `Bot ${config.token}`,
    clientId: config.discordClientId,
    rejectJobsAfterDurationMs: config.rejectJobsAfterDurationMs ?? 1000 * 60 * 20,
    checkIsDuplicate: async (deliveryId) => {
      const count = await orm.em.count(DeliveryRecord, {
        deliveryId,
      })

      const isDuplicate = count > 0;

      return isDuplicate;
    }
  }, {
    maxRequestsPerSecond: config.maxRequestsPerSecond || 25,
    invalidRequestsThreshold: 5000,
  })

  consumer.on('err', (err) => {
    if (isRabbitMqConsumerConnectionError(err)) {
      exitForRabbitMqFailure('RabbitMQ consumer connection lost, shutting down', err)
      return
    }

    const errorMessage = `Consumer error: ${err.message}`
    log.error(errorMessage)
    logTelemetry('error', errorMessage, {
      stack: err.stack
    })
  })

  consumer.on('next', (queueSize, pending) => {
    logTelemetry('info', `Job completed, moving to next (queueSize: ${queueSize}, pending: ${pending})`, {
      queueSize,
      pending
    })
  })

  consumer.on('LongRunningBucketRequest', details => {
    const message = `Long running bucket request detected`
    log.warn(message, details)
    logTelemetry('warn', message, details)
  })

  consumer.on('longRunningHandlerRequest', details => {
    const message = `Long running handler request detected`
    log.warn(message, details)
    logTelemetry('warn', message, details)
  })

  consumer.on('idle', () => {
    log.info('Consumer is idle')
    logTelemetry('info', 'Consumer is idle')
  })

  consumer.on('active', () => {
    log.info('Consumer is active')
    logTelemetry('info', 'Consumer is active')
  })

  consumer.on('jobCompleted', async (job, result) => {
    const jobDuration = dayjs().utc().valueOf() - job.startTimestamp

    const meta = {
      route: job.route,
      duration: jobDuration,
      ...(job.meta?.feedURL && { feedURL: job.meta?.feedURL }),
    }

    try {
      if (job.meta?.emitDeliveryResult) {
        // For newer user feeds
        await amqpChannelWrapper.sendToQueue(AmqpChannel.FeedArticleDeliveryResult, Buffer.from(JSON.stringify({
          job,
          result,
        })), {
          persistent: true,
        })
      }
    } catch (err) {
      log.error(`Failed to send feed delivery result to queue`, err)
      logTelemetry('error', `Failed to send feed delivery result to queue`, {
        stack: (err as Error).stack
      })
    }

    if (result.status >= 200 && result.status < 300) {
      log.debug(`Article delivered`, result)
      logTelemetry('info', `Article delivered`, meta)
    } else {
      log.warn(`Article delivery failed`, {
        ...meta,
        deliveryId: job.id,
        feedId: job.meta?.feedId,
        status: result.status,
        body: result.body
      })
      logTelemetry('warn', `Article delivery failed`, {
        ...meta,
        status: result.status,
        body: result.body
      })
    }

    if (!job.meta?.articleID) {
      return
    }

    try {
      await recordArticleSuccess(orm, {
        id: job.id,
        duration: jobDuration,
        feedId: job.meta.feedId
      }, job.meta as ArticleMeta)

      if (result.status > 300) {
        await recordArticleFailure(orm, {
          id: job.id,
          duration: jobDuration,
          feedId: job.meta.feedId
        }, job.meta as ArticleMeta, `Bad status code (${result.status}) | ${JSON.stringify(result.body)}`)

        if (result.status === 400) {
          await disableFeed(orm, job.meta.feedId, BAD_FORMAT)
        }
      }
    } catch (err) {
      const errMessage = `Failed to handle job completed: ${(err as Error).message}`
      log.error(errMessage)
      logTelemetry('error', errMessage, {
        stack: (err as Error).stack
      })
    }
  })

  consumer.on('jobError', async (error, job) => {
    const errorMessage = `Failed to process job ${job.id}: ${error.message}`
    const debugHistory = (error as RequestTimeoutError).debugHistory || ['no-debug-history']
    log.error(`Job ${job.id} error: ${error.message}`, {
      debugHistory
    })
    logTelemetry('error', errorMessage, {
      stack: (error as Error).stack,
      debugHistory,
    })
    const jobDuration = dayjs().utc().valueOf() - job.startTimestamp

    try {
      if (job.meta?.emitDeliveryResult) {
        await amqpChannelWrapper.sendToQueue(AmqpChannel.FeedArticleDeliveryResult, Buffer.from(JSON.stringify({
          job,
          result: {
            state: 'error',
            message: error.message,
          },
        })), {
          persistent: true,
        })
      }
    } catch (err) {
      log.debug(`Failed to send feed delivery error result to queue`, err)
      logTelemetry('error', `Failed to send feed delivery error result to queue`, {
        stack: (err as Error).stack
      })
    }

    if (!job.meta?.articleID) {
      return
    }
    await recordArticleFailure(orm, {
      id: job.id,
      duration: jobDuration,
      feedId: job.meta.feedId
    }, job.meta as ArticleMeta, `Job error: ${error.message}`)
  })

  /**
   * Log all the important events that might affect this service's performance
   */
  consumer.on('globalBlock', (blockType, durationMs, debugDetails) => {
    let errorMessage: string
    let isHardBlock = false

    if (blockType === GLOBAL_BLOCK_TYPE.GLOBAL_RATE_LIMIT) {
      errorMessage = `Global block: Global rate limit hit (retry after ${durationMs}ms)`
      isHardBlock = true
    } else if (blockType === GLOBAL_BLOCK_TYPE.CLOUDFLARE_RATE_LIMIT) {
      errorMessage = `Global block: Cloudflare rate limit hit (retry after ${durationMs}ms)`
      isHardBlock = true
    } else if (blockType === GLOBAL_BLOCK_TYPE.INVALID_REQUEST) {
      errorMessage = `Global block: Invalid requests threshold reached, delaying all requests by ${durationMs}ms`
    } else {
      errorMessage = `Global block: type ${blockType}, delaying all requests by ${durationMs}ms`
    }

    logTelemetry('warn', errorMessage, {
      durationMs,
      debugDetails
    })
    log.warn(errorMessage)

    if (isHardBlock && config.exitOnGlobalBlock) {
      exit(0)
    }
  })

  await producer.initialize()

  /**
   * The consumer connects via raw amqplib and throws when the broker is still
   * coming up (e.g. during stack startup). Retry with backoff instead of
   * crashing; the dev watcher does not restart exited processes.
   */
  await initializeWithRabbitMqRetry(async () => {
    try {
      await consumer.initialize()
    } catch (err) {
      // Release any connection established before the failed step so the next
      // attempt starts clean.
      await consumer.close().catch(() => {})
      throw err
    }
  }, {
    onRetry: (attempt, error, delayMs) => {
      const message = `RabbitMQ consumer initialization failed (attempt ${attempt}), retrying in ${delayMs}ms`
      log.warn(message, error.message)
      logTelemetry('warn', message, {
        stack: error.stack
      })
    },
  })

  // RabbitMQ is connected now; from here on, a sustained disconnect is fatal
  // and handled by the orchestrator's restart policy.
  const stopRabbitMqWatchdog = watchRabbitMqConnection({
    connection: amqpConnection as unknown as Parameters<typeof watchRabbitMqConnection>[0]['connection'],
    gracePeriodMs: DEFAULT_RABBITMQ_DISCONNECT_GRACE_MS,
    onUnavailable: (error) => {
      exitForRabbitMqFailure(
        `RabbitMQ unavailable for ${DEFAULT_RABBITMQ_DISCONNECT_GRACE_MS}ms, shutting down`,
        error
      )
    },
  })

  // The consumer's raw amqplib connection does not recover from graceful
  // broker shutdowns (no 'error' event fires), which silently stops it from
  // consuming while the connection-manager reconnects on its own. Re-initialize
  // the consumer whenever the broker reports a disconnect. Sustained outages
  // still exit via the watchdog above.
  const stopRabbitMqDisconnectRecovery = watchRabbitMqDisconnectRecovery({
    connection: amqpConnection as unknown as Parameters<typeof watchRabbitMqDisconnectRecovery>[0]['connection'],
    recover: async () => {
      try {
        await consumer.initialize()
      } catch (err) {
        await consumer.close().catch(() => {})
        throw err
      }
    },
    onRecoverySuccess: () => {
      log.info('RabbitMQ consumer connection re-established')
      logTelemetry('info', 'RabbitMQ consumer connection re-established')
    },
    onRecoveryFailure: (error) => {
      const message = `Failed to re-establish RabbitMQ consumer connection`
      log.warn(message, error.message)
      logTelemetry('warn', message, {
        stack: error.stack
      })
    },
  })

  log.info('Ready')

  return {
    orm,
    consumer,
    producer,
    close: async () => {
      stopRabbitMqWatchdog()
      stopRabbitMqDisconnectRecovery()
      clearInterval(pollInterval)
      await consumer.close()
      await producer.close()
      await amqpConnection.close()
      await orm.close(true)
    },
  }
}

if (require.main === module) {
  createConsumerApp({
    exit: process.exit.bind(process),
    config: defaultConfig,
  }).catch(err => {
    log.error(`Failed to start app`, err)
    process.exit(1)
  })
}
