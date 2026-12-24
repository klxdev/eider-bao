import { count, log } from './log.mjs';
import { version } from './old.cjs';
import { make } from './kit/index.mjs';
log('lazy runs', version);
export const total = () => count > 5;
export default class Lazy { static name = make('lazy').name; }
