import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';

type AddressRange = [ipaddr.IPv4 | ipaddr.IPv6, number];

export function parseAddressRanges(value: string): AddressRange[] {
  return value
    .split(',')
    .map((range) => range.trim())
    .filter(Boolean)
    .map((range) => ipaddr.parseCIDR(range));
}

export function createAddressPolicy(
  allowedRanges: AddressRange[] = [],
  blockedRanges: AddressRange[] = [],
) {
  const matches = (
    address: ipaddr.IPv4 | ipaddr.IPv6,
    ranges: AddressRange[],
  ) =>
    ranges.some(([network, prefix]) => {
      if (address instanceof ipaddr.IPv4 && network instanceof ipaddr.IPv4) {
        return address.match(network, prefix);
      }

      if (address instanceof ipaddr.IPv6 && network instanceof ipaddr.IPv6) {
        return address.match(network, prefix);
      }

      return false;
    });

  const isAllowed = (value: string) => {
    if (!ipaddr.isValid(value)) {
      return false;
    }

    const original = ipaddr.parse(value);
    const address = ipaddr.process(value);

    if (matches(original, blockedRanges) || matches(address, blockedRanges)) {
      return false;
    }

    if (matches(original, allowedRanges) || matches(address, allowedRanges)) {
      return true;
    }

    if (address.range() !== 'unicast') {
      return false;
    }

    if (address.kind() === 'ipv6') {
      return (address as ipaddr.IPv6).match(
        ipaddr.parseCIDR('2000::/3') as [ipaddr.IPv6, number],
      );
    }

    return true;
  };

  const assertUrl = (url: URL) => {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('Invalid outbound URL protocol');
    }

    const hostname = url.hostname.replace(/^\[|\]$/g, '');

    if (isIP(hostname) && !isAllowed(hostname)) {
      throw new Error('Outbound address is not allowed');
    }
  };

  const dispatcher = new Agent({
    connect: {
      lookup(hostname, options, callback) {
        lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
          if (error) {
            return callback(error, '', 4);
          }

          if (
            !addresses.length ||
            addresses.some(({ address }) => !isAllowed(address))
          ) {
            return callback(
              new Error('Outbound address is not allowed'),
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

  return { assertUrl, dispatcher };
}

const publicPolicy = createAddressPolicy();
export const assertPublicUrl = publicPolicy.assertUrl;
export const publicAddressDispatcher = publicPolicy.dispatcher;
