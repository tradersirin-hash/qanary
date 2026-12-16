import raw from './follow.json';

// What the Follow button of an Atlas entry covers: watch/scripts/build-follow-list.mjs counts it from the list that the Watch
// bot follows, and nothing in it is typed by hand. watch/test/scripts.test.mjs fails when the file is stale, follow.test.ts
// when it does not fit atlas.json.

/** What one follow covers, each address counted once. */
export type FollowCounts = {
  /** The programs the protocol runs or uses that something can upgrade. */
  programs: number;
  /** Its stake pools. */
  pools: number;
  /** The multisigs behind those programs and pools. They are followed too and do not count to the limit. */
  multisigs: number;
};

export type Follow = {
  /** How many addresses one chat can follow. */
  addresses_per_chat: number;
  /** By the slug of atlas.json. */
  protocols: Partial<Record<string, FollowCounts>>;
};

export const FOLLOW: Follow = raw;
