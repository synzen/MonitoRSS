import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { fetch, MockAgent } from 'undici';
import {
  assertPublicUrl,
  publicAddressDispatcher,
  createAddressPolicy,
  parseAddressRanges,
} from './public-address';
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

  it('applies configured allow and block ranges to IPv4-mapped addresses', () => {
    const policy = createAddressPolicy(
      parseAddressRanges('10.0.0.0/8'),
      parseAddressRanges('10.2.0.0/16,11.254.0.0/16'),
    );
    assert.doesNotThrow(() => policy.assertUrl(new URL('http://10.1.0.1/')));
    assert.throws(() => policy.assertUrl(new URL('http://[::ffff:10.2.0.1]/')));
    assert.throws(() => policy.assertUrl(new URL('http://11.254.0.2/')));
    assert.throws(() => parseAddressRanges('not-a-range'));
  });

  for (const outboundPurpose of ['feed', 'external'] as const) {
    it(`rejects a ${outboundPurpose} redirect to a private address before requesting it`, async () => {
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
            outboundPurpose,
          }),
        );
        assert.equal(dispatch.mock.callCount(), 1);
      } finally {
        dispatch.mock.restore();
        await agent.close();
      }
    });
  }

  it('drops credentials and changes POST to GET on a cross-origin redirect', async () => {
    const agent = new MockAgent();
    agent.disableNetConnect();
    agent
      .get('https://example.com')
      .intercept({ path: '/', method: 'POST' })
      .reply(302, '', {
        headers: { location: 'https://example.org/target' },
      });
    let redirectedHeaders: Record<string, string> = {};
    agent
      .get('https://example.org')
      .intercept({ path: '/target', method: 'GET' })
      .reply((options) => {
        redirectedHeaders = options.headers as Record<string, string>;

        return { statusCode: 200, data: 'ok' };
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
      const response = await service.fetchFeedResponse('https://example.com/', {
        method: 'POST',
        body: 'secret',
        headers: {
          authorization: 'Bearer secret',
          'content-type': 'text/plain',
        },
      });
      assert.equal(await response.text(), 'ok');
      assert.equal(redirectedHeaders.authorization, undefined);
      assert.equal(redirectedHeaders['content-type'], undefined);
    } finally {
      dispatch.mock.restore();
      await agent.close();
    }
  });
});
