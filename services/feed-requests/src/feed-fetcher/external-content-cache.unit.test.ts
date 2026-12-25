import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createFetchFeedFlow } from './fetch-feed';
import { fetchFeedInputSchema } from './schemas';
import { RequestStatus } from './types';

describe('external content cache', () => {
  it('only reuses responses fetched with the public address guard', async () => {
    const stored = new Map<string, unknown>();
    let fetches = 0;
    const feedFetcher = {
      getLatestRequest: async ({ lookupKey }: { lookupKey?: string }) =>
        stored.get(lookupKey || '') || null,
      getLatestRequestNon304: async () => null,
      decodeResponseContent: async () => '',
      fetchAndSaveResponse: async (
        _url: string,
        options: {
          lookupDetails: { key: string };
          requirePublicAddress: boolean;
        },
      ) => {
        assert.equal(options.requirePublicAddress, true);
        fetches++;
        const request = {
          status: RequestStatus.OK,
          response: { statusCode: 200 },
          createdAt: new Date(),
        };
        stored.set(options.lookupDetails.key, {
          request,
          decodedResponseText: 'public content',
        });

        return { request, responseText: 'public content' };
      },
    };
    const flow = createFetchFeedFlow({
      feedFetcher: feedFetcher as never,
      partitionedRequestsStore: { flushInserts: async () => {} } as never,
    });
    const input = fetchFeedInputSchema.parse({
      url: 'https://example.com/',
      requirePublicAddress: true,
    });
    stored.set('https://example.com/', {
      request: {
        status: RequestStatus.OK,
        response: { statusCode: 200 },
        createdAt: new Date(),
      },
      decodedResponseText: 'old content',
    });
    assert.equal(
      (await flow.fetchFeed(input)).response?.body,
      'public content',
    );
    assert.equal(
      (await flow.fetchFeed(input)).response?.body,
      'public content',
    );
    assert.equal(fetches, 1);
  });
});
