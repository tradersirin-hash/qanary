import { describe, expect, it } from 'vitest';
import atlasCopy from './atlas.ts?raw';
import describeCopy from './describe.ts?raw';
import quickstartCopy from './quickstart.ts.txt?raw';
import atlasFile from '../../../docs/developers/examples/atlas.ts?raw';
import describeFile from '../../../docs/developers/examples/describe.ts?raw';
import quickstartFile from '../../../docs/developers/examples/quickstart.ts?raw';

const lf = (s: string) => s.replace(/\r\n/g, '\n');

// The /developers page shows these files, and the build sees only app/: so app/src/guide holds copies, equal to the guide's.
describe('the copies of the developer guide examples', () => {
  it.each([
    ['atlas.ts', atlasCopy, atlasFile],
    ['describe.ts', describeCopy, describeFile],
    ['quickstart.ts', quickstartCopy, quickstartFile],
  ])('%s is the file of docs/developers/examples', (_, copy, file) => expect(lf(copy)).toBe(lf(file)));
});
