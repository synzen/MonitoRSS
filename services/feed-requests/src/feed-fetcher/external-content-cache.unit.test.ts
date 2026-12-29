import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createFetchFeedFlow } from './fetch-feed';
import {
  fetchFeedInputSchema,
  fetchFeedDeliveryPreviewInputSchema,
} from './schemas';
import { RequestStatus } from './types';

describe('external content cache', () => {
  it('only reuses responses fetched with the public address guard', async () => {
    const stored = new Map<string, unknown>();
    let fetches = 0;
    const feedFetcher = {
      canReuseCachedResponse: () => true,
      getLatestRequest: async ({ lookupKey }: { lookupKey?: string }) =>
        stored.get(lookupKey || '') || null,
      getLatestRequestNon304: async () => null,
      decodeResponseContent: async () => '',
      fetchAndSaveResponse: async (
        _url: string,
        options: {
          lookupDetails: { key: string };
          outboundPurpose: string;
        },
      ) => {
        assert.equal(options.outboundPurpose, 'external');
        fetches++;
        const request = {
          status: RequestStatus.OK,
          response: { statusCode: 200 },
          createdAt: new Date(),
        };
        stored.set(options.lookupDetails.key, {
          request,
          readText: async () => 'public content',
        });

        return { request, responseText: 'public content' };
      },
    };
    const flow = createFetchFeedFlow({
      feedFetcher: feedFetcher as never,
      partitionedRequestsStore: {
        flushInserts: async () => new Map(),
      } as never,
      cacheNamespaceSecret: 'test-secret',
    });
    const input = fetchFeedInputSchema.parse({
      url: 'https://example.com/',
    });
    stored.set('https://example.com/', {
      request: {
        status: RequestStatus.OK,
        response: { statusCode: 200 },
        createdAt: new Date(),
      },
      readText: async () => 'old content',
    });

    for (let i = 0; i < 2; i++) {
      const result = await flow.fetchExternalContent(input);
      assert.equal(result.requestStatus, 'SUCCESS');
      assert.equal(await result.response.readText(), 'public content');
    }

    assert.equal(fetches, 1);
  });
});

it('does not use an unguarded cached body for a guarded 304 response', async () => {
  const guardedRequest = {
    createdAt: new Date(),
    status: RequestStatus.OK,
    fetchOptions: { networkPolicyId: 'current' },
    response: { statusCode: 304 },
  };
  const flow = createFetchFeedFlow({
    cacheNamespaceSecret: 'test-secret',
    feedFetcher: {
      canReuseCachedResponse: (request: {
        fetchOptions?: { networkPolicyId?: string };
      }) => request.fetchOptions?.networkPolicyId === 'current',
      decodeResponseContent: async () => {
        assert.fail('unguarded content must not be decoded');
      },
    } as never,
    partitionedRequestsStore: {
      getLatestRequestAnyStatus: async () => guardedRequest,
      getLatestRequestWithResponseBody: async () => ({
        ...guardedRequest,
        fetchOptions: {},
        response: { statusCode: 200, content: 'legacy secret' },
      }),
    } as never,
  });
  const input = fetchFeedDeliveryPreviewInputSchema.parse({
    url: 'https://example.com/feed.xml',
  });
  assert.equal(
    (await flow.fetchFeedDeliveryPreview(input)).requestStatus,
    'FETCH_ERROR',
  );
});
