import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';

function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) {
    return false;
  }

  const parsed = ipaddr.process(address);

  if (parsed.range() !== 'unicast') {
    return false;
  }

  if (parsed.kind() === 'ipv6') {
    return (parsed as ipaddr.IPv6).match(
      ipaddr.parseCIDR('2000::/3') as [ipaddr.IPv6, number],
    );
  }

  return true;
}

export function assertPublicUrl(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Invalid external content protocol');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');

  if (isIP(hostname) && !isPublicAddress(hostname)) {
    throw new Error('External content address is not public');
  }
}

export const publicAddressDispatcher = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
        if (error) {
          return callback(error, '', 4);
        }

        if (
          !addresses.length ||
          addresses.some(({ address }) => !isPublicAddress(address))
        ) {
          return callback(
            new Error('External content address is not public'),
            '',
            4,
          );
        }

        if (options.all) {
          return callback(null, addresses);
        }

        const selected = addresses[0]!;

        return callback(null, selected.address, selected.family);
      });
    },
  },
});
