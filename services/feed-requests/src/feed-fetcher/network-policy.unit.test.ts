import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetch } from 'undici';
import { createFeedFetcherService } from './feed-fetcher';
import { createAddressPolicy, parseAddressRanges } from './public-address';
import { createApp } from '../http/app';

describe('opt-in outbound network policy', () => {
  let receivedUserAgent: string | undefined;
  const server = createServer((req, res) => {
    receivedUserAgent = req.headers['user-agent'];

    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://10.0.0.1/secret' }).end();
    } else {
      res.end('feed');
    }
  });
  let url: string;
  before(async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  function service(
    options: {
      enforceNetworkPolicy?: boolean;
      allowedFeedIpRanges?: string;
      allowedExternalIpRanges?: string;
      blockedIpRanges?: string;
    } = {},
  ) {
    return createFeedFetcherService({
      defaultUserAgent: 'test',
      requestTimeoutMs: 1000,
      objectFileStorage: {} as never,
      cacheStorage: {} as never,
      partitionedRequestsStore: {} as never,
      ...options,
    });
  }

  it('continues to fetch private feeds by default', async () => {
    assert.equal(await (await service().fetchFeedResponse(url)).text(), 'feed');
  });

  it('blocks private destinations when enabled and applies separate exceptions', async () => {
    const guarded = service({
      enforceNetworkPolicy: true,
      allowedFeedIpRanges: '127.0.0.1/32',
    });
    assert.equal(await (await guarded.fetchFeedResponse(url)).text(), 'feed');
    await assert.rejects(
      guarded.fetchFeedResponse(url, { outboundPurpose: 'external' }),
    );
    const external = service({
      enforceNetworkPolicy: true,
      allowedExternalIpRanges: '127.0.0.1/32',
    });
    assert.equal(
      await (
        await external.fetchFeedResponse(url, { outboundPurpose: 'external' })
      ).text(),
      'feed',
    );
    await assert.rejects(external.fetchFeedResponse(url));
  });

  it('gives the blocklist precedence over the allowlist', async () => {
    const guarded = service({
      enforceNetworkPolicy: true,
      allowedFeedIpRanges: '127.0.0.0/8',
      blockedIpRanges: '127.0.0.1/32',
    });
    await assert.rejects(guarded.fetchFeedResponse(url));
  });

  it('uses the configured user agent for guarded article requests', async () => {
    const guarded = service({
      enforceNetworkPolicy: true,
      allowedExternalIpRanges: '127.0.0.1/32',
    });
    assert.equal(
      await (await guarded.fetchExternalResponse(url)).text(),
      'feed',
    );
    assert.equal(receivedUserAgent, 'test');
  });

  it('checks every redirect destination', async () => {
    const guarded = service({
      enforceNetworkPolicy: true,
      allowedFeedIpRanges: '127.0.0.1/32',
    });
    await assert.rejects(guarded.fetchFeedResponse(`${url}/redirect`));
  });

  it('refuses old or differently configured cached responses when enabled', async () => {
    const guarded = service({
      enforceNetworkPolicy: true,
      allowedFeedIpRanges: '127.0.0.1/32',
    });
    assert.equal(guarded.canReuseCachedResponse({ fetchOptions: null }), false);
    const result = await guarded.fetchAndSaveResponse(url);
    assert.equal(guarded.canReuseCachedResponse(result.request), true);
    const changed = service({
      enforceNetworkPolicy: true,
      blockedIpRanges: '127.0.0.1/32',
    });
    assert.equal(changed.canReuseCachedResponse(result.request), false);
    assert.equal(
      service().canReuseCachedResponse({ fetchOptions: null }),
      true,
    );
  });

  it('rejects private mapped IPs and invalid ranges', () => {
    const policy = createAddressPolicy(
      parseAddressRanges('10.0.0.0/8'),
      parseAddressRanges('10.2.0.0/16'),
    );
    assert.doesNotThrow(() => policy.assertUrl(new URL('http://10.1.0.1/')));
    assert.throws(() => policy.assertUrl(new URL('http://[::ffff:10.2.0.1]/')));
    assert.throws(() => parseAddressRanges('bad range'));
  });

  it('rejects mixed public and private DNS answers', async () => {
    const lookup = mock.method(dns, 'lookup', ((
      _hostname: unknown,
      _options: unknown,
      callback: (
        err: null,
        addresses: { address: string; family: number }[],
      ) => void,
    ) => {
      callback(null, [
        { address: '8.8.8.8', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]);
    }) as typeof dns.lookup);
    const policy = createAddressPolicy();

    try {
      await assert.rejects(
        fetch('http://mixed.example/', { dispatcher: policy.dispatcher }),
      );
      assert.equal(lookup.mock.callCount(), 1);
    } finally {
      lookup.mock.restore();
      await policy.dispatcher.close();
    }
  });

  it('applies the external policy to the authenticated external-content endpoint', async () => {
    const guarded = service({ enforceNetworkPolicy: true });
    const app = createApp({
      apiKey: 'key',
      feedFetcher: guarded,
      partitionedRequestsStore: {} as never,
      hostRateLimiter: {} as never,
    });

    try {
      const unauthorized = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests/external-content',
        payload: { url },
      });
      assert.equal(unauthorized.statusCode, 403);
      const result = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests/external-content',
        headers: { 'api-key': 'key' },
        payload: { url },
      });
      assert.deepEqual(result.json(), { body: null });
    } finally {
      await app.close();
    }
  });
});
