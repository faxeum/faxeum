import { describe, expect, it } from 'vitest';
import { findAddresses, isBech32Address, sameAddress, shortAddress } from './address';

// Published test vectors and well-known public addresses only: EIP-55, BIP-173, BIP-350, the Bitcoin wiki, the USDC mint.
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const SEGWIT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const TAPROOT = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0';
const P2PKH = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
const SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('findAddresses', () => {
  it('finds each chain, in order, with exact positions', async () => {
    const text = `send to ${EVM} or ${SEGWIT}, old ${P2PKH} / ${P2SH}, sol ${SOLANA}, name vitalik.eth.`;
    const hits = await findAddresses(text);
    expect(hits.map((hit) => [hit.chain, hit.value])).toEqual([
      ['evm', EVM],
      ['bitcoin', SEGWIT],
      ['bitcoin', P2PKH],
      ['bitcoin', P2SH],
      ['solana', SOLANA],
      ['ens', 'vitalik.eth'],
    ]);
    for (const hit of hits) expect(text.slice(hit.start, hit.end)).toBe(hit.value);
  });

  it('checks bech32 and bech32m checksums, and refuses mixed case', () => {
    expect(isBech32Address(SEGWIT)).toBe(true);
    expect(isBech32Address(SEGWIT.toUpperCase())).toBe(true);
    expect(isBech32Address(TAPROOT)).toBe(true);
    expect(isBech32Address(`${SEGWIT.slice(0, -1)}5`)).toBe(false);
    expect(isBech32Address(`B${SEGWIT.slice(1)}`)).toBe(false);
  });

  it('leaves hashes, keys, bad checksums, numbers and long words alone', async () => {
    const hash = `0x${'ab'.repeat(32)}`;
    const text = [
      `tx ${hash}`,
      `bad ${P2PKH.slice(0, -1)}3`,
      `number ${'9'.repeat(40)}`,
      'word Supercalifragilisticexpialidociousness',
      'id ThisIsAVeryLongIdentifierNameHereX',
    ].join('\n');
    expect(await findAddresses(text)).toEqual([]);
  });

  it('handles empty text and text without addresses', async () => {
    expect(await findAddresses('')).toEqual([]);
    expect(await findAddresses('Me: a name for a golden retriever?\nAssistant: Biscuit.')).toEqual([]);
  });
});

describe('sameAddress and shortAddress', () => {
  it('compares EVM, bech32 and ENS without case, Base58 with it', () => {
    expect(sameAddress(EVM, EVM.toLowerCase())).toBe(true);
    expect(sameAddress(SEGWIT, SEGWIT.toUpperCase())).toBe(true);
    expect(sameAddress('Vitalik.eth', 'vitalik.eth')).toBe(true);
    expect(sameAddress(SOLANA, SOLANA.toLowerCase())).toBe(false);
  });

  it('shortens long addresses for the screen', () => {
    expect(shortAddress(EVM)).toBe('0x5290…9EE7');
    expect(shortAddress('vitalik.eth')).toBe('vitalik.eth');
  });
});
