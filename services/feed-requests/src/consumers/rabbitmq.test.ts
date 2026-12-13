import { describe, it, mock } from 'node:test';
import assert from 'node:assert';
import { MessageBrokerQueue } from '@monitorss/contracts';
import { createPublisher, createQueueConsumer } from './rabbitmq';
import { silenceLogger } from '../test/helpers/silence-logger';

silenceLogger();

describe('createPublisher', () => {
  it('publishes persistent messages and closes the publisher', async () => {
    const send = mock.fn(async () => {});
    const close = mock.fn(async () => {});
    const connection = { createPublisher: () => ({ send, close }) };

    await createPublisher(connection as never)('test-queue', { value: 1 });

    assert.deepEqual(send.mock.calls[0].arguments, [
      { routingKey: 'test-queue', durable: true },
      { value: 1 },
    ]);
    assert.equal(close.mock.callCount(), 1);
  });
});

describe('createQueueConsumer', () => {
  it('declares the queue as durable, matching the legacy consumer declaration', () => {
    let capturedProps: { queueOptions: Record<string, unknown> } | undefined;

    const connection = {
      createConsumer: (props: never) => {
        capturedProps = props as { queueOptions: Record<string, unknown> };

        return {
          consumerTag: 'consumer-tag',
          on: mock.fn(),
        };
      },
    };

    createQueueConsumer(
      connection as never,
      {
        queue: MessageBrokerQueue.UrlFetchBatch,
        prefetchCount: 3,
      },
      async () => {},
    );

    assert.equal(capturedProps?.queueOptions.durable, true);
  });

  it('passes the prefetch count through as qos', () => {
    let capturedProps: { qos: Record<string, unknown> } | undefined;

    const connection = {
      createConsumer: (props: never) => {
        capturedProps = props as { qos: Record<string, unknown> };

        return {
          consumerTag: 'consumer-tag',
          on: mock.fn(),
        };
      },
    };

    createQueueConsumer(
      connection as never,
      {
        queue: MessageBrokerQueue.UrlFetchBatch,
        prefetchCount: 3,
      },
      async () => {},
    );

    assert.deepEqual(capturedProps?.qos, { prefetchCount: 3 });
  });
});
