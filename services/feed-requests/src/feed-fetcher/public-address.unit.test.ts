import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { fetch, MockAgent } from 'undici';
import { assertPublicUrl, publicAddressDispatcher } from './public-address';
import { createFeedFetcherService } from './feed-fetcher';

describe('external content address guard', () => {
  it('rejects private IP literals and non-HTTP URLs', () => {
    for (const url of [
      'http://127.0.0.1/',
      'http://169.254.169.254/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'file:///tmp/example',
    ]) {
      assert.throws(() => assertPublicUrl(new URL(url)));
    }

    assert.doesNotThrow(() => assertPublicUrl(new URL('https://8.8.8.8/')));
  });

  it('rejects hostnames resolving to private addresses', async () => {
    await assert.rejects(
      fetch('http://localhost/', { dispatcher: publicAddressDispatcher }),
    );
  });

  it('rejects a hostname with mixed public and private DNS answers', async () => {
    const lookup = mock.method(dns, 'lookup', ((
      _hostname: unknown,
      _options: unknown,
      callback: (
        error: null,
        addresses: { address: string; family: number }[],
      ) => void,
    ) => {
      callback(null, [
        { address: '8.8.8.8', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]);
    }) as typeof dns.lookup);

    try {
      await assert.rejects(
        fetch('http://mixed.example/', { dispatcher: publicAddressDispatcher }),
      );
      assert.equal(lookup.mock.callCount(), 1);
    } finally {
      lookup.mock.restore();
    }
  });

  it('rejects a redirect to a private address before requesting it', async () => {
    const agent = new MockAgent();
    agent.disableNetConnect();
    agent
      .get('https://example.com')
      .intercept({ path: '/' })
      .reply(302, '', {
        headers: { location: 'http://127.0.0.1/secret' },
      });
    const dispatch = mock.method(
      publicAddressDispatcher,
      'dispatch',
      agent.dispatch.bind(agent),
    );
    const service = createFeedFetcherService({
      defaultUserAgent: 'test',
      requestTimeoutMs: 1000,
      objectFileStorage: {} as never,
      cacheStorage: {} as never,
      partitionedRequestsStore: {} as never,
    });

    try {
      await assert.rejects(
        service.fetchFeedResponse('https://example.com/', {
          requirePublicAddress: true,
        }),
      );
      assert.equal(dispatch.mock.callCount(), 1);
    } finally {
      dispatch.mock.restore();
      await agent.close();
    }
  });
});
